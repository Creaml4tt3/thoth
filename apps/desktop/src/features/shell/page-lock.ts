/**
 * Pages whose file is being renamed or moved right now. An editor open on one saves to the old path, so an edit made
 * after its last save would be lost: its editors take no changes until the page is open at the new path.
 */
const moving = new Set<{ path: string }>();

/** Runs `job`, which writes the open edits, moves the page or folder at `path` and has the tabs follow it. */
export async function whileMoving<T>(path: string, job: () => Promise<T>): Promise<T> {
  const entry = { path };
  moving.add(entry);
  try {
    return await job();
  } finally {
    moving.delete(entry);
  }
}

export const isMoving = (path: string): boolean => [...moving].some((m) => path === m.path || path.startsWith(`${m.path}/`));
