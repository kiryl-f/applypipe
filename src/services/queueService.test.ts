import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSearchResult } from './queueService';

test('parseSearchResult reads older saved counts as added', () => {
  const raw = JSON.stringify({
    summaries: [{ source: 'greenhouse:stripe', fetched: 10, saved: 4, skipped: 6, errors: 1 }],
    notes: ['kept'],
  });
  const parsed = parseSearchResult(raw, '2026-01-01T00:00:00Z');
  assert.ok(parsed);
  assert.equal(parsed.createdAt, '2026-01-01T00:00:00Z');
  assert.deepEqual(parsed.notes, ['kept']);
  assert.deepEqual(parsed.summaries[0], {
    source: 'greenhouse:stripe',
    company: '',
    fetched: 10,
    matched: 0,
    added: 4,
    alreadyHad: 0,
    errors: 1,
    errorMessage: null,
  });
});

test('parseSearchResult keeps the current summary fields', () => {
  const raw = JSON.stringify({
    summaries: [
      {
        source: 'greenhouse:stripe',
        company: 'Stripe',
        fetched: 771,
        matched: 4,
        added: 3,
        alreadyHad: 1,
        errors: 0,
        errorMessage: 'board missing',
      },
    ],
    notes: [],
  });
  const parsed = parseSearchResult(raw, '2026-11-29T00:00:00Z');
  assert.equal(parsed?.summaries[0].company, 'Stripe');
  assert.equal(parsed?.summaries[0].matched, 4);
  assert.equal(parsed?.summaries[0].added, 3);
  assert.equal(parsed?.summaries[0].alreadyHad, 1);
  assert.equal(parsed?.summaries[0].errorMessage, 'board missing');
});
