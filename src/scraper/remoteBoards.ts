import { HIMALAYAS_MIN_INTERVAL_MS } from './sources/himalayasScraper.js';
import { REMOTEOK_MIN_INTERVAL_MS } from './sources/remoteokScraper.js';
import { REMOTIVE_MIN_INTERVAL_MS } from './sources/remotiveScraper.js';

export const REMOTE_BOARD_IDS = ['remotive', 'remoteok', 'himalayas'] as const;
export type RemoteBoardId = (typeof REMOTE_BOARD_IDS)[number];

export interface RemoteBoardSettings {
  remotive: boolean;
  remoteok: boolean;
  himalayas: boolean;
}

export const DEFAULT_REMOTE_BOARDS: RemoteBoardSettings = {
  remotive: true,
  remoteok: true,
  himalayas: true,
};

export const REMOTE_BOARD_LABELS: Record<RemoteBoardId, string> = {
  remotive: 'Remotive',
  remoteok: 'RemoteOK',
  himalayas: 'Himalayas',
};

export const REMOTE_BOARD_INTERVAL_MS: Record<RemoteBoardId, number> = {
  remotive: REMOTIVE_MIN_INTERVAL_MS,
  remoteok: REMOTEOK_MIN_INTERVAL_MS,
  himalayas: HIMALAYAS_MIN_INTERVAL_MS,
};

export function isRemoteBoardId(value: string): value is RemoteBoardId {
  return (REMOTE_BOARD_IDS as readonly string[]).includes(value);
}
