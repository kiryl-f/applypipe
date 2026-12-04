export type DescriptionBlock =
  | { type: 'heading'; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'list'; items: string[] };

const HEADING_LIMIT = 40;
const BULLET = /^[-*•]\s+(.+)$/;
const CLOSING = /[.!?:;]$/;

/** A short line with no closing punctuation, followed by more lines in the same block. */
function isHeading(line: string, followedByMore: boolean): boolean {
  if (!followedByMore) return false;
  if (line.length === 0 || line.length >= HEADING_LIMIT) return false;
  if (CLOSING.test(line) || BULLET.test(line)) return false;
  return true;
}

function pushLines(blocks: DescriptionBlock[], lines: string[]): void {
  let index = 0;
  while (index < lines.length) {
    if (BULLET.test(lines[index])) {
      const items: string[] = [];
      while (index < lines.length && BULLET.test(lines[index])) {
        const match = BULLET.exec(lines[index]);
        items.push((match?.[1] ?? '').trim());
        index += 1;
      }
      blocks.push({ type: 'list', items });
      continue;
    }
    const text: string[] = [];
    while (index < lines.length && !BULLET.test(lines[index])) {
      text.push(lines[index]);
      index += 1;
    }
    blocks.push({ type: 'paragraph', text: text.join('\n') });
  }
}

export function descriptionBlocks(text: string): DescriptionBlock[] {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const blocks: DescriptionBlock[] = [];
  for (const chunk of normalized.split(/\n\s*\n/)) {
    const lines = chunk
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    if (lines.length === 0) continue;
    if (isHeading(lines[0], lines.length > 1)) {
      blocks.push({ type: 'heading', text: lines[0] });
      pushLines(blocks, lines.slice(1));
      continue;
    }
    pushLines(blocks, lines);
  }
  return blocks;
}
