export interface ResumeChunk {
  index: number;
  heading: string | null;
  text: string;
}

const HEADING_LIMIT = 60;

interface Piece {
  heading: string | null;
  body: string;
}

function collapse(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function isHeading(line: string): boolean {
  if (line.length === 0 || line.length > HEADING_LIMIT) return false;
  if (/^#{1,6}\s+\S/.test(line)) return true;
  if (line.endsWith(':')) return true;
  const letters = line.replace(/[^A-Za-z]/g, '');
  return letters.length > 0 && letters === letters.toUpperCase();
}

function cleanHeading(line: string): string {
  return line.replace(/^#{1,6}\s+/, '').replace(/:$/, '').trim();
}

function isBullet(line: string): boolean {
  return /^(?:[-*•]|\d+\.)\s+\S/.test(line);
}

function bulletBody(line: string): string {
  return line.replace(/^(?:[-*•]|\d+\.)\s+/, '');
}

function textOf(piece: Piece): string {
  const body = collapse(piece.body);
  if (!piece.heading) return body;
  return `${piece.heading} — ${body}`;
}

function parsePieces(text: string): Piece[] {
  const pieces: Piece[] = [];
  let heading: string | null = null;
  let body: string[] = [];

  function flush(): void {
    if (body.length === 0) return;
    const joined = collapse(body.join(' '));
    body = [];
    if (!joined) return;
    pieces.push({ heading, body: joined });
  }

  for (const raw of text.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    if (!isBullet(line) && isHeading(line)) {
      flush();
      heading = cleanHeading(line);
      continue;
    }
    if (isBullet(line)) {
      flush();
      body.push(bulletBody(line));
      continue;
    }
    body.push(line);
  }
  flush();
  return pieces;
}

function joinBodies(left: string, right: string): string {
  const a = collapse(left);
  const b = collapse(right);
  if (!a) return b;
  if (!b) return a;
  if (/[.!?:]$/.test(a)) return `${a} ${b}`;
  return `${a}. ${b}`;
}

function joinPieces(left: Piece, right: Piece): Piece {
  return { heading: left.heading, body: joinBodies(left.body, right.body) };
}

function mergeGroup(group: Piece[], minChars: number): Piece[] {
  if (group.length <= 1) return group;
  const merged: Piece[] = [];
  let pending: Piece | null = null;
  for (const piece of group) {
    const combined: Piece = pending ? joinPieces(pending, piece) : piece;
    pending = null;
    if (textOf(combined).length < minChars && merged.length > 0) {
      merged[merged.length - 1] = joinPieces(merged[merged.length - 1], combined);
    } else if (textOf(combined).length < minChars) {
      pending = combined;
    } else {
      merged.push(combined);
    }
  }
  if (pending) {
    if (merged.length === 0) merged.push(pending);
    else merged[merged.length - 1] = joinPieces(merged[merged.length - 1], pending);
  }
  return merged;
}

function mergeShort(pieces: Piece[], minChars: number): Piece[] {
  const groups: Piece[][] = [];
  for (const piece of pieces) {
    const current = groups[groups.length - 1];
    if (!current || current[0].heading !== piece.heading) groups.push([piece]);
    else current.push(piece);
  }
  return groups.flatMap((group) => mergeGroup(group, minChars));
}

function splitWords(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const parts: string[] = [];
  let current = '';
  for (const word of words) {
    if (word.length > maxChars) {
      if (current) parts.push(current);
      parts.push(word);
      current = '';
      continue;
    }
    const next = current ? `${current} ${word}` : word;
    if (next.length <= maxChars) current = next;
    else {
      if (current) parts.push(current);
      current = word;
    }
  }
  if (current) parts.push(current);
  return parts;
}

function splitBody(body: string, maxChars: number): string[] {
  const sentences = body.split(/(?<=[.!?])\s+/).filter(Boolean);
  const parts: string[] = [];
  let current = '';
  for (const sentence of sentences) {
    if (sentence.length > maxChars) {
      if (current) parts.push(current);
      current = '';
      parts.push(...splitWords(sentence, maxChars));
      continue;
    }
    const next = current ? `${current} ${sentence}` : sentence;
    if (next.length <= maxChars) current = next;
    else {
      if (current) parts.push(current);
      current = sentence;
    }
  }
  if (current) parts.push(current);
  return parts;
}

function splitLong(pieces: Piece[], maxChars: number): Piece[] {
  const split: Piece[] = [];
  for (const piece of pieces) {
    const prefixLength = piece.heading ? `${piece.heading} — `.length : 0;
    const body = collapse(piece.body);
    if (prefixLength + body.length <= maxChars) {
      split.push({ heading: piece.heading, body });
      continue;
    }
    const budget = maxChars - prefixLength;
    if (budget <= 0) {
      split.push({ heading: piece.heading, body });
      continue;
    }
    for (const part of splitBody(body, budget)) {
      split.push({ heading: piece.heading, body: part });
    }
  }
  return split;
}

export function chunkResume(text: string, opts?: { maxChars?: number; minChars?: number }): ResumeChunk[] {
  const maxChars = opts?.maxChars ?? 800;
  const minChars = opts?.minChars ?? 80;
  const pieces = splitLong(mergeShort(parsePieces(text), minChars), maxChars);
  return pieces
    .filter((piece) => collapse(piece.body).length > 0)
    .map((piece, index) => ({
      index,
      heading: piece.heading,
      text: textOf(piece),
    }));
}
