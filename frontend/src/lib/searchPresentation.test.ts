import assert from 'node:assert/strict';
import test from 'node:test';
import type { SearchRun, SourceSummary } from './api';
import { describeSearch, explainRun, sourceAttribution, sourceLabel, sourceSummaryLine } from './searchPresentation';

const ADZUNA_SKIP = 'Adzuna skipped: add ADZUNA_APP_ID and ADZUNA_APP_KEY to search beyond company boards.';

function summary(partial: Partial<SourceSummary> & Pick<SourceSummary, 'company'>): SourceSummary {
  return {
    source: `greenhouse:${partial.company.toLowerCase()}`,
    fetched: 0,
    matched: 0,
    droppedTitle: 0,
    droppedExcluded: 0,
    droppedLocation: 0,
    droppedRegion: 0,
    added: 0,
    alreadyHad: 0,
    dismissed: 0,
    overCap: 0,
    saveErrors: 0,
    errors: 0,
    errorMessage: null,
    nearMisses: [],
    ...partial,
  };
}

function run(partial: Partial<SearchRun> = {}): SearchRun {
  return {
    summaries: [],
    notes: [],
    locations: ['remote'],
    createdAt: '2026-12-09T12:00:00.000Z',
    ...partial,
  };
}

test('a run dropped entirely by title says how many roles were checked', () => {
  const explained = explainRun(
    run({
      summaries: [
        summary({ company: 'Cloudflare', fetched: 545, droppedTitle: 545 }),
        summary({ company: 'Vercel', source: 'greenhouse:vercel', fetched: 81, droppedTitle: 81 }),
      ],
    })
  );
  assert.equal(explained.headline, 'No new roles. None of the 626 roles checked matched your job titles.');
  assert.equal(explained.headlineError, false);
});

test('title matches that miss the location name the places they do list', () => {
  const explained = explainRun(
    run({
      summaries: [
        summary({
          company: 'Vercel',
          source: 'greenhouse:vercel',
          fetched: 81,
          droppedTitle: 71,
          droppedLocation: 10,
          matched: 10,
          nearMisses: [
            { title: 'Marketing Manager', reason: 'location', detail: 'Hybrid' },
            { title: 'Marketing Lead', reason: 'location', detail: 'Hybrid - San Francisco' },
          ],
        }),
      ],
    })
  );
  assert.equal(
    explained.headline,
    'No new roles. 10 roles matched your titles but not your location "remote" (they say Hybrid or Hybrid - San Francisco).'
  );
});

test('matches already in the list are described that way', () => {
  const explained = explainRun(
    run({
      summaries: [summary({ company: 'Cloudflare', fetched: 10, droppedTitle: 6, alreadyHad: 4, matched: 4 })],
    })
  );
  assert.equal(explained.headline, 'No new roles. The 4 matches are already in your list.');
});

test('a board error keeps the profile hint and another source does not', () => {
  const board = explainRun(
    run({
      summaries: [
        summary({
          company: 'Vercel',
          source: 'greenhouse:vercel',
          errors: 1,
          errorMessage: 'Not found',
        }),
      ],
    })
  );
  assert.equal(board.headline, "Vercel couldn't be loaded: Not found. Check the board name in Profile.");
  assert.equal(board.headlineError, true);

  const other = explainRun(
    run({
      summaries: [summary({ company: 'Adzuna', source: 'adzuna', errors: 1, errorMessage: 'Not found' })],
    })
  );
  assert.equal(other.headline, "Adzuna couldn't be loaded: Not found.");
  assert.equal(other.headline.includes('Profile'), false);
});

test('a skipped source is a detail, never the headline', () => {
  const added = explainRun(
    run({
      summaries: [
        summary({ company: 'Cloudflare', fetched: 3, added: 2, droppedTitle: 1 }),
        summary({ company: 'Vercel', source: 'greenhouse:vercel', fetched: 2, added: 1, droppedTitle: 1 }),
      ],
      notes: [ADZUNA_SKIP],
    })
  );
  assert.equal(added.headline, '3 new roles: 2 from Cloudflare, 1 from Vercel.');
  assert.deepEqual(added.details, [{ text: ADZUNA_SKIP, error: false }]);

  const none = explainRun(
    run({
      summaries: [summary({ company: 'Cloudflare', fetched: 4, droppedTitle: 4 })],
      notes: [ADZUNA_SKIP],
    })
  );
  assert.equal(none.headline, 'No new roles. None of the 4 roles checked matched your job titles.');
  assert.equal(none.headline.includes('Adzuna'), false);
  assert.equal(none.details[0]?.text, ADZUNA_SKIP);
});

test('an older result without drop counts still explains itself', () => {
  const older = summary({
    company: 'Cloudflare',
    fetched: 545,
    matched: 0,
    droppedTitle: null,
    droppedExcluded: null,
    droppedLocation: null,
    dismissed: null,
    overCap: null,
    saveErrors: null,
  });
  const explained = explainRun(run({ locations: [], summaries: [older] }));
  assert.equal(explained.headline, 'No new roles.');
  assert.equal(sourceSummaryLine(older, []), 'Cloudflare — checked 545, matched 0, 0 new');
});

test('remote board names show in the run, and an interval note is never the headline', () => {
  assert.equal(sourceLabel('remotive'), 'Remotive');
  assert.equal(sourceLabel('remoteok'), 'RemoteOK');
  assert.equal(sourceLabel('himalayas'), 'Himalayas');
  assert.equal(sourceAttribution('remoteok'), 'via Remote OK');
  assert.equal(sourceAttribution('greenhouse'), null);

  const note = 'Remotive checked 3 hours ago; next check in 9 hours';
  const explained = explainRun(
    run({
      summaries: [summary({ company: 'Remotive', source: 'remotive', fetched: 14, added: 1, droppedTitle: 13 })],
      notes: [note, ADZUNA_SKIP],
    })
  );
  assert.equal(explained.headline, '1 new role: 1 from Remotive.');
  assert.equal(explained.headline.includes('checked'), false);
  assert.equal(explained.details.some((detail) => detail.text === note), true);

  const idle = explainRun(run({ notes: [note] }));
  assert.equal(idle.headline, 'No new roles.');
  assert.equal(idle.details[0]?.text, note);
});

test('a source line names the largest drops', () => {
  const line = sourceSummaryLine(
    summary({ company: 'Cloudflare', fetched: 545, droppedTitle: 539, droppedLocation: 6 }),
    ['remote']
  );
  assert.equal(line, 'Cloudflare — 545 checked · 539 not your titles · 6 not remote · 0 new');
});

test('the status line names the current source, then how many roles were new', () => {
  const createdAt = new Date(Date.now() - 2 * 60 * 1000).toISOString();
  const base = { searching: false, queued: false, ready: true, progress: null };
  assert.equal(
    describeSearch({
      ...base,
      run: run({ createdAt, summaries: [summary({ company: 'Cloudflare', fetched: 3, added: 3 })] }),
    }).message,
    'Last search 2 min ago · 3 new'
  );
  assert.equal(
    describeSearch({
      ...base,
      run: run({ createdAt, summaries: [summary({ company: 'Cloudflare', fetched: 3, droppedTitle: 3 })] }),
    }).message,
    'Last search 2 min ago · no new roles'
  );
  assert.equal(
    describeSearch({
      ...base,
      searching: true,
      run: null,
      progress: { step: 'fetching', source: 'Vercel', index: 2, total: 3, summaries: [], locations: ['remote'] },
    }).message,
    'Searching Vercel (2 of 3)…'
  );
});
