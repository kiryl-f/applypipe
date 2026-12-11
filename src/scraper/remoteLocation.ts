export const WORLDWIDE_RESTRICTIONS = new Set(['worldwide', 'anywhere', 'global', 'world', 'remote']);

const WORLDWIDE = WORLDWIDE_RESTRICTIONS;

/** A profile location meaning "remote", which job search APIs don't accept as a place. */
export function isRemotePlace(place: string | null | undefined): boolean {
  return /^\s*remote\s*$/i.test(place ?? '');
}

export const REMOTE_FROM_ANYWHERE = 'Anywhere';

/** No limit when "Remote from" is empty or set to Anywhere. "Worldwide" is a place: roles open worldwide. */
export function remoteFromAnywhere(places: readonly string[] | null | undefined): boolean {
  const names = (places ?? []).map((place) => place.trim().toLowerCase()).filter(Boolean);
  return names.length === 0 || names.includes(REMOTE_FROM_ANYWHERE.toLowerCase());
}

/** Remote roles stay matchable on "remote", with a region restriction when the board has one. */
export function remoteLocation(restriction: string | null | undefined): string {
  const text = (restriction ?? '').replace(/\s+/g, ' ').trim();
  if (!text || WORLDWIDE.has(text.toLowerCase())) return 'Remote';
  return `Remote · ${text}`;
}

/** Long country lists stay readable. The "Remote" prefix is what the location matcher uses. */
export function remoteLocationList(places: readonly string[] | null | undefined, cap = 4): string {
  const names = (places ?? []).map((place) => place.trim()).filter(Boolean);
  if (names.length === 0) return 'Remote';
  if (names.length <= cap) return remoteLocation(names.join(', '));
  const extra = names.length - cap;
  return `Remote · ${names.slice(0, cap).join(', ')} + ${extra} more`;
}

/** Structured region list for remote-board roles; omitted when the role is worldwide. */
export function remoteRegionsFromText(restriction: string | null | undefined): string[] | undefined {
  const text = (restriction ?? '').replace(/\s+/g, ' ').trim();
  if (!text || WORLDWIDE.has(text.toLowerCase())) return undefined;
  const parts = text
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : [text];
}

export function remoteRegionsFromList(places: readonly string[] | null | undefined): string[] | undefined {
  const names = (places ?? []).map((place) => place.trim()).filter(Boolean);
  if (names.length === 0) return undefined;
  return names;
}
