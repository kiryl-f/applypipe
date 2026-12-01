import assert from 'node:assert/strict';
import test from 'node:test';
import sqlite3 from 'sqlite3';
import { setupDatabase } from '../db/database';
import { get, run } from '../db/query';
import { AIService, OpenRouterAccountError } from './aiService';
import { createFitScheduler } from './fitSchedule';
import { createFitService, FIT_ACCOUNT_ERROR, FIT_TRANSIENT_ERROR, fitInputHash } from './fitService';
import { FitAssessment } from './fitReply';
import { handleFitCheck } from './handleFitCheck';
import { handleProfileSuggest } from './handleProfileSuggest';
import { createJobService } from './jobService';
import { createProfileService } from './profileService';
import { createQueueService } from './queueService';
import { ProfileSuggestions } from './suggestPrompt';

const strong: FitAssessment = {
  level: 4,
  summary: 'The CV shows the Go work this role asks for.',
  strengths: ['Go services at Stripe'],
  gaps: ['No Kafka'],
};

async function openDb(): Promise<sqlite3.Database> {
  const db = setupDatabase(':memory:');
  await run(db, `INSERT INTO users (username, password_hash) VALUES ('tester', 'x')`);
  return db;
}

function aiStub(overrides: Partial<AIService> = {}): AIService {
  return {
    generateCoverLetter: async () => {
      throw new Error('cover letters are out of scope');
    },
    checkFit: async () => strong,
    suggestFromResume: async () => ({ titleTerms: ['Backend engineer'], skills: ['Go'] }),
    ...overrides,
  };
}

test('fit hash changes when the CV, title, or description changes', () => {
  const base = fitInputHash('cv', 'Engineer', 'Go');
  assert.equal(fitInputHash('cv', 'Engineer', 'Go'), base);
  assert.notEqual(fitInputHash('other', 'Engineer', 'Go'), base);
  assert.notEqual(fitInputHash('cv', 'Designer', 'Go'), base);
  assert.notEqual(fitInputHash('cv', 'Engineer', 'Java'), base);
});

test('new and saved roles are due until the inputs match, and applied roles are not', async () => {
  const db = await openDb();
  const jobs = createJobService(db);
  const fit = createFitService(db);
  const resume = 'Built Go services at Stripe.';

  const fresh = await jobs.saveJob({
    title: 'Backend Engineer',
    url: 'https://example.test/new',
    description: 'Go and Postgres',
    status: 'new',
    user_id: 1,
  });
  const saved = await jobs.saveJob({
    title: 'Platform Engineer',
    url: 'https://example.test/saved',
    description: 'Go services',
    status: 'saved',
    user_id: 1,
  });
  const applied = await jobs.saveJob({
    title: 'Applied Engineer',
    url: 'https://example.test/applied',
    description: 'Go services',
    status: 'applied',
    user_id: 1,
  });
  const passed = await jobs.saveJob({
    title: 'Passed Engineer',
    url: 'https://example.test/passed',
    description: 'Go services',
    status: 'passed',
    user_id: 1,
  });
  await jobs.saveJob({
    title: 'Empty',
    url: 'https://example.test/empty',
    description: '   ',
    status: 'new',
    user_id: 1,
  });

  assert.deepEqual(await fit.listDue(1, resume), [fresh.id, saved.id]);

  const hash = fitInputHash(resume, 'Backend Engineer', 'Go and Postgres');
  await fit.saveResult(fresh.id, 1, hash, strong);
  assert.deepEqual(await fit.listDue(1, resume), [saved.id]);

  assert.deepEqual(await fit.listDue(1, 'A different CV'), [fresh.id, saved.id]);
  await jobs.updateStatus(fresh.id, 1, 'applied');
  await jobs.updateStatus(saved.id, 1, 'passed');
  assert.deepEqual(await fit.listDue(1, 'A different CV'), []);

  await fit.saveFailure(applied.id, 1, 'hash', 'model down');
  const failed = await fit.getTarget(applied.id, 1);
  assert.equal(failed?.fitInputHash, 'hash');
  assert.equal((await fit.listDue(1, resume)).includes(applied.id), false);
  assert.equal((await fit.listDue(1, resume)).includes(passed.id), false);
  db.close();
});

