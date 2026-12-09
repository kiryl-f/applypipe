import { Config } from '../config';
import { createLocalProvider, LocalEmbeddingProvider } from './localProvider';
import { createOpenRouterProvider } from './openRouterProvider';

export interface EmbeddingProvider {
  model: string;
  dim: number;
  embed(texts: string[]): Promise<Float32Array[]>;
}

export function isLocalProvider(provider: EmbeddingProvider): provider is LocalEmbeddingProvider {
  return typeof (provider as LocalEmbeddingProvider).prepare === 'function';
}

export function createEmbeddingProvider(config: Config): EmbeddingProvider | null {
  if (config.embed.provider === 'off') return null;
  if (config.embed.provider === 'local') return createLocalProvider({ model: config.embed.model });
  if (!config.openRouter.apiKey) return null;
  return createOpenRouterProvider({
    apiKey: config.openRouter.apiKey,
    model: config.embed.model,
  });
}
