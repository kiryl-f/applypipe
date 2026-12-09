import assert from 'node:assert/strict';
import test from 'node:test';
import { cosine, decodeVector, dot, encodeVector, l2normalize, topK } from './vectors';

function norm(v: Float32Array): number {
  return Math.hypot(...v);
}

test('l2normalize returns a new unit vector and leaves a zero vector as zeros', () => {
  const input = Float32Array.of(3, 4);
  const unit = l2normalize(input);
  assert.notEqual(unit, input);
  assert.equal(input[0], 3);
  assert.equal(input[1], 4);
  assert.ok(Math.abs(norm(unit) - 1) < 1e-6);

  const zero = l2normalize(Float32Array.of(0, 0, 0));
  assert.equal(zero.length, 3);
  assert.deepEqual([...zero], [0, 0, 0]);
  assert.ok(zero.every((value) => !Number.isNaN(value)));
});

test('dot and cosine reject different lengths', () => {
  const a = Float32Array.of(1, 0);
  const b = Float32Array.of(1, 0, 0);
  assert.throws(() => dot(a, b), /same length/);
  assert.throws(() => cosine(a, b), /same length/);
});

test('cosine is 1, -1, and 0 for identical, negated, and orthogonal vectors', () => {
  const v = Float32Array.of(0.2, -0.4, 0.8);
  assert.ok(Math.abs(cosine(v, v) - 1) < 1e-6);
  assert.ok(Math.abs(cosine(v, Float32Array.of(-0.2, 0.4, -0.8)) + 1) < 1e-6);
  assert.ok(Math.abs(cosine(Float32Array.of(1, 0), Float32Array.of(0, 1))) < 1e-6);
});

test('cosine equals the dot product for normalised vectors', () => {
  const a = l2normalize(Float32Array.of(1, 2, 3));
  const b = l2normalize(Float32Array.of(-4, 5, 0.5));
  assert.ok(Math.abs(cosine(a, b) - dot(a, b)) < 1e-6);
});

test('encodeVector and decodeVector round-trip, including a misaligned buffer', () => {
  const wide = Float32Array.of(9, 0.1, -2, 3.5, 9);
  const v = wide.subarray(1, 4);
  const encoded = encodeVector(v);
  const decoded = decodeVector(encoded);
  assert.deepEqual([...decoded], [...v]);

  const misaligned = Buffer.concat([Buffer.alloc(1), encoded]).subarray(1);
  assert.notEqual(misaligned.byteOffset % 4, 0);
  assert.deepEqual([...decodeVector(misaligned)], [...v]);
});

test('decodeVector rejects a blob whose length is not a multiple of 4', () => {
  assert.throws(() => decodeVector(Buffer.from([1, 2, 3, 4, 5])), /multiple of 4/);
});

test('topK sorts by score, keeps ties in input order, and honours k', () => {
  const query = l2normalize(Float32Array.of(1, 0));
  const items = [
    { item: 'a', vector: l2normalize(Float32Array.of(1, 0)) },
    { item: 'b', vector: l2normalize(Float32Array.of(1, 0)) },
    { item: 'c', vector: l2normalize(Float32Array.of(0, 1)) },
  ];
  assert.deepEqual(topK(query, items, 2).map((row) => row.item), ['a', 'b']);
  assert.deepEqual(topK(query, items, 10).map((row) => row.item), ['a', 'b', 'c']);
  assert.deepEqual(topK(query, items, 0), []);
  assert.deepEqual(topK(query, items, -3), []);
  assert.ok(topK(query, items, 1)[0].score > topK(query, items, 3)[2].score);
});
