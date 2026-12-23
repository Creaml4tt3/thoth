/**
 * Pages whose file is being renamed or moved right now. An editor open on one saves to the old path, so an edit made
 * after its last save would be lost: its editors take no changes until the page is open at the new path.
 */
const moving = new Set<{ path: string }>();
let last: Promise<unknown> = Promise.resolve();

/**
 * Runs `job`, which writes the open edits, moves the page or folder at `path` and has the tabs follow it. One at a
 * time, each to its end: a folder renamed before a page's tab has followed that page would leave the tab behind. The
 * tree's own queue is taken inside this one, never the other way round.
 */
export async function whileMoving<T>(path: string, job: () => Promise<T>): Promise<T> {
  const entry = { path };
  moving.add(entry);
  try {
    const run = last.then(job);
    last = run.catch(() => undefined);
    return await run;
  } finally {
    moving.delete(entry);
  }
}

export const isMoving = (path: string): boolean => [...moving].some((m) => path === m.path || path.startsWith(`${m.path}/`));