test('the daily cap and the per-pass limit bound fit enqueueing', async () => {
  const db = await openDb();
  const jobs = createJobService(db);
  const fit = createFitService(db);
  const queue = createQueueService(db);
  const profile = createProfileService(db);
  await profile.saveProfile(1, { resume: 'Built Go services.' });

  for (let index = 0; index < 25; index += 1) {
    await jobs.saveJob({
      title: `Engineer ${index}`,
      url: `https://example.test/${index}`,
      description: 'Go',
      status: 'new',
      user_id: 1,
      match_score: 25 - index,
    });
  }

  const capped = createFitScheduler(queue, profile, fit, { aiAvailable: true, dailyCap: 2 });
  await capped.enqueueDue();
  assert.equal(await fit.countRecentChecks(1), 2);

  const blocked = createFitScheduler(queue, profile, fit, { aiAvailable: true, dailyCap: 2 });
  await blocked.enqueueDue();
  assert.equal(await fit.countRecentChecks(1), 2);

  await run(db, `DELETE FROM job_queue`);
  const wide = createFitScheduler(queue, profile, fit, { aiAvailable: true, dailyCap: 200 });
  await wide.enqueueDue();
  assert.equal(await fit.countRecentChecks(1), 20);
  await wide.enqueueDue();
  assert.equal(await fit.countRecentChecks(1), 25);
  await wide.enqueueDue();
  assert.equal(await fit.countRecentChecks(1), 25);
  db.close();
});

test('nothing is enqueued without an API key or a CV', async () => {
  const db = await openDb();
  const jobs = createJobService(db);
  const fit = createFitService(db);
  const queue = createQueueService(db);
  const profile = createProfileService(db);
  await jobs.saveJob({
    title: 'Engineer',
    url: 'https://example.test/one',
    description: 'Go',
    status: 'new',
    user_id: 1,
  });

  await createFitScheduler(queue, profile, fit, { aiAvailable: true, dailyCap: 200 }).enqueueDue();
  assert.equal(await fit.countRecentChecks(1), 0);

  await profile.saveProfile(1, { resume: 'Built Go services.' });
  await createFitScheduler(queue, profile, fit, { aiAvailable: false, dailyCap: 200 }).enqueueDue();
  assert.equal(await fit.countRecentChecks(1), 0);
  db.close();
});

test('checks older than a day do not count toward the cap', async () => {
  const db = await openDb();
  const fit = createFitService(db);
  const queue = createQueueService(db);
  const old = await queue.enqueue({ type: 'fit_check', userId: 1, jobId: 1 }, 1);
  await run(db, `UPDATE job_queue SET created_at = datetime('now', '-2 days') WHERE id = ?`, [old.queueId]);
  assert.equal(await fit.countRecentChecks(1), 0);
  db.close();
});

test('new roles sort by level, with unchecked between 3 and 2', async () => {
  const db = await openDb();
  const jobs = createJobService(db);
  const fit = createFitService(db);
  const resume = 'Built Go services.';

  async function add(title: string, score: number, level?: 1 | 2 | 3 | 4 | 5): Promise<void> {
    const saved = await jobs.saveJob({
      title,
      url: `https://example.test/${title}`,
      description: 'Go',
      status: 'new',
      user_id: 1,
      match_score: score,
    });
    if (level) {
      await fit.saveResult(saved.id, 1, fitInputHash(resume, title, 'Go'), {
        level,
        summary: `${title} fit.`,
        strengths: ['Go'],
        gaps: [],
      });
    }
  }

  await add('one', 100, 1);
  await add('five', 1, 5);
  await add('unchecked', 80);
  await add('three', 10, 3);
  await add('four', 5, 4);
  await add('two', 90, 2);
  const saved = await jobs.saveJob({
    title: 'Saved one',
    url: 'https://example.test/saved-one',
    description: 'Go',
    status: 'saved',
    user_id: 1,
    match_score: 100,
  });
  await fit.saveResult(saved.id, 1, fitInputHash(resume, 'Saved one', 'Go'), {
    level: 1,
    summary: 'Saved anyway.',
    strengths: [],
    gaps: ['Different work'],
  });

  const list = await jobs.listJobs({ userId: 1 }, { resume, aiAvailable: true });
  assert.deepEqual(
    list.jobs.map((job) => job.title),
    ['five', 'four', 'three', 'unchecked', 'two', 'one', 'Saved one']
  );
  assert.equal(list.jobs[0].fitState, 'done');
  assert.equal(list.jobs[3].fitState, 'pending');
  assert.equal(list.jobs[0].fit?.level, 5);
  assert.equal(list.jobs[0].fitFailure, null);

  const threeUp = await jobs.listJobs({ userId: 1, minFit: 3 }, { resume, aiAvailable: true });
  assert.deepEqual(
    threeUp.jobs.map((job) => job.title),
    ['five', 'four', 'three']
  );
  const unchecked = await jobs.listJobs({ userId: 1, fit: 'unchecked' }, { resume, aiAvailable: true });
  assert.deepEqual(
    unchecked.jobs.map((job) => job.title),
    ['unchecked']
  );
  db.close();
});

