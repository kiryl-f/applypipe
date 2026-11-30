import assert from 'node:assert/strict';
import test from 'node:test';
import { extractResumeText, ResumeExtractError } from './resumeExtract';

function miniPdf(text: string): Buffer {
  const stream = `BT /F1 18 Tf 36 72 Td (${text}) Tj ET`;
  const objects = [
    '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n',
    '2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n',
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 144]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n',
    `4 0 obj<</Length ${Buffer.byteLength(stream)}>>stream\n${stream}\nendstream\nendobj\n`,
    '5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\n',
  ];
  let body = '%PDF-1.4\n';
  const offsets = [0];
  for (const object of objects) {
    offsets.push(Buffer.byteLength(body));
    body += object;
  }
  const startxref = Buffer.byteLength(body);
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let index = 1; index < offsets.length; index += 1) {
    xref += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`;
  }
  return Buffer.from(`${body}${xref}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${startxref}\n%%EOF\n`);
}

test('plain text uploads become resume text', async () => {
  const text = await extractResumeText('text/plain; charset=utf-8', Buffer.from('\uFEFF  Hello CV  '));
  assert.equal(text, 'Hello CV');
});

test('an empty text file is rejected', async () => {
  await assert.rejects(
    () => extractResumeText('text/plain', Buffer.from('   ')),
    (err: unknown) => err instanceof ResumeExtractError && /Paste the CV text/.test(err.message)
  );
});

test('other file types are rejected', async () => {
  await assert.rejects(
    () => extractResumeText('application/msword', Buffer.from('nope')),
    /PDF or a plain text file/
  );
});

test('a PDF with no extractable text asks for a paste', async () => {
  await assert.rejects(
    () => extractResumeText('application/pdf', Buffer.from('%PDF'), async () => '  '),
    /no extractable text/
  );
});

test('a text PDF is extracted', async () => {
  const text = await extractResumeText('application/pdf', miniPdf('Hello from PDF'));
  assert.match(text, /Hello from PDF/);
});
