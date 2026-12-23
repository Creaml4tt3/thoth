/**
 * Pages whose file is being renamed or moved right now. An editor open on one saves to the old path, so an edit made
 * after its last save would be lost: its editors take no changes until the page is open at the new path.
 */
const moving = new Set<{ path: string }>();
let last: Promise<unknown> = Promise.resolve();

/**
 * Runs `job`, which writes the open edits, moves the page or folder at `path` and has the tabs follow it.
 * One at a time, each to its end: a folder renamed before a page's tab has followed that page would leave the tab
 * behind. The tree's own queue is taken inside this one, never the other way round. `lock` is for `writeThenMove`:
 * until the file moves, the page takes changes.
 */
export async function whileMoving<T>(path: string, job: (lock: () => void) => Promise<T>): Promise<T> {
  const entry = { path };
  try {
    const run = last.then(() => job(() => void moving.add(entry)));
    last = run.catch(() => undefined);
    return await run;
  } finally {
    moving.delete(entry);
  }
}

/** How often an editor asked if it may change: something may have been typed. */
let asked = 0;

/** Something came in after the last write, right before the file would have moved. */
class CameIn extends Error {}

/** How long a move waits for the writes before it, in ms: a disk may never answer, and the next moves wait behind this one. */
const WRITE_LIMIT = 20_000;

/** `written`, or false when it takes longer than that. */
export function inTime(written: Promise<boolean>): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([written, new Promise<false>((r) => (timer = setTimeout(() => r(false), WRITE_LIMIT)))]).finally(() => clearTimeout(timer));
}

/**
 * Writes the open edits, then runs `move`, which calls `before` when all that is left to do is move the file. That
 * locks, or, when something came in since the write, ends the move to write that too and start again. So nothing is left
 * to write under the lock, and nothing is refused before the move itself. Throws `unsaved()` when something could not be
 * written, or not in time: then nothing has moved.
 * What is typed in any page counts: the move may write a link in it.
 * shortcut: typing that goes on through three tries is refused from the fourth's start, and typing during a move that
 * then fails is refused too; keep what was refused and type it again if people notice.
 */
export async function writeThenMove<T>(flushAll: () => Promise<boolean>, lock: () => void, unsaved: () => Error, move: (before: () => void) => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++) {
    if (tries > 3) lock();
    const written = asked;
    if (!(await inTime(flushAll()))) throw unsaved();
    if (written !== asked && tries <= 3) continue;
    try {
      return await move(() => {
        if (written !== asked && tries <= 3) throw new CameIn();
        lock();
      });
    } catch (error) {
      if (!(error instanceof CameIn)) throw error;
    }
  }
}

export const isMoving = (path: string): boolean => [...moving].some((m) => path === m.path || path.startsWith(`${m.path}/`));

/** For an editor, at every change: may it not change now? */
export const refusesChange = (path: string): boolean => {
  asked++;
  return isMoving(path);
};
