import assert from 'node:assert/strict';
import test from 'node:test';
import { ScheduledSearch } from './profileService';
import { createSearchScheduler } from './searchSchedule';

const MINUTE = 60_000;
const NOW = Date.parse('2026-12-11T12:00:00Z');

function sqliteTime(ms: number): string {
  return new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
}

function scheduler(scheduled: ScheduledSearch[], lastSearchAt: Record<number, number | undefined>, pending: number[] = []) {
  const enqueued: number[] = [];
  const queue = {
    hasPendingTask: async (userId: number) => pending.includes(userId),
    latestTaskCreatedAt: async (userId: number) => {
      const at = lastSearchAt[userId];
      return at === undefined ? null : sqliteTime(at);
    },
    enqueue: async (_data: unknown, userId: number) => {
      enqueued.push(userId);
      return 1;
    },
  };
  const profiles = { listScheduledSearches: async () => scheduled };
  return { run: () => createSearchScheduler(queue as never, profiles).enqueueDue(NOW), enqueued };
}

test('every-30-minute searches are enqueued once 30 minutes have passed', async () => {
  const early = scheduler([{ userId: 1, cadence: '30m' }], { 1: NOW - 29 * MINUTE });
  await early.run();
  assert.deepEqual(early.enqueued, []);

  const due = scheduler([{ userId: 1, cadence: '30m' }], { 1: NOW - 30 * MINUTE });
  await due.run();
  assert.deepEqual(due.enqueued, [1]);
});

test('daily searches still wait a day, and nothing piles up behind a pending search', async () => {
  const s = scheduler(
    [
      { userId: 1, cadence: 'daily' },
      { userId: 2, cadence: 'daily' },
      { userId: 3, cadence: '30m' },
      { userId: 4, cadence: '30m' },
    ],
    { 1: NOW - 23 * 60 * MINUTE, 2: NOW - 24 * 60 * MINUTE, 3: NOW - 60 * MINUTE },
    [3]
  );
  await s.run();
  assert.deepEqual(s.enqueued, [2, 4]);
});