test('an old verdict with no level is due and is cleared when a level is stored', async () => {
  const db = await openDb();
  const jobs = createJobService(db);
  const fit = createFitService(db);
  const resume = 'Built Go services.';
  const saved = await jobs.saveJob({
    title: 'Backend Engineer',
    url: 'https://example.test/old',
    description: 'Go services',
    status: 'new',
    user_id: 1,
  });
  const hash = fitInputHash(resume, 'Backend Engineer', 'Go services');
  await run(
    db,
    `UPDATE jobs
     SET fit_verdict = 'strong', fit_input_hash = ?, fit_checked_at = ?, fit_json = ?
     WHERE id = ?`,
    [hash, new Date().toISOString(), JSON.stringify({ summary: 'Old.', strengths: ['Go'], gaps: [] }), saved.id]
  );

  assert.deepEqual(await fit.listDue(1, resume), [saved.id]);
  const pending = await jobs.getById(saved.id, 1, { resume, aiAvailable: true });
  assert.equal(pending?.fit, null);
  assert.equal(pending?.fitState, 'pending');

  await fit.saveResult(saved.id, 1, hash, strong);
  assert.deepEqual(await fit.listDue(1, resume), []);
  const row = await get<{ fit_verdict: string | null; fit_level: number | null }>(
    db,
    `SELECT fit_verdict, fit_level FROM jobs WHERE id = ?`,
    [saved.id]
  );
  assert.equal(row?.fit_verdict, null);
  assert.equal(row?.fit_level, 4);
  db.close();
});

test('handleFitCheck stores a level and completes with no queue result', async () => {
  const db = await openDb();
  const jobs = createJobService(db);
  const fit = createFitService(db);
  const queue = createQueueService(db);
  const profile = createProfileService(db);
  const resume = 'Built Go services at Stripe.';
  await profile.saveProfile(1, { resume });
  const saved = await jobs.saveJob({
    title: 'Backend Engineer',
    url: 'https://example.test/role',
    description: 'Go services',
    company: 'Spotify',
    status: 'new',
    user_id: 1,
  });
  const queued = await queue.enqueue({ type: 'fit_check', userId: 1, jobId: saved.id }, 1);
  const leased = await queue.leaseNextJob('worker');

  let calls = 0;
  await handleFitCheck({
    queueId: leased!.id,
    userId: 1,
    jobId: saved.id,
    aiAvailable: true,
    queueService: queue,
    profileService: profile,
    fitService: fit,
    aiService: aiStub({
      checkFit: async () => {
        calls += 1;
        return strong;
      },
    }),
  });

  assert.equal(calls, 1);
  const row = await get<{ status: string; result_json: string | null }>(
    db,
    `SELECT status, result_json FROM job_queue WHERE id = ?`,
    [queued.queueId]
  );
  assert.equal(row?.status, 'COMPLETED');
  assert.equal(row?.result_json, null);

  const job = await jobs.getById(saved.id, 1, { resume, aiAvailable: true });
  assert.equal(job?.fitState, 'done');
  assert.equal(job?.fit?.level, 4);
  assert.deepEqual(job?.fit?.strengths, ['Go services at Stripe']);

  calls = 0;
  const again = await queue.enqueue({ type: 'fit_check', userId: 1, jobId: saved.id }, 1);
  await queue.leaseNextJob('worker');
  await handleFitCheck({
    queueId: again.queueId,
    userId: 1,
    jobId: saved.id,
    aiAvailable: true,
    queueService: queue,
    profileService: profile,
    fitService: fit,
    aiService: aiStub({
      checkFit: async () => {
        calls += 1;
        return strong;
      },
    }),
  });
  assert.equal(calls, 0);
  db.close();
});

