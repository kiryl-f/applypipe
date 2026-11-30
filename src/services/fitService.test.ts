import assert from 'node:assert/strict';
import test from 'node:test';
import sqlite3 from 'sqlite3';
import { setupDatabase } from '../db/database';
import { get, run } from '../db/query';
import { AIService } from './aiService';
import { createFitScheduler } from './fitSchedule';
import { createFitService, fitInputHash } from './fitService';
import { FitAssessment } from './fitReply';
import { handleFitCheck } from './handleFitCheck';
import { handleProfileSuggest } from './handleProfileSuggest';
import { createJobService } from './jobService';
import { createProfileService } from './profileService';
import { createQueueService } from './queueService';
import { ProfileSuggestions } from './suggestPrompt';

const strong: FitAssessment = {
  verdict: 'strong',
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

test('new roles sort strong, possible, unchecked, then weak', async () => {
  const db = await openDb();
  const jobs = createJobService(db);
  const fit = createFitService(db);
  const resume = 'Built Go services.';

  async function add(title: string, score: number, verdict?: 'strong' | 'possible' | 'weak'): Promise<void> {
    const saved = await jobs.saveJob({
      title,
      url: `https://example.test/${title}`,
      description: 'Go',
      status: 'new',
      user_id: 1,
      match_score: score,
    });
    if (verdict) {
      await fit.saveResult(saved.id, 1, fitInputHash(resume, title, 'Go'), {
        verdict,
        summary: `${title} fit.`,
        strengths: ['Go'],
        gaps: [],
      });
    }
  }

  await add('weak', 100, 'weak');
  await add('strong', 1, 'strong');
  await add('unchecked', 80);
  await add('possible', 10, 'possible');
  await jobs.saveJob({
    title: 'Saved strong',
    url: 'https://example.test/saved-strong',
    description: 'Go',
    status: 'saved',
    user_id: 1,
    match_score: 100,
  });

  const list = await jobs.listJobs({ userId: 1 }, { resume, aiAvailable: true });
  assert.deepEqual(
    list.jobs.map((job) => job.title),
    ['strong', 'possible', 'unchecked', 'weak', 'Saved strong']
  );
  assert.equal(list.jobs[0].fitState, 'done');
  assert.equal(list.jobs[2].fitState, 'pending');
  assert.equal(list.jobs[0].fit?.verdict, 'strong');

  const strongOnly = await jobs.listJobs({ userId: 1, fit: 'strong' }, { resume, aiAvailable: true });
  assert.deepEqual(strongOnly.jobs.map((job) => job.title), ['strong']);
  const unchecked = await jobs.listJobs({ userId: 1, fit: 'unchecked' }, { resume, aiAvailable: true });
  assert.deepEqual(
    unchecked.jobs.map((job) => job.title),
    ['unchecked', 'Saved strong']
  );
  db.close();
});

test('handleFitCheck stores a verdict and completes with no queue result', async () => {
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
  assert.equal(job?.fit?.verdict, 'strong');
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
  assert.equal(job?.fit, null);
  assert.deepEqual(await fit.listDue(1, resume), []);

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
