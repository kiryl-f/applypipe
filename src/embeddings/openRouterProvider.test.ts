import assert from 'node:assert/strict';
import test from 'node:test';
import { EmbeddingAccountError, EmbeddingRateLimitError } from './errors';
import { createOpenRouterProvider } from './openRouterProvider';
import { l2normalize } from './vectors';

function jsonResponse(status: number, body: unknown): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  } as Response;
}

test('OpenRouter batches 64 inputs, clips text, and returns vectors in input order', async () => {
  const calls: Array<{ url: string; headers: Record<string, string>; input: string[]; model: string }> = [];
  const fetchImpl: typeof fetch = async (url, init) => {
    const body = JSON.parse(String(init?.body)) as { model: string; input: string[] };
    const headers = init?.headers as Record<string, string>;
    calls.push({ url: String(url), headers, input: body.input, model: body.model });
    const data = body.input
      .map((text, index) => ({ index, embedding: [1, index + text.length] }))
      .reverse();
    return jsonResponse(200, { data });
  };

  const provider = createOpenRouterProvider({
    apiKey: 'test-key',
    model: 'openai/text-embedding-3-small',
    fetchImpl,
  });
  const texts = Array.from({ length: 65 }, (_, index) => String(index));
  texts[0] = 'x'.repeat(24_001);
  texts[1] = 'y'.repeat(8001);
  const vectors = await provider.embed(texts);

  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://openrouter.ai/api/v1/embeddings');
  assert.equal(calls[0].model, 'openai/text-embedding-3-small');
  assert.equal(calls[0].headers.Authorization, 'Bearer test-key');
  assert.equal(calls[0].headers['HTTP-Referer'], 'https://github.com/applypipe');
  assert.equal(calls[0].headers['X-Title'], 'ApplyPipe');
  assert.equal(calls[0].input.length, 64);
  assert.equal(calls[0].input[0].length, 24_000);
  assert.equal(calls[0].input[1].length, 8001);
  assert.equal(calls[1].input.length, 1);
  assert.equal(calls[1].input[0], '64');
  assert.equal(provider.dim, 2);
  assert.equal(vectors.length, 65);
  const first = l2normalize(Float32Array.of(1, 24_000));
  const fifth = l2normalize(Float32Array.of(1, 6));
  const last = l2normalize(Float32Array.of(1, 2));
  assert.ok(Math.abs(vectors[0][0] - first[0]) < 1e-5);
  assert.ok(Math.abs(vectors[0][1] - first[1]) < 1e-5);
  assert.ok(Math.abs(vectors[5][0] - fifth[0]) < 1e-5);
  assert.ok(Math.abs(vectors[64][0] - last[0]) < 1e-5);
  assert.ok(Math.abs(Math.hypot(...vectors[5]) - 1) < 1e-5);
});

test('OpenRouter 401 and 402 pause, and 429 backs off, without leaking the body', async () => {
  for (const status of [401, 402]) {
    const provider = createOpenRouterProvider({
      apiKey: 'test-key',
      model: 'openai/text-embedding-3-small',
      fetchImpl: async () => jsonResponse(status, { error: 'raw key sk-secret-should-not-leak' }),
    });
    await assert.rejects(() => provider.embed(['hello']), (err: unknown) => {
      assert.ok(err instanceof EmbeddingAccountError);
      assert.equal(err.status, status);
      assert.equal(err.message.includes('sk-secret'), false);
      return true;
    });
  }

  const limited = createOpenRouterProvider({
    apiKey: 'test-key',
    model: 'openai/text-embedding-3-small',
    fetchImpl: async () => jsonResponse(429, { error: 'slow down' }),
  });
  await assert.rejects(() => limited.embed(['hello']), (err: unknown) => err instanceof EmbeddingRateLimitError);
});