test('the final failed attempt stores the hash so it is not retried', async () => {
  const db = await openDb();
  const jobs = createJobService(db);
  const fit = createFitService(db);
  const queue = createQueueService(db);
  const profile = createProfileService(db);
  const resume = 'Built Go services.';
  await profile.saveProfile(1, { resume });
  const saved = await jobs.saveJob({
    title: 'Backend Engineer',
    url: 'https://example.test/fail',
    description: 'Go services',
    status: 'new',
    user_id: 1,
  });
  const queued = await queue.enqueue({ type: 'fit_check', userId: 1, jobId: saved.id }, 1);
  await run(db, `UPDATE job_queue SET attempts = 2 WHERE id = ?`, [queued.queueId]);
  const leased = await queue.leaseNextJob('worker');

  await handleFitCheck({
    queueId: leased!.id,
    userId: 1,
    jobId: saved.id,
    aiAvailable: true,
    queueService: queue,
    profileService: profile,
    fitService: fit,
    aiService: aiStub({
      checkFit: async () => {
        throw new Error('model down');
      },
    }),
  });

  const job = await jobs.getById(saved.id, 1, { resume, aiAvailable: true });
  assert.equal(job?.fitState, 'failed');
  assert.equal(job?.fitFailure, 'transient');
  assert.equal(job?.fit, null);
  const stored = await get<{ fit_error: string | null; fit_input_hash: string | null }>(
    db,
    `SELECT fit_error, fit_input_hash FROM jobs WHERE id = ?`,
    [saved.id]
  );
  assert.equal(stored?.fit_error, FIT_TRANSIENT_ERROR);
  assert.equal(stored?.fit_input_hash, fitInputHash(resume, 'Backend Engineer', 'Go services'));
  assert.deepEqual(await fit.listDue(1, resume), []);

  await run(db, `UPDATE jobs SET fit_checked_at = ? WHERE id = ?`, [
    new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
    saved.id,
  ]);
  assert.deepEqual(await fit.listDue(1, resume), [saved.id]);
  await run(db, `UPDATE jobs SET fit_checked_at = ? WHERE id = ?`, [new Date().toISOString(), saved.id]);

  const early = await jobs.saveJob({
    title: 'Other',
    url: 'https://example.test/early',
    description: 'Go services',
    status: 'new',
    user_id: 1,
  });
  const retry = await queue.enqueue({ type: 'fit_check', userId: 1, jobId: early.id }, 1);
  await queue.leaseNextJob('worker');
  await handleFitCheck({
    queueId: retry.queueId,
    userId: 1,
    jobId: early.id,
    aiAvailable: true,
    queueService: queue,
    profileService: profile,
    fitService: fit,
    aiService: aiStub({
      checkFit: async () => {
        throw new Error('temporary');
      },
    }),
  });
  assert.deepEqual(await fit.listDue(1, resume), [early.id]);
  db.close();
});

test('a CV edit during the call discards the verdict', async () => {
  const db = await openDb();
  const jobs = createJobService(db);
  const fit = createFitService(db);
  const queue = createQueueService(db);
  const profile = createProfileService(db);
  await profile.saveProfile(1, { resume: 'Built Go services.' });
  const saved = await jobs.saveJob({
    title: 'Backend Engineer',
    url: 'https://example.test/race',
    description: 'Go services',
    status: 'new',
    user_id: 1,
  });
  const queued = await queue.enqueue({ type: 'fit_check', userId: 1, jobId: saved.id }, 1);
  await queue.leaseNextJob('worker');
  await handleFitCheck({
    queueId: queued.queueId,
    userId: 1,
    jobId: saved.id,
    aiAvailable: true,
    queueService: queue,
    profileService: profile,
    fitService: fit,
    aiService: aiStub({
      checkFit: async () => {
        await profile.saveProfile(1, { resume: 'Now a designer with Figma.' });
        return strong;
      },
    }),
  });
  const job = await jobs.getById(saved.id, 1, { resume: 'Now a designer with Figma.', aiAvailable: true });
  assert.equal(job?.fit, null);
  assert.equal(job?.fitState, 'pending');
  db.close();
});

