import assert from 'node:assert/strict';
import test from 'node:test';
import { chunkResume } from './chunkResume';

const LONG_BULLET = 'Built the payments service that reconciled nightly refunds for the whole ledger.';

test('empty input yields no chunks', () => {
  assert.deepEqual(chunkResume(''), []);
  assert.deepEqual(chunkResume('  \n\n\t '), []);
});

test('headings label the chunks under them and are not chunks themselves', () => {
  const chunks = chunkResume(
    ['EXPERIENCE', '', `# Projects`, '', 'Experience:', '', 'SKILLS', ''].join('\n'),
    { minChars: 1 }
  );
  assert.deepEqual(chunks, []);

  const cv = [
    '# Experience',
    '',
    `- ${LONG_BULLET}`,
    '',
    'Projects:',
    '',
    'Shipped an internal directory that the support team used every weekday.',
    '',
    'EDUCATION',
    '',
    'Studied computer science at River College and graduated after four project-heavy years.',
  ].join('\n');
  const labeled = chunkResume(cv, { minChars: 1 });
  assert.deepEqual(labeled.map((chunk) => chunk.heading), ['Experience', 'Projects', 'EDUCATION']);
  assert.equal(labeled[0].text.startsWith('Experience — Built the payments'), true);
  assert.equal(labeled[1].text.startsWith('Projects — Shipped an internal'), true);
  assert.equal(labeled[2].text.startsWith('EDUCATION — Studied computer science'), true);
  assert.deepEqual(labeled.map((chunk) => chunk.index), [0, 1, 2]);
});

test('bullets and blank-line paragraphs become chunks, with whitespace collapsed', () => {
  const chunks = chunkResume(
    [
      '- Built the payments    service',
      '  that reconciled refunds every night for the ledger team and finance.',
      '',
      'Later I tuned Postgres indexes so the monthly close finished early.',
    ].join('\n'),
    { minChars: 1 }
  );
  assert.equal(chunks.length, 2);
  assert.equal(chunks[0].heading, null);
  assert.match(chunks[0].text, /^Built the payments service that reconciled/);
  assert.match(chunks[0].text, /finance\.$/);
  assert.equal(chunks[1].text, 'Later I tuned Postgres indexes so the monthly close finished early.');
});

test('short chunks merge under the same heading and a lone short chunk stays', () => {
  const mergedBack = chunkResume(
    ['EXPERIENCE', '', `- ${LONG_BULLET}`, '- Go.'].join('\n'),
    { minChars: 80 }
  );
  assert.equal(mergedBack.length, 1);
  assert.match(mergedBack[0].text, /payments service/);
  assert.match(mergedBack[0].text, /Go\.$/);

  const mergedForward = chunkResume(
    ['EXPERIENCE', '', '- Go.', `- ${LONG_BULLET}`].join('\n'),
    { minChars: 80 }
  );
  assert.equal(mergedForward.length, 1);
  assert.match(mergedForward[0].text, /^EXPERIENCE — Go\./);
  assert.match(mergedForward[0].text, /payments service/);

  const alone = chunkResume(['SKILLS', '', '- Go.'].join('\n'));
  assert.equal(alone.length, 1);
  assert.equal(alone[0].heading, 'SKILLS');
  assert.equal(alone[0].text, 'SKILLS — Go.');

  const separate = chunkResume(
    [
      'EXPERIENCE',
      '- Go.',
      'EDUCATION',
      '- Studied computer science at River College for four full years of projects and labs.',
    ].join('\n')
  );
  assert.equal(separate.length, 2);
  assert.equal(separate[0].text, 'EXPERIENCE — Go.');
  assert.equal(separate[1].heading, 'EDUCATION');

  const mergedForwardPlain = chunkResume(
    [
      'EXPERIENCE',
      '',
      '- Software Engineer, 2021–2024',
      '- Led a team that shipped the payments service and reconciled nightly refunds.',
    ].join('\n'),
    { minChars: 80 }
  );
  assert.equal(mergedForwardPlain.length, 1);
  assert.match(mergedForwardPlain[0].text, /2021–2024\. Led a team/);

  const mergedBackPlain = chunkResume(
    [
      'EXPERIENCE',
      '',
      '- Led a team that shipped the payments service and reconciled nightly refunds for finance',
      '- Go',
    ].join('\n'),
    { minChars: 80 }
  );
  assert.equal(mergedBackPlain.length, 1);
  assert.match(mergedBackPlain[0].text, /finance\. Go$/);

  const mergedColon = chunkResume(
    ['EXPERIENCE', '', '- Tools:', `- ${LONG_BULLET}`].join('\n'),
    { minChars: 80 }
  );
  assert.equal(mergedColon.length, 1);
  assert.match(mergedColon[0].text, /Tools: Built the payments/);
  assert.equal(mergedColon[0].text.includes('Tools:. '), false);
});

test('long chunks split at sentence ends and never mid-word', () => {
  const chunks = chunkResume(
    'Alpha is one sentence. Beta is two sentence. Gamma is three sentence.',
    { minChars: 1, maxChars: 28 }
  );
  assert.deepEqual(chunks.map((chunk) => chunk.text), [
    'Alpha is one sentence.',
    'Beta is two sentence.',
    'Gamma is three sentence.',
  ]);
  assert.ok(chunks.every((chunk) => chunk.text.length <= 28));

  const words = chunkResume('Hello wonderful world today', { minChars: 1, maxChars: 10 });
  assert.deepEqual(words.map((chunk) => chunk.text), ['Hello', 'wonderful', 'world', 'today']);

  const longWord = chunkResume('Hello supercalifragilistic', { minChars: 1, maxChars: 10 });
  assert.deepEqual(longWord.map((chunk) => chunk.text), ['Hello', 'supercalifragilistic']);
});
