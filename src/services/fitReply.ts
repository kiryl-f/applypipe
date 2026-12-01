export const FIT_TEXT_LIMIT = 12_000;
export const FIT_SUMMARY_LIMIT = 160;

export type FitLevel = 1 | 2 | 3 | 4 | 5;

export interface FitAssessment {
  level: FitLevel;
  summary: string;
  strengths: string[];
  gaps: string[];
}

export interface FitJobInput {
  title: string;
  company: string | null;
  location: string | null;
  description: string;
}

export function isFitLevel(value: unknown): value is FitLevel {
  return value === 1 || value === 2 || value === 3 || value === 4 || value === 5;
}

export function trimFitText(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= FIT_TEXT_LIMIT) return trimmed;
  return trimmed.slice(0, FIT_TEXT_LIMIT);
}

export function parseFitReply(raw: string): FitAssessment {
  let parsed: unknown;
  try {
    parsed = JSON.parse(extractJson(raw));
  } catch {
    throw new Error('Fit check returned invalid JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Fit check returned invalid JSON');
  }

  const record = parsed as Record<string, unknown>;
  const level = readLevel(record.level);
  if (typeof record.summary !== 'string' || !record.summary.trim()) {
    throw new Error('Fit check returned no summary');
  }
  if (!Array.isArray(record.strengths) || !Array.isArray(record.gaps)) {
    throw new Error('Fit check is missing strengths or gaps');
  }

  return {
    level,
    summary: record.summary.trim().slice(0, FIT_SUMMARY_LIMIT),
    strengths: cleanPoints(record.strengths, 'strengths'),
    gaps: cleanPoints(record.gaps, 'gaps'),
  };
}

function readLevel(value: unknown): FitLevel {
  if (typeof value === 'string') {
    const text = value.trim();
    if (/^[1-5]$/.test(text)) return Number(text) as FitLevel;
  }
  if (isFitLevel(value)) return value;
  throw new Error('Fit check returned an unknown level');
}

function cleanPoints(items: unknown[], label: string): string[] {
  const points: string[] = [];
  for (const item of items) {
    if (typeof item !== 'string') {
      throw new Error(`Fit check ${label} must be text`);
    }
    const trimmed = item.trim();
    if (!trimmed) continue;
    points.push(trimmed.slice(0, 240));
    if (points.length === 3) break;
  }
  return points;
}

function extractJson(raw: string): string {
  const text = raw.trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1].trim() : text;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start >= 0 && end > start) return body.slice(start, end + 1);
  return body;
}
