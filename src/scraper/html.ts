const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  bull: '•',
  middot: '·',
  copy: '©',
  reg: '®',
  trade: '™',
};

const PLACEHOLDER_LOCATIONS = new Set(['na', 'n/a', 'tbd']);

function codePoint(code: number, raw: string): string {
  if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) return raw;
  if (code === 0xa0 || code === 0x2002 || code === 0x2003 || code === 0x2009) return ' ';
  try {
    return String.fromCodePoint(code);
  } catch {
    return raw;
  }
}

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]+);/gi, (full, body: string) => {
    if (body[0] === '#') {
      const hex = body[1] === 'x' || body[1] === 'X';
      const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
      return codePoint(code, full);
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? full;
  });
}

/** Greenhouse stores tags as entities (`&lt;h2&gt;`), so decode before stripping. */
export function stripHtml(html: string): string {
  const decoded = decodeEntities(html)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');

  const withBreaks = decoded
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/(?:p|div|h[1-6]|li|ul|ol)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '');

  // Greenhouse double-encodes some text entities (`&amp;nbsp;`), which survive the first pass.
  const lines = decodeEntities(withBreaks)
    .replace(/\u00a0/g, ' ')
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t\f\v]+/g, ' ').trim());

  const kept: string[] = [];
  let blankRun = 0;
  for (const line of lines) {
    if (!line) {
      blankRun += 1;
      if (blankRun === 1 && kept.length > 0) kept.push('');
      continue;
    }
    blankRun = 0;
    const bullet = line === '-' || line.startsWith('- ');
    if (bullet && kept[kept.length - 1] === '') kept.pop();
    if (kept[kept.length - 1] === '-' && line !== '-') {
      kept[kept.length - 1] = `- ${line.replace(/^-\s+/, '')}`;
      continue;
    }
    kept.push(line);
  }

  return kept.join('\n').trim();
}

export function cleanLocation(value: string | null | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || PLACEHOLDER_LOCATIONS.has(trimmed.toLowerCase())) return undefined;
  return trimmed;
}
