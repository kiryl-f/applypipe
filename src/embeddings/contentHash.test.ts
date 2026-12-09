import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { contentHash } from './contentHash';

test('contentHash is a hex sha256 of the model and the text together', () => {
  const expected = createHash('sha256').update('openai/text-embedding-3-small\n').update('Role text').digest('hex');
  assert.equal(contentHash('openai/text-embedding-3-small', 'Role text'), expected);
  assert.match(expected, /^[0-9a-f]{64}$/);
  assert.equal(contentHash('m', 't'), contentHash('m', 't'));
  assert.notEqual(contentHash('m', 't'), contentHash('other', 't'));
  assert.notEqual(contentHash('m', 't'), contentHash('m', 'other'));
  assert.notEqual(contentHash('ab', 'c'), contentHash('a', 'bc'));
});
