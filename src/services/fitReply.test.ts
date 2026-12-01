import assert from 'node:assert/strict';
import test from 'node:test';
import { parseFitReply } from './fitReply';
import { parseSuggestionReply } from './suggestPrompt';

const valid = {
  level: 3,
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
  assert.equal(parsed.level, 3);
  assert.equal(parsed.summary.length, 160);
  assert.deepEqual(parsed.strengths, ['one', 'two', 'three']);
  assert.deepEqual(parsed.gaps, ['gap']);
});

test('parseFitReply reads JSON wrapped in a fence and a numeric string level', () => {
  const parsed = parseFitReply('```json\n' + JSON.stringify({ ...valid, level: '4' }) + '\n```');
  assert.equal(parsed.level, 4);
  assert.equal(parsed.strengths[0], 'Shipped Go services');
});

test('parseFitReply accepts an empty strengths list', () => {
  const parsed = parseFitReply(JSON.stringify({ ...valid, level: 1, strengths: [], gaps: ['Different field'] }));
  assert.equal(parsed.level, 1);
  assert.deepEqual(parsed.strengths, []);
});

test('parseFitReply rejects an unknown level, missing fields, and prose', () => {
  assert.throws(() => parseFitReply(JSON.stringify({ ...valid, level: 'great' })), /unknown level/);
  assert.throws(() => parseFitReply(JSON.stringify({ ...valid, level: 0 })), /unknown level/);
  assert.throws(() => parseFitReply(JSON.stringify({ ...valid, level: 6 })), /unknown level/);
  assert.throws(() => parseFitReply(JSON.stringify({ ...valid, level: 1.5 })), /unknown level/);
  assert.throws(() => parseFitReply(JSON.stringify({ ...valid, level: '4.0' })), /unknown level/);
  assert.throws(() => parseFitReply(JSON.stringify({ level: 4, strengths: [], gaps: [] })), /no summary/);
  assert.throws(() => parseFitReply(JSON.stringify({ level: 1, summary: 'No overlap.' })), /strengths or gaps/);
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

test('parseSuggestionReply strips seniority words and drops the duplicates that creates', () => {
  const parsed = parseSuggestionReply(
    JSON.stringify({
      titleTerms: [
        'Senior Frontend Engineer',
        'Frontend Engineer',
        'Staff TypeScript Engineer',
        'Lead Designer',
        'Junior Designer',
      ],
      skills: ['TypeScript', 'React'],
    })
  );
  assert.deepEqual(parsed.titleTerms, ['Frontend Engineer', 'TypeScript Engineer', 'Designer']);
  assert.deepEqual(parsed.skills, ['TypeScript', 'React']);
});

test('parseSuggestionReply rejects a non-JSON reply', () => {
  assert.throws(() => parseSuggestionReply('here are some jobs'), /invalid JSON/);
});
