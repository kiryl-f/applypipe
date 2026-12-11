export const BOARD_SOURCES = ['greenhouse', 'lever', 'ashby'] as const;
export type BoardSource = (typeof BOARD_SOURCES)[number];

const TOKEN_PATTERN = /^[a-z0-9][a-z0-9._-]{0,80}$/;
const MAX_CANDIDATES = 3;

export interface ParsedBoardUrl {
  source: BoardSource;
  token: string;
}

function cleanToken(value: string): string | null {
  const token = value
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!token || !TOKEN_PATTERN.test(token)) return null;
  return token;
}

/** Lowercase, spaces removed, and spaces as hyphens. At most three, in that preference order. */
export function boardTokenCandidates(name: string): string[] {
  const lower = name.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!lower) return [];
  const candidates = [cleanToken(lower.replace(/ /g, '')), cleanToken(lower.replace(/ /g, '-'))];
  const unique: string[] = [];
  for (const candidate of candidates) {
    if (!candidate || unique.includes(candidate)) continue;
    unique.push(candidate);
    if (unique.length >= MAX_CANDIDATES) break;
  }
  return unique;
}

export function parseBoardUrl(input: string): ParsedBoardUrl | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  let source: BoardSource | null = null;
  if (host === 'boards.greenhouse.io' || host === 'job-boards.greenhouse.io') source = 'greenhouse';
  else if (host === 'jobs.lever.co') source = 'lever';
  else if (host === 'jobs.ashbyhq.com') source = 'ashby';
  else return null;

  const segment = url.pathname.split('/').filter(Boolean)[0];
  if (!segment) return null;
  let decoded = segment;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    decoded = segment;
  }
  const token = cleanToken(decoded);
  if (!token) return null;
  return { source, token };
}

export function looksLikeUrl(input: string): boolean {
  const trimmed = input.trim();
  return (
    /:\/\//.test(trimmed) ||
    /greenhouse\.io|lever\.co|ashbyhq\.com/i.test(trimmed) ||
    /^[\w.-]+\.[a-z]{2,}(?:\/|$)/i.test(trimmed)
  );
}

export function boardProbeUrl(source: BoardSource, token: string): string {
  const slug = encodeURIComponent(token);
  if (source === 'greenhouse') return `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`;
  if (source === 'lever') return `https://api.lever.co/v0/postings/${slug}?mode=json`;
  return `https://api.ashbyhq.com/posting-api/job-board/${slug}`;
}

export interface ProbeTarget {
  source: BoardSource;
  token: string;
  url: string;
}

/** Name → up to 3 tokens × 3 boards. A careers URL → that one board. */
export function probeTargets(query: string): ProbeTarget[] | null {
  const parsed = parseBoardUrl(query);
  if (parsed) {
    return [{ source: parsed.source, token: parsed.token, url: boardProbeUrl(parsed.source, parsed.token) }];
  }
  if (looksLikeUrl(query)) return null;
  const tokens = boardTokenCandidates(query).slice(0, MAX_CANDIDATES);
  const targets: ProbeTarget[] = [];
  for (const token of tokens) {
    for (const source of BOARD_SOURCES) {
      targets.push({ source, token, url: boardProbeUrl(source, token) });
    }
  }
  return targets;
}
