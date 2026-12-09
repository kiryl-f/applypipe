export function l2normalize(v: Float32Array): Float32Array {
  let sum = 0;
  for (let i = 0; i < v.length; i++) sum += v[i] * v[i];
  const norm = Math.sqrt(sum);
  const out = new Float32Array(v.length);
  if (norm === 0) return out;
  for (let i = 0; i < v.length; i++) out[i] = v[i] / norm;
  return out;
}

export function dot(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) throw new Error('Vectors must have the same length');
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

export function cosine(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) throw new Error('Vectors must have the same length');
  let product = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    product += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return product / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function encodeVector(v: Float32Array): Buffer {
  return Buffer.from(v.buffer, v.byteOffset, v.byteLength);
}

export function decodeVector(blob: Buffer): Float32Array {
  if (blob.length % Float32Array.BYTES_PER_ELEMENT !== 0) {
    throw new Error('Vector blob length must be a multiple of 4');
  }
  // A SQLite blob can be a view into a pooled buffer whose byteOffset is not a
  // multiple of 4. Float32Array requires an aligned offset, so copy the bytes.
  const aligned = new ArrayBuffer(blob.length);
  new Uint8Array(aligned).set(blob);
  return new Float32Array(aligned);
}

export function topK<T>(
  query: Float32Array,
  items: { item: T; vector: Float32Array }[],
  k: number
): { item: T; score: number }[] {
  if (k <= 0 || items.length === 0) return [];
  const ranked = items.map((entry) => ({
    item: entry.item,
    // Stored vectors are L2-normalised, so cosine similarity is the dot product.
    score: dot(query, entry.vector),
  }));
  ranked.sort((a, b) => b.score - a.score);
  return ranked.slice(0, k);
}
