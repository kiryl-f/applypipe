import {
  REMOTE_BOARD_IDS,
  REMOTE_BOARD_INTERVAL_MS,
  REMOTE_BOARD_LABELS,
  RemoteBoardId,
  RemoteBoardSettings,
} from '../scraper/remoteBoards.js';

export interface RemoteFetchPlan {
  fetch: RemoteBoardId[];
  notes: string[];
}

function formatSpan(ms: number): string {
  const minutes = Math.max(1, Math.round(Math.max(0, ms) / 60_000));
  if (minutes < 60) return minutes === 1 ? '1 minute' : `${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  return hours === 1 ? '1 hour' : `${hours} hours`;
}

/** Null when the board is due for another fetch. */
export function sourceIntervalNote(
  label: string,
  checkedAt: string,
  now: number,
  intervalMs: number
): string | null {
  const checked = Date.parse(checkedAt);
  if (Number.isNaN(checked)) return null;
  const elapsed = now - checked;
  if (elapsed >= intervalMs) return null;
  const remaining = intervalMs - elapsed;
  return `${label} checked ${formatSpan(elapsed)} ago; next check in ${formatSpan(remaining)}`;
}

export function planRemoteFetches(input: {
  enabled: RemoteBoardSettings;
  checkedAt: Partial<Record<RemoteBoardId, string | null>>;
  now: number;
}): RemoteFetchPlan {
  const fetch: RemoteBoardId[] = [];
  const notes: string[] = [];
  for (const id of REMOTE_BOARD_IDS) {
    if (!input.enabled[id]) continue;
    const checkedAt = input.checkedAt[id];
    if (checkedAt) {
      const note = sourceIntervalNote(REMOTE_BOARD_LABELS[id], checkedAt, input.now, REMOTE_BOARD_INTERVAL_MS[id]);
      if (note) {
        notes.push(note);
        continue;
      }
    }
    fetch.push(id);
  }
  return { fetch, notes };
}
