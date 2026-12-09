import path from 'path';
import { logger } from '../utils/logger';
import type { EmbeddingProvider } from './provider';
import { l2normalize } from './vectors';

const LOCAL_BATCH = 16;
const DEFAULT_MODEL = 'Xenova/gte-small';
// The library default is node_modules/@huggingface/transformers/.cache, which
// a reinstall deletes. Keep the download in the project instead (env.cacheDir).
const MODEL_CACHE_DIR = path.resolve(process.cwd(), '.cache/models');

interface FeatureTensor {
  data: ArrayLike<number>;
  dims: number[];
}

interface FeatureExtractor {
  (texts: string[], options: { pooling: 'mean'; normalize: true }): Promise<FeatureTensor>;
}

interface TransformersModule {
  env: { cacheDir: string | null };
  pipeline: (task: 'feature-extraction', model: string) => Promise<FeatureExtractor>;
}

async function importTransformers(): Promise<TransformersModule> {
  try {
    const loadModule = new Function('return import("@huggingface/transformers")') as () => Promise<TransformersModule>;
    return await loadModule();
  } catch {
    throw new Error('The local embedding provider needs a 64-bit desktop machine.');
  }
}

function vectorsFromTensor(tensor: FeatureTensor, count: number): Float32Array[] {
  const data = tensor.data instanceof Float32Array ? tensor.data : Float32Array.from(tensor.data);
  const width = tensor.dims[tensor.dims.length - 1];
  const rows = tensor.dims.length >= 2 ? tensor.dims[tensor.dims.length - 2] : count;
  if (!width || rows !== count || data.length < count * width) {
    throw new Error('Local embedding model returned an unexpected shape');
  }
  const vectors: Float32Array[] = [];
  for (let i = 0; i < count; i++) {
    vectors.push(l2normalize(data.slice(i * width, (i + 1) * width)));
  }
  return vectors;
}

export interface LocalEmbeddingProvider extends EmbeddingProvider {
  prepare(): Promise<void>;
}

export function createLocalProvider(config: { model?: string } = {}): LocalEmbeddingProvider {
  const model = config.model?.trim() || DEFAULT_MODEL;
  let dim = 0;
  let pipelinePromise: Promise<FeatureExtractor> | null = null;

  function load(): Promise<FeatureExtractor> {
    if (!pipelinePromise) {
      const started = Date.now();
      pipelinePromise = importTransformers()
        .then((api) => {
          api.env.cacheDir = MODEL_CACHE_DIR;
          return api.pipeline('feature-extraction', model);
        })
        .then((extractor) => {
          logger.info(`Loaded embedding model ${model} in ${Date.now() - started}ms`);
          return extractor;
        })
        .catch((err: unknown) => {
          pipelinePromise = null;
          throw err;
        });
    }
    return pipelinePromise;
  }

  return {
    model,
    get dim() {
      return dim;
    },
    prepare(): Promise<void> {
      return load().then(() => undefined);
    },
    async embed(texts: string[]): Promise<Float32Array[]> {
      if (texts.length === 0) return [];
      const extractor = await load();
      const out: Float32Array[] = [];
      for (let start = 0; start < texts.length; start += LOCAL_BATCH) {
        const batch = texts.slice(start, start + LOCAL_BATCH);
        const tensor = await extractor(batch, { pooling: 'mean', normalize: true });
        for (const vector of vectorsFromTensor(tensor, batch.length)) {
          if (dim === 0) dim = vector.length;
          if (vector.length !== dim) throw new Error('Local embedding model changed dimension');
          out.push(vector);
        }
      }
      return out;
    },
  };
}
