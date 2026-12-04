import assert from 'node:assert/strict';
import test from 'node:test';
import { descriptionBlocks } from './descriptionBlocks';

test('a short first line followed by more lines is a heading', () => {
  const blocks = descriptionBlocks('The role\nYou will own features end to end.');
  assert.deepEqual(blocks, [
    { type: 'heading', text: 'The role' },
    { type: 'paragraph', text: 'You will own features end to end.' },
  ]);
});

test('bullets become a list and a heading can sit above them', () => {
  const blocks = descriptionBlocks('What you will do\n- Build features\n- Review code');
  assert.deepEqual(blocks, [
    { type: 'heading', text: 'What you will do' },
    { type: 'list', items: ['Build features', 'Review code'] },
  ]);
});

test('mixed blocks keep headings, paragraphs, and lists apart', () => {
  const blocks = descriptionBlocks(
    'About Acme\nAcme builds software.\n\nThe role\nOwn the web app.\n\nWhat you will do\n- Ship features\n- Mentor engineers'
  );
  assert.deepEqual(blocks, [
    { type: 'heading', text: 'About Acme' },
    { type: 'paragraph', text: 'Acme builds software.' },
    { type: 'heading', text: 'The role' },
    { type: 'paragraph', text: 'Own the web app.' },
    { type: 'heading', text: 'What you will do' },
    { type: 'list', items: ['Ship features', 'Mentor engineers'] },
  ]);
});

test('a block that is only bullets stays a list', () => {
  const blocks = descriptionBlocks('- First\n* Second\n• Third');
  assert.deepEqual(blocks, [{ type: 'list', items: ['First', 'Second', 'Third'] }]);
});

test('text with no structure stays a paragraph and keeps line breaks', () => {
  const blocks = descriptionBlocks('We are hiring.\nThe team is six people.\nWork is remote.');
  assert.deepEqual(blocks, [
    { type: 'paragraph', text: 'We are hiring.\nThe team is six people.\nWork is remote.' },
  ]);
});

test('a very long single line stays one paragraph', () => {
  const line = 'A'.repeat(240);
  assert.deepEqual(descriptionBlocks(line), [{ type: 'paragraph', text: line }]);
});

test('a short line is not a heading when it is the only line or it ends with punctuation', () => {
  assert.deepEqual(descriptionBlocks('Benefits'), [{ type: 'paragraph', text: 'Benefits' }]);
  assert.deepEqual(descriptionBlocks('Note:\nBring a laptop.'), [
    { type: 'paragraph', text: 'Note:\nBring a laptop.' },
  ]);
});
