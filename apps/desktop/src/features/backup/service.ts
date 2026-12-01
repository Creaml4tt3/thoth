/**
 * The daily backup of one window (ADR-0059, spec §2.3): it asks the host to back up `delayMs` after the Private Space
 * opens and every `intervalMs` after that. The host backs up only when backups are on and the last good one is a day
 * old, and makes one for all the windows on a Space. When backups are on and the last good one is more than 3 days
 * old, one notice goes to the list, at most once a day.
 */
import type { BackupStatus, Backups } from "@thoth/platform";

const DAY = 24 * 3600 * 1000;
/** A backup older than this is worth a notice. */
export const STALE_DAYS = 3;

export interface BackupTimerOptions {
  delayMs: number;
  intervalMs: number;
  now(): number;
  /** The last good backup is `days` old. */
  onStale(days: number): void;
  /** Where the day of the last notice is kept, per Private Space. */
  storage?: Pick<Storage, "getItem" | "setItem">;
  storageKey: string;
}

/** How many whole days old the last good backup is, when backups are on and it is stale; null otherwise. */
export function staleDays(status: BackupStatus, now: number): number | null {
  // shortcut: a folder that never had a good backup gets no notice (Settings shows the failure), until one succeeds.
  if (!status.folder || !status.lastGood) return null;
  const age = now - status.lastGood.at;
  return age > STALE_DAYS * DAY ? Math.floor(age / DAY) : null;
}

/** Starts the schedule; returns the function that stops it. */
export function startBackupTimer(backups: Backups, options: BackupTimerOptions): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    try {
      const status = await backups.run(true);
      const days = staleDays(status, options.now());
      const today = new Date(options.now()).toDateString();
      if (days !== null && options.storage?.getItem(options.storageKey) !== today) {
        try {
          options.storage?.setItem(options.storageKey, today);
        } catch {
          // Not remembered: the notice may come again today.
        }
        options.onStale(days);
      }
    } catch {
      // No backups here (no data folder) or the host is busy: try again at the next tick.
    }
    if (!stopped) timer = setTimeout(() => void tick(), options.intervalMs);
  };
  timer = setTimeout(() => void tick(), options.delayMs);
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
