/**
 * Pages whose file is being renamed or moved right now. An editor open on one saves to the old path, so an edit made
 * after its last save would be lost: its editors take no changes until the page is open at the new path.
 */
const moving = new Set<{ path: string }>();
let last: Promise<unknown> = Promise.resolve();

/**
 * Runs `job`, which calls `lock`, writes the open edits, moves the page or folder at `path` and has the tabs follow it.
 * One at a time, each to its end: a folder renamed before a page's tab has followed that page would leave the tab
 * behind. The tree's own queue is taken inside this one, never the other way round. `lock` comes after the wait in
 * both: until then the page takes changes, and the job writes them.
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

export const isMoving = (path: string): boolean => [...moving].some((m) => path === m.path || path.startsWith(`${m.path}/`));
