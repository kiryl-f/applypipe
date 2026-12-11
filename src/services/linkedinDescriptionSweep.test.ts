import assert from 'node:assert/strict';
import test from 'node:test';
import type { AxiosInstance } from 'axios';
import { MissingDescription } from './jobService';
import { createLinkedinDescriptionSweep } from './linkedinDescriptionSweep';

const page = (text: string) => `<div class="show-more-less-html__markup"><p>${text}</p></div>`;

function setup(statuses: number[], missing: MissingDescription[], enabled = true) {
  let clock = 0;
  const requested: string[] = [];
  const saved: Array<[number, string]> = [];
  const pending = [...missing];
  const client = {
    get: async (url: string) => {
      requested.push(url.split('/').pop() ?? '');
      const status = statuses.shift() ?? 200;
      return { status, data: status === 200 ? page(`About role ${url.split('/').pop()}`) : '' };
    },
  } as unknown as AxiosInstance;
  const jobs = {
    listMissingDescriptions: async () => pending.slice(),
    updateDescription: async (id: number, _userId: number, description: string) => {
      saved.push([id, description]);
      pending.splice(pending.findIndex((job) => job.id === id), 1);
      return true;
    },
  };
  const sweep = createLinkedinDescriptionSweep({ enabled, jobs, client, now: () => clock });
  return { sweep, requested, saved, advance: (ms: number) => (clock += ms) };
}

const roles: MissingDescription[] = [
  { id: 2, userId: 1, externalId: '222' },
  { id: 1, userId: 1, externalId: '111' },
];

test('fills one description per run and paces the next', async () => {
  const { sweep, requested, saved, advance } = setup([], roles);
  await sweep.run();
  await sweep.run();
  assert.deepEqual(requested, ['222']);
  assert.deepEqual(saved, [[2, 'About role 222']]);

  advance(15_000);
  await sweep.run();
  assert.deepEqual(requested, ['222', '111']);
});

test('throttling backs off longer each time in a row', async () => {
  const { sweep, requested, advance } = setup([429, 999, 200], roles);
  await sweep.run();
  advance(59_000);
  await sweep.run();
  assert.equal(requested.length, 1);

  advance(1_000);
  await sweep.run();
  assert.equal(requested.length, 2);
  advance(60_000);
  await sweep.run();
  assert.equal(requested.length, 2);
  advance(60_000);
  await sweep.run();
  assert.deepEqual(requested, ['222', '222', '222']);
});

test('a removed posting is skipped instead of retried', async () => {
  const { sweep, requested, saved, advance } = setup([404], roles);
  await sweep.run();
  advance(15_000);
  await sweep.run();
  assert.deepEqual(requested, ['222', '111']);
  assert.deepEqual(saved, [[1, 'About role 111']]);
});

test('does nothing when LinkedIn search is off', async () => {
  const { sweep, requested } = setup([], roles, false);
  await sweep.run();
  assert.deepEqual(requested, []);
});
