// The daily backup's schedule (ADR-0059, spec §2.3): 2 minutes after the window opens, then every hour; the stale notice
// at most once a day.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STALE_DAYS, staleDays, startBackupTimer } from "../src/features/backup/service.ts";
import { FakeBackups } from "./support/backups.ts";

const DAY = 24 * 3600 * 1000;

function memory(): Pick<Storage, "getItem" | "setItem"> {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("the backup timer", () => {
  it("asks the host to run (auto) 2 minutes after start and every hour, and stops when told", async () => {
    const backups = new FakeBackups();
    const stop = startBackupTimer(backups, { delayMs: 120_000, intervalMs: 3_600_000, now: () => Date.now(), onStale: () => undefined, storageKey: "k" });
    await vi.advanceTimersByTimeAsync(119_000);
    expect(backups.runs).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(backups.runs).toEqual([true]);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(backups.runs).toEqual([true, true]);
    stop();
    await vi.advanceTimersByTimeAsync(10 * 3_600_000);
    expect(backups.runs).toHaveLength(2);
  });

  it("gives the stale notice when the last good backup is more than 3 days old, at most once a day", async () => {
    // Morning, so the hour the test waits never crosses midnight into a new day.
    vi.setSystemTime(new Date(2026, 11, 1, 9, 0));
    const backups = new FakeBackups();
    backups.state = { ...backups.state, folder: "/b", lastGood: { at: Date.now() - (STALE_DAYS * DAY + 1), file: "x.zip", files: 1, bytes: 1 } };
    // The host does not back up (pretend it failed): the old good one stays.
    backups.failWith = "missing";
    const stale: number[] = [];
    const storage = memory();
    const stop = startBackupTimer(backups, { delayMs: 10, intervalMs: 3_600_000, now: () => Date.now(), onStale: (d) => stale.push(d), storage, storageKey: "k" });
    await vi.advanceTimersByTimeAsync(10);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(stale).toEqual([3]);
    stop();
  });

  it("is quiet when backups are off, fresh, or never succeeded", () => {
    const now = Date.now();
    const off = { folder: null, last: null, lastGood: null, running: null, kept: 0 };
    expect(staleDays(off, now)).toBeNull();
    expect(staleDays({ ...off, folder: "/b", lastGood: { at: now - STALE_DAYS * DAY, file: "", files: 0, bytes: 0 } }, now)).toBeNull();
    expect(staleDays({ ...off, folder: "/b", last: { at: now - 10 * DAY, ok: false, reason: "missing" } }, now)).toBeNull();
    expect(staleDays({ ...off, folder: "/b", lastGood: { at: now - 5 * DAY, file: "", files: 0, bytes: 0 } }, now)).toBe(5);
  });
});
