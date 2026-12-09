import assert from 'node:assert/strict';
import test from 'node:test';
import { EmbeddingAccountError, EmbeddingRateLimitError } from './errors';
import { createEmbedSweep } from './embedSweep';

function deps(overrides: {
  enabled?: boolean;
  prepare?: () => Promise<void>;
  embed?: () => Promise<number>;
  users?: number[];
  now?: () => number;
}) {
  const syncs: number[] = [];
  const embeds: number[] = [];
  const sweep = createEmbedSweep({
    enabled: overrides.enabled ?? true,
    prepare: overrides.prepare,
    now: overrides.now,
    profileService: { listUsersWithResume: async () => overrides.users ?? [1] },
    embeddingService: {
      listChunkUserIds: async () => [],
      syncResume: async (userId) => {
        syncs.push(userId);
      },
      embedStale: async (limit) => {
        embeds.push(limit);
        if (overrides.embed) return overrides.embed();
        return 0;
      },
    },
  });
  return { sweep, syncs, embeds };
}

test('the sweep syncs resumes and embeds a small batch', async () => {
  const { sweep, syncs, embeds } = deps({});
  await sweep.run();
  assert.deepEqual(syncs, [1]);
  assert.deepEqual(embeds, [32]);
});

test('the sweep stays quiet when it is off and never throws on a provider failure', async () => {
  const off = deps({ enabled: false });
  await off.sweep.run();
  assert.deepEqual(off.embeds, []);

  const failing = deps({
    embed: async () => {
      throw new Error('network down');
    },
  });
  await failing.sweep.run();
  await failing.sweep.run();
  assert.equal(failing.embeds.length, 1);
});

test('401 and 402 pause the sweep until restart', async () => {
  for (const status of [401, 402]) {
    let t = 0;
    const paused = deps({
      now: () => t,
      embed: async () => {
        throw new EmbeddingAccountError(status);
      },
    });
    await paused.sweep.run();
    t += 60 * 60 * 1000;
    await paused.sweep.run();
    assert.equal(paused.embeds.length, 1);
  }
});

test('an idle sweep waits 60 seconds before running again', async () => {
  let t = 1_000;
  const { sweep, embeds, syncs } = deps({ now: () => t, embed: async () => 0 });
  await sweep.run();
  await sweep.run();
  t += 59_999;
  await sweep.run();
  assert.deepEqual(embeds, [32]);
  assert.deepEqual(syncs, [1]);
  t += 1;
  await sweep.run();
  assert.deepEqual(embeds, [32, 32]);
  assert.deepEqual(syncs, [1, 1]);
});

test('a sweep that embedded something runs again on the next loop', async () => {
  let t = 1_000;
  const { sweep, embeds } = deps({ now: () => t, embed: async () => 3 });
  await sweep.run();
  await sweep.run();
  assert.deepEqual(embeds, [32, 32]);
});

test('a 429 or other failure waits 5 minutes', async () => {
  for (const error of [new EmbeddingRateLimitError(), new Error('network down')]) {
    let t = 1_000;
    let calls = 0;
    const { sweep, embeds } = deps({
      now: () => t,
      embed: async () => {
        calls += 1;
        if (calls === 1) throw error;
        return 1;
      },
    });
    await sweep.run();
    await sweep.run();
    t += 5 * 60_000 - 1;
    await sweep.run();
    assert.equal(embeds.length, 1);
    t += 1;
    await sweep.run();
    assert.equal(embeds.length, 2);
  }
});

test('the first model load does not block the sweep', async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { sweep, embeds } = deps({ prepare: () => gate });
  await sweep.run();
  assert.deepEqual(embeds, []);
  release();
  await new Promise((resolve) => setImmediate(resolve));
  await sweep.run();
  assert.deepEqual(embeds, [32]);
});
