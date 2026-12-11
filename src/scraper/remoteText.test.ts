import assert from 'node:assert/strict';
import test from 'node:test';
import { mentionsRemote } from './remoteText';

test('titles decide first', () => {
  assert.equal(mentionsRemote('Senior Engineer (100% Remoto)'), true);
  assert.equal(mentionsRemote('Full Stack Developer - Remote'), true);
  assert.equal(mentionsRemote('Backend Engineer (Hybrid)', 'This role is fully remote'), false);
  assert.equal(mentionsRemote('Engineer', 'This role is remote and can be executed globally'), true);
});

test('descriptions: clear remote beats hybrid, plain hybrid and negatives do not count', () => {
  assert.equal(mentionsRemote('Engineer', 'Flexible work options, including a hybrid/remote work model'), true);
  assert.equal(mentionsRemote('Engineer', 'Hybrid: three days in the office, two days remote.'), false);
  assert.equal(mentionsRemote('Engineer', 'This is not a remote role.'), false);
  assert.equal(mentionsRemote('Engineer', 'Télétravail partiel ou total possible'), true);
  assert.equal(mentionsRemote('Engineer', 'Die Position ist zu 100 % remote'), true);
  assert.equal(mentionsRemote('Engineer', 'Join our Warsaw office.'), false);
});

test('part-time remote counts as hybrid', () => {
  assert.equal(mentionsRemote('Engineer', 'Join our London office; remote Fridays.'), false);
  assert.equal(mentionsRemote('Engineer', 'Two days remote, three in the office.'), false);
  assert.equal(mentionsRemote('Engineer', 'Partially remote team in Berlin.'), false);
  assert.equal(mentionsRemote('Engineer', 'Fully remote; the team meets twice a year. Remote days are every day.'), true);
});
