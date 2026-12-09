import assert from 'node:assert/strict';
import test from 'node:test';
import { Config } from '../config';
import { createEmbeddingProvider } from './provider';

function config(overrides: { provider: Config['embed']['provider']; apiKey?: string; model?: string }): Config {
  return {
    port: 0,
    dbPath: ':memory:',
    secretToken: '',
    openRouter: { apiKey: overrides.apiKey ?? '', model: '', fitModel: '', endpoint: '' },
    fitDailyCap: 200,
    adzuna: { appId: '', appKey: '', country: 'us' },
    serper: { apiKey: '', intervalHours: 24 },
    gemini: { apiKey: '', model: '', dimensions: 768, baseUrl: '' },
    embed: {
      provider: overrides.provider,
      model: overrides.model ?? (overrides.provider === 'local' ? 'Xenova/gte-small' : 'openai/text-embedding-3-small'),
      dailyCap: 1000,
      sweep: true,
    },
    mcp: { port: 0, token: '', userId: null },
    corsOrigin: '',
    sessionTtlMs: 1,
  };
}

test('openrouter without an API key is off, and off stays off', () => {
  assert.equal(createEmbeddingProvider(config({ provider: 'openrouter', apiKey: '' })), null);
  assert.equal(createEmbeddingProvider(config({ provider: 'off', apiKey: 'test-key' })), null);
});

test('openrouter with a key and the local provider are constructed without a model call', () => {
  const remote = createEmbeddingProvider(config({ provider: 'openrouter', apiKey: 'test-key', model: 'openai/text-embedding-3-small' }));
  assert.equal(remote?.model, 'openai/text-embedding-3-small');
  const local = createEmbeddingProvider(config({ provider: 'local' }));
  assert.equal(local?.model, 'Xenova/gte-small');
  assert.equal(typeof (local as { prepare?: unknown } | null)?.prepare, 'function');
});
