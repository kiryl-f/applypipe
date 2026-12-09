export function chunkBody(heading: string | null, text: string): string {
  const label = heading?.trim();
  if (!label) return text;
  const prefix = `${label} — `;
  return text.startsWith(prefix) ? text.slice(prefix.length) : text;
}

export function cvScoreTitle(model: string): string {
  return `Cosine similarity to your CV (${model}). Compare within this list; the number alone isn't a percentage.`;
}
