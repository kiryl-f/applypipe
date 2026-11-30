import assert from 'node:assert/strict';
import test from 'node:test';
import { parseFitReply } from './fitReply';
import { parseSuggestionReply } from './suggestPrompt';

const valid = {
  verdict: 'possible',
  summary: 'The CV shows Go and misses the stated leadership scope.',
  strengths: ['Shipped Go services'],
  gaps: ['No people management'],
};

test('parseFitReply accepts a JSON object and drops extra reasons', () => {
  const raw = JSON.stringify({
    ...valid,
    summary: 'x'.repeat(180),
    strengths: ['one', 'two', 'three', 'four'],
    gaps: ['gap'],
  });
  const parsed = parseFitReply(raw);
  assert.equal(parsed.verdict, 'possible');
  assert.equal(parsed.summary.length, 160);
  assert.deepEqual(parsed.strengths, ['one', 'two', 'three']);
  assert.deepEqual(parsed.gaps, ['gap']);
});

test('parseFitReply reads JSON wrapped in a fence', () => {
  const parsed = parseFitReply('```json\n' + JSON.stringify(valid) + '\n```');
  assert.equal(parsed.verdict, 'possible');
  assert.equal(parsed.strengths[0], 'Shipped Go services');
});

test('parseFitReply rejects an unknown verdict, missing fields, and prose', () => {
  assert.throws(() => parseFitReply(JSON.stringify({ ...valid, verdict: 'great' })), /unknown verdict/);
  assert.throws(() => parseFitReply(JSON.stringify({ verdict: 'strong', strengths: [], gaps: [] })), /no summary/);
  assert.throws(() => parseFitReply(JSON.stringify({ verdict: 'weak', summary: 'No overlap.' })), /strengths or gaps/);
  assert.throws(() => parseFitReply('not json'), /invalid JSON/);
  assert.throws(
    () => parseFitReply(JSON.stringify({ ...valid, strengths: ['ok', 2] })),
    /strengths must be text/
  );
});

test('parseSuggestionReply caps titles and skills', () => {
  const parsed = parseSuggestionReply(
    JSON.stringify({
      titleTerms: ['Engineer', 'engineer', 'Designer', 'PM', 'Writer', 'Extra'],
      skills: Array.from({ length: 16 }, (_, index) => `skill ${index}`),
    })
  );
  assert.deepEqual(parsed.titleTerms, ['Engineer', 'Designer', 'PM', 'Writer', 'Extra']);
  assert.equal(parsed.skills.length, 15);
});

test('parseSuggestionReply rejects a non-JSON reply', () => {
  assert.throws(() => parseSuggestionReply('here are some jobs'), /invalid JSON/);
});
