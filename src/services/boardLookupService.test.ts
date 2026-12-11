import assert from 'node:assert/strict';
import test from 'node:test';
import { boardProbeUrl } from './boardLookup';
import { JOB_SOURCE_USER_AGENT } from '../scraper/userAgent';
import {
  NOT_FOUND_MESSAGE,
  createBoardLookupService,
  type BoardLookupClient,
} from './boardLookupService';

function routes(map: Record<string, { status: number; data: unknown } | 'throw'>) {
  const calls: string[] = [];
  const client = {
    get: async (url: string, config: { timeout: number; headers: Record<string, string> }) => {
      calls.push(url);
      assert.equal(config.timeout, 5_000);
      assert.equal(config.headers['User-Agent'], JOB_SOURCE_USER_AGENT);
      const route = map[url];
      if (!route || route === 'throw') throw new Error('timeout');
      return route;
    },
  } as BoardLookupClient;
  return { client, calls };
}

test('lookup reports every live board and how many titles match', async () => {
  const { client, calls } = routes({
    [boardProbeUrl('ashby', 'linear')]: {
      status: 200,
      data: { jobs: [{ title: 'Full Stack Engineer' }, { title: 'Designer' }, { title: '' }] },
    },
    [boardProbeUrl('greenhouse', 'posthog')]: {
      status: 200,
      data: { jobs: [{ title: 'Full Stack Engineer' }] },
    },
    [boardProbeUrl('lever', 'post-hog')]: {
      status: 200,
      data: [{ text: 'Support' }],
    },
  });
  const lookup = createBoardLookupService(client);

  const linear = await lookup.lookup(1, 'Linear', ['Full Stack Engineer']);
  assert.deepEqual(linear.boards, [
    { source: 'ashby', token: 'linear', openRoles: 3, titleMatches: 1 },
  ]);
  assert.match(linear.message ?? '', /Couldn't reach Greenhouse or Lever/i);
  assert.deepEqual(calls, [
    boardProbeUrl('greenhouse', 'linear'),
    boardProbeUrl('lever', 'linear'),
    boardProbeUrl('ashby', 'linear'),
  ]);

  calls.length = 0;
  const posthog = await lookup.lookup(1, 'Post Hog', ['Full Stack Engineer']);
  assert.equal(posthog.boards.length, 2);
  assert.deepEqual(posthog.boards[0], {
    source: 'greenhouse',
    token: 'posthog',
    openRoles: 1,
    titleMatches: 1,
  });
  assert.deepEqual(posthog.boards[1], { source: 'lever', token: 'post-hog', openRoles: 1, titleMatches: 0 });
  assert.equal(calls.length, 6);
});

test('a miss tells the user to paste a careers URL, and a URL probes that board only', async () => {
  const miss404 = (status: number, data: unknown) => ({ status, data });
  const { client, calls } = routes({
    [boardProbeUrl('greenhouse', 'vercel')]: { status: 200, data: { jobs: [{ title: 'Engineer' }] } },
  });
  const lookup = createBoardLookupService(client);

  const notFoundClient = {
    get: async (url: string, config: { timeout: number; headers: Record<string, string> }) => {
      calls.push(url);
      assert.equal(config.timeout, 5_000);
      return miss404(404, {});
    },
  } as BoardLookupClient;
  const notFoundLookup = createBoardLookupService(notFoundClient);

  const missing = await notFoundLookup.lookup(1, 'Not A Real Company', []);
  assert.deepEqual(missing.boards, []);
  assert.equal(missing.message, NOT_FOUND_MESSAGE);

  calls.length = 0;
  const pasted = await lookup.lookup(1, 'https://boards.greenhouse.io/vercel/jobs/9', ['Engineer']);
  assert.deepEqual(calls, [boardProbeUrl('greenhouse', 'vercel')]);
  assert.equal(pasted.boards[0]?.token, 'vercel');
  assert.equal(pasted.boards[0]?.titleMatches, 1);

  const other = await lookup.lookup(1, 'https://example.com/careers', []);
  assert.equal(other.message, NOT_FOUND_MESSAGE);
  assert.equal(calls.includes('https://example.com/careers'), false);
});

test('timeouts surface as unreachable and the eleventh lookup in a minute is refused', async () => {
  let now = 1_000_000;
  const { client, calls } = routes({});
  const lookup = createBoardLookupService(client, { now: () => now });
  for (let i = 0; i < 10; i += 1) {
    const missed = await lookup.lookup(4, 'Linear', []);
    assert.match(missed.message ?? '', /Couldn't reach/i);
    assert.equal(missed.boards.length, 0);
  }
  assert.equal(calls.length, 30);
  await assert.rejects(() => lookup.lookup(4, 'Linear', []), /Too many lookups/);
  assert.equal(calls.length, 30);

  now += 60_000;
  await lookup.lookup(4, 'Linear', []);
  assert.equal(calls.length, 33);
});

test('partial lookup answers and zero-role hits drop when another board has openings', async () => {
  const { client } = routes({
    [boardProbeUrl('greenhouse', 'vercel')]: { status: 200, data: { jobs: [{ title: 'Engineer' }] } },
    [boardProbeUrl('lever', 'vercel')]: { status: 404, data: {} },
    [boardProbeUrl('ashby', 'vercel')]: { status: 200, data: { jobs: [] } },
  });
  const lookup = createBoardLookupService(client);
  const result = await lookup.lookup(1, 'Vercel', ['Engineer']);
  assert.equal(result.boards.length, 1);
  assert.equal(result.boards[0]?.source, 'greenhouse');
  assert.equal(result.message, null);
});

test('unreachable boards still return hits from boards that answered', async () => {
  const { client } = routes({
    [boardProbeUrl('greenhouse', 'linear')]: { status: 200, data: { jobs: [{ title: 'Engineer' }] } },
    [boardProbeUrl('lever', 'linear')]: 'throw',
    [boardProbeUrl('ashby', 'linear')]: { status: 503, data: {} },
  });
  const lookup = createBoardLookupService(client);
  const result = await lookup.lookup(1, 'Linear', ['Engineer']);
  assert.equal(result.boards.length, 1);
  assert.match(result.message ?? '', /Couldn't reach Lever/i);
});