test('suggestions fill empty search settings and never overwrite existing ones', async () => {
  const db = await openDb();
  const queue = createQueueService(db);
  const profile = createProfileService(db);
  const suggestions: ProfileSuggestions = { titleTerms: ['Backend engineer'], skills: ['Go'] };

  await profile.saveProfile(1, { resume: 'Built Go services at Stripe.' });
  const queued = await queue.enqueue({ type: 'profile_suggest', userId: 1 }, 1);
  await handleProfileSuggest({
    queueId: queued.queueId,
    userId: 1,
    aiAvailable: true,
    queueService: queue,
    profileService: profile,
    aiService: aiStub({ suggestFromResume: async () => suggestions }),
  });
  const filled = await profile.getProfile(1);
  assert.deepEqual(filled.titleTerms, ['Backend engineer']);
  assert.deepEqual(filled.skills, ['Go']);
  assert.deepEqual(filled.suggested, suggestions);

  await profile.saveProfile(1, { titleTerms: ['Designer'], skills: [] });
  const second = await queue.enqueue({ type: 'profile_suggest', userId: 1 }, 1);
  await handleProfileSuggest({
    queueId: second.queueId,
    userId: 1,
    aiAvailable: true,
    queueService: queue,
    profileService: profile,
    aiService: aiStub({
      suggestFromResume: async () => ({ titleTerms: ['Writer'], skills: ['SQL'] }),
    }),
  });
  const kept = await profile.getProfile(1);
  assert.deepEqual(kept.titleTerms, ['Designer']);
  assert.deepEqual(kept.skills, []);
  assert.deepEqual(kept.suggested, { titleTerms: ['Writer'], skills: ['SQL'] });

  const row = await get<{ result_json: string | null }>(db, `SELECT result_json FROM job_queue WHERE id = ?`, [
    second.queueId,
  ]);
  assert.equal(row?.result_json, null);
  db.close();
});

test('an account error stores no hash, skips retries, and pauses further fit checks', async () => {
  const db = await openDb();
  const jobs = createJobService(db);
  const fit = createFitService(db);
  const queue = createQueueService(db);
  const profile = createProfileService(db);
  const resume = 'Built Go services.';
  await profile.saveProfile(1, { resume });
  const first = await jobs.saveJob({
    title: 'Backend Engineer',
    url: 'https://example.test/account',
    description: 'Go services',
    status: 'new',
    user_id: 1,
    match_score: 10,
  });
  const second = await jobs.saveJob({
    title: 'Platform Engineer',
    url: 'https://example.test/account-2',
    description: 'Go services',
    status: 'new',
    user_id: 1,
    match_score: 1,
  });

  const scheduler = createFitScheduler(queue, profile, fit, { aiAvailable: true, dailyCap: 200 });
  await scheduler.enqueueDue();
  assert.equal(await fit.countRecentChecks(1), 2);

  const leased = await queue.leaseNextJob('worker');
  const payload = JSON.parse(leased!.job_data) as { jobId: number };
  let calls = 0;
  let paused = false;
  await handleFitCheck({
    queueId: leased!.id,
    userId: 1,
    jobId: payload.jobId,
    aiAvailable: true,
    queueService: queue,
    profileService: profile,
    fitService: fit,
    aiService: aiStub({
      checkFit: async () => {
        calls += 1;
        throw new OpenRouterAccountError(401);
      },
    }),
    onAccountError: () => {
      paused = true;
      scheduler.pause();
    },
  });

  assert.equal(calls, 1);
  assert.equal(paused, true);
  assert.equal(payload.jobId, first.id);
  const queueRow = await get<{ status: string }>(db, `SELECT status FROM job_queue WHERE id = ?`, [leased!.id]);
  assert.equal(queueRow?.status, 'DEAD_LETTER');
  assert.equal(await fit.countRecentChecks(1), 1);

  const failed = await jobs.getById(first.id, 1, { resume, aiAvailable: true });
  assert.equal(failed?.fitState, 'failed');
  assert.equal(failed?.fitFailure, 'account');
  assert.equal(failed?.fit, null);
  const stored = await get<{ fit_error: string | null; fit_input_hash: string | null }>(
    db,
    `SELECT fit_error, fit_input_hash FROM jobs WHERE id = ?`,
    [first.id]
  );
  assert.equal(stored?.fit_error, FIT_ACCOUNT_ERROR);
  assert.equal(stored?.fit_input_hash, null);
  assert.equal(await fit.hasAccountError(1), true);
  assert.deepEqual(await fit.listDue(1, resume), [first.id, second.id]);

  await scheduler.enqueueDue();
  assert.equal(await fit.countRecentChecks(1), 1);

  const resumed = createFitScheduler(queue, profile, fit, { aiAvailable: true, dailyCap: 200 });
  await resumed.enqueueDue();
  assert.equal(await fit.countRecentChecks(1), 3);

  const again = await queue.leaseNextJob('worker');
  const againPayload = JSON.parse(again!.job_data) as { jobId: number };
  await handleFitCheck({
    queueId: again!.id,
    userId: 1,
    jobId: againPayload.jobId,
    aiAvailable: true,
    queueService: queue,
    profileService: profile,
    fitService: fit,
    aiService: aiStub(),
  });
  const recovered = await jobs.getById(againPayload.jobId, 1, { resume, aiAvailable: true });
  assert.equal(recovered?.fitState, 'done');
  assert.equal(recovered?.fit?.level, 4);
  db.close();
});
