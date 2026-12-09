import { dot } from './vectors';

export const CV_MATCH_TOP_N = 3;

export interface ChunkScore {
  index: number;
  score: number;
}

export interface CvMatch {
  score: number;
  chunks: ChunkScore[];
}

export function matchRole(
  role: Float32Array,
  chunks: { index: number; vector: Float32Array }[]
): CvMatch | null {
  if (chunks.length === 0) return null;
  const ranked = chunks.map((chunk, order) => ({
    index: chunk.index,
    // Stored vectors are L2-normalised, so the dot product is cosine similarity.
    score: dot(role, chunk.vector),
    order,
  }));
  ranked.sort((a, b) => b.score - a.score || a.order - b.order);
  const top = ranked.slice(0, CV_MATCH_TOP_N);
  let sum = 0;
  for (const chunk of top) sum += chunk.score;
  // Mean of the best few chunks, not the single best. One matching skills
  // line would otherwise crown a role; averaging rewards a role that sits
  // near several parts of the CV. Fewer than N chunks uses whatever exists.
  return {
    score: sum / top.length,
    chunks: top.map(({ index, score }) => ({ index, score })),
  };
}
