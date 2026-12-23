/**
 * The page or folder whose file the tree's rename is moving right now. An editor open on it saves to the old name, so
 * what is typed there after its last save would be lost: the page takes no typing until it is open under the new name.
 */
import { useSyncExternalStore } from "react";

let locked: string | null = null;
const listeners = new Set<() => void>();

export function lockPages(path: string | null): void {
  locked = path;
  for (const listener of [...listeners]) listener();
}

export const isLocked = (path: string): boolean => locked !== null && (path === locked || path.startsWith(`${locked}/`));

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useLocked = (path: string): boolean => useSyncExternalStore(subscribe, () => isLocked(path));
