import assert from 'node:assert/strict';
import test from 'node:test';
import { CV_MATCH_TOP_N, matchRole } from './cvMatch';
import { l2normalize } from './vectors';

const axis = l2normalize(Float32Array.of(1, 0, 0));
const across = l2normalize(Float32Array.of(0, 1, 0));
const up = l2normalize(Float32Array.of(0, 0, 1));

test('matchRole orders chunks best first and averages the top N', () => {
  const result = matchRole(axis, [
    { index: 3, vector: up },
    { index: 1, vector: l2normalize(Float32Array.of(1, 1, 0)) },
    { index: 0, vector: axis },
    { index: 2, vector: l2normalize(Float32Array.of(1, 3, 0)) },
  ]);
  assert.ok(result);
  assert.equal(result.chunks.length, CV_MATCH_TOP_N);
  assert.deepEqual(
    result.chunks.map((chunk) => chunk.index),
    [0, 1, 2]
  );
  assert.ok(result.chunks[0].score > result.chunks[1].score);
  assert.ok(result.chunks[1].score > result.chunks[2].score);
  const mean = result.chunks.reduce((sum, chunk) => sum + chunk.score, 0) / CV_MATCH_TOP_N;
  assert.ok(Math.abs(result.score - mean) < 1e-6);
  assert.ok(result.chunks.every((chunk) => chunk.index !== 3));
});

test('a role that matches several chunks outranks one perfect line', () => {
  const chunks = [
    { index: 0, vector: axis },
    { index: 1, vector: across },
    { index: 2, vector: up },
  ];
  const specialist = matchRole(axis, chunks);
  const generalist = matchRole(l2normalize(Float32Array.of(1, 1, 1)), chunks);
  assert.ok(specialist && generalist);
  assert.ok(generalist.score > specialist.score);
});

test('top-N averaging uses every chunk when the CV has fewer than N', () => {
  const result = matchRole(axis, [
    { index: 0, vector: axis },
    { index: 1, vector: across },
  ]);
  assert.ok(result);
  assert.equal(result.chunks.length, 2);
  assert.deepEqual(
    result.chunks.map((chunk) => chunk.index),
    [0, 1]
  );
  assert.ok(Math.abs(result.score - 0.5) < 1e-6);
});

test('no chunks returns null', () => {
  assert.equal(matchRole(axis, []), null);
});

test('ties keep chunk order', () => {
  const result = matchRole(axis, [
    { index: 4, vector: axis },
    { index: 2, vector: across },
    { index: 7, vector: axis },
  ]);
  assert.deepEqual(
    result?.chunks.map((chunk) => chunk.index),
    [4, 7, 2]
  );
  assert.equal(result?.chunks[0].score, result?.chunks[1].score);
});

test('different vector lengths throw', () => {
  assert.throws(
    () => matchRole(Float32Array.of(1, 0), [{ index: 0, vector: Float32Array.of(1, 0, 0) }]),
    /same length/
  );
});
