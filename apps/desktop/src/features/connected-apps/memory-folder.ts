/**
 * Each Private Space's memory folder as this window's ConnectedAppsHost last read it from the host's settings (at open,
 * and again on each settings event), so a view that leaves it out (Tasks) opens without asking the host itself.
 */
import { useSyncExternalStore } from "react";

const known = new Map<string, string | null>();
const listeners = new Set<() => void>();

/** `folder`: the recorded folder, or null when none is recorded (or the settings could not be read). */
export function setMemoryFolderOf(root: string, folder: string | null): void {
  if (known.has(root) && known.get(root) === folder) return;
  known.set(root, folder);
  for (const listener of [...listeners]) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** The memory folder of `root`; undefined until the window has read its settings once. */
export function useMemoryFolderOf(root: string): string | null | undefined {
  return useSyncExternalStore(subscribe, () => known.get(root));
}
