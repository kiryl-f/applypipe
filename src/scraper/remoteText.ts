const REMOTE = /\b(?:remote(?:ly)?|remot[oa]|remotamente|t[ée]l[ée]travail|teletrabajo|zdaln\p{L}*|home[- ]office|work(?:ing)? from home|wfh)\b/iu;
const CLEARLY_REMOTE =
  /\b(?:fully|full|100\s?%|completely|entirely)[- ]?remot\p{L}*|\bremote[- ](?:first|only)\b|\b(?:hybrid|on-?site)\s*(?:\/|or)\s*remote\b|\bremote\s*(?:\/|or)\s*hybrid\b/iu;
const NOT_REMOTE =
  /\b(?:no|not|non)[- ](?:a[- ])?(?:fully[- ])?remote\b|\bremote (?:work )?(?:is )?not (?:possible|available|offered)\b|\bon[- ]?site only\b/iu;
const HYBRID =
  /\bhybrid\w*|\bremote (?:days?|(?:mon|tues|wednes|thurs|fri)days?)\b|\b(?:\d|one|two|three|four)\s+days?\s+(?:a week\s+)?(?:remote(?:ly)?|from home)\b|\b(?:partly|partially|occasional(?:ly)?|some) remote\b/iu;

/** True or false when the text settles it, null when it says nothing either way. */
export function remoteVerdict(text: string): boolean | null {
  if (NOT_REMOTE.test(text)) return false;
  if (CLEARLY_REMOTE.test(text)) return true;
  if (HYBRID.test(text)) return false;
  return REMOTE.test(text) ? true : null;
}

/**
 * LinkedIn shows logged-out visitors no workplace type, so remote has to come from the wording.
 * The title decides first; hybrid or part-time remote counts as not remote.
 */
export function mentionsRemote(title: string, description = ''): boolean {
  return remoteVerdict(title) ?? remoteVerdict(description) ?? false;
}
