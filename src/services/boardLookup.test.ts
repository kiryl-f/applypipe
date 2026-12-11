import assert from 'node:assert/strict';
import test from 'node:test';
import { boardProbeUrl, boardTokenCandidates, parseBoardUrl, probeTargets } from './boardLookup';

test('company names become at most three board tokens', () => {
  assert.deepEqual(boardTokenCandidates('Linear'), ['linear']);
  assert.deepEqual(boardTokenCandidates('  Posthog '), ['posthog']);
  assert.deepEqual(boardTokenCandidates('Post Hog'), ['posthog', 'post-hog']);
  assert.deepEqual(boardTokenCandidates('Foo & Bar'), ['foobar', 'foo-bar']);
  assert.deepEqual(boardTokenCandidates('   '), []);
  assert.ok(boardTokenCandidates('A B C D E').length <= 3);
});

test('careers URLs yield the board token', () => {
  assert.deepEqual(parseBoardUrl('https://boards.greenhouse.io/cloudflare'), {
    source: 'greenhouse',
    token: 'cloudflare',
  });
  assert.deepEqual(parseBoardUrl('https://boards.greenhouse.io/cloudflare/jobs/12345'), {
    source: 'greenhouse',
    token: 'cloudflare',
  });
  assert.deepEqual(parseBoardUrl('https://job-boards.greenhouse.io/vercel'), {
    source: 'greenhouse',
    token: 'vercel',
  });
  assert.deepEqual(parseBoardUrl('jobs.lever.co/spotify'), { source: 'lever', token: 'spotify' });
  assert.deepEqual(parseBoardUrl('https://jobs.ashbyhq.com/linear/abc?utm=1'), {
    source: 'ashby',
    token: 'linear',
  });
  assert.equal(parseBoardUrl('https://example.com/jobs/linear'), null);
  assert.equal(parseBoardUrl('not a url'), null);
});

test('a name fans out to at most nine probe URLs and a careers URL stays one', () => {
  const named = probeTargets('Post Hog');
  assert.equal(named?.length, 6);
  assert.deepEqual(
    named?.map((target) => target.url),
    [
      boardProbeUrl('greenhouse', 'posthog'),
      boardProbeUrl('lever', 'posthog'),
      boardProbeUrl('ashby', 'posthog'),
      boardProbeUrl('greenhouse', 'post-hog'),
      boardProbeUrl('lever', 'post-hog'),
      boardProbeUrl('ashby', 'post-hog'),
    ]
  );
  assert.ok((named?.length ?? 0) <= 9);

  const pasted = probeTargets('https://jobs.ashbyhq.com/linear');
  assert.equal(pasted?.length, 1);
  assert.equal(pasted?.[0]?.source, 'ashby');
  assert.equal(pasted?.[0]?.token, 'linear');

  assert.equal(probeTargets('https://example.com/careers'), null);
});
