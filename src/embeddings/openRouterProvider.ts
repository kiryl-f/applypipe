import { openRouterHeaders } from '../services/openRouterHeaders';
import { EmbeddingAccountError, EmbeddingRateLimitError } from './errors';
import type { EmbeddingProvider } from './provider';
import { l2normalize } from './vectors';

const EMBEDDINGS_URL = 'https://openrouter.ai/api/v1/embeddings';
const BATCH_SIZE = 64;
// text-embedding-3-small takes about 8,191 tokens. 24,000 characters stays
// under that for English and keeps a long posting's requirements section.
const MAX_INPUT_CHARS = 24_000;
const TIMEOUT_MS = 60_000;

export interface OpenRouterProviderConfig {
  apiKey: string;
  model: string;
  endpoint?: string;
  fetchImpl?: typeof fetch;
}

interface EmbeddingRow {
  index?: number;
  embedding?: number[];
}

export function createOpenRouterProvider(config: OpenRouterProviderConfig): EmbeddingProvider {
  let dim = 0;
  const fetchImpl = config.fetchImpl ?? fetch;
  const endpoint = config.endpoint ?? EMBEDDINGS_URL;

  return {
    model: config.model,
    get dim() {
      return dim;
    },
    async embed(texts: string[]): Promise<Float32Array[]> {
      if (texts.length === 0) return [];
      const clipped = texts.map((text) => text.slice(0, MAX_INPUT_CHARS));
      const out: Float32Array[] = new Array(clipped.length);
      for (let start = 0; start < clipped.length; start += BATCH_SIZE) {
        const batch = clipped.slice(start, start + BATCH_SIZE);
        const response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: openRouterHeaders(config.apiKey),
          body: JSON.stringify({ model: config.model, input: batch }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (response.status === 401 || response.status === 402) {
          throw new EmbeddingAccountError(response.status);
        }
        if (response.status === 429) throw new EmbeddingRateLimitError();
        if (!response.ok) throw new Error('OpenRouter embeddings request failed');

        const body = (await response.json()) as { data?: EmbeddingRow[] };
        const rows = [...(body.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
        if (rows.length !== batch.length) throw new Error('OpenRouter embeddings returned an unexpected response');
        for (let i = 0; i < rows.length; i++) {
          const embedding = rows[i].embedding;
          if (!Array.isArray(embedding) || embedding.length === 0) {
            throw new Error('OpenRouter embeddings returned an unexpected response');
          }
          const vector = l2normalize(Float32Array.from(embedding));
          if (dim === 0) dim = vector.length;
          if (vector.length !== dim) throw new Error('OpenRouter embeddings changed dimension');
          out[start + i] = vector;
        }
      }
      return out;
    },
  };
}
