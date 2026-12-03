/**
 * "Hide starter templates" (spec 2026-12-03 §3 rule 5, owner's decision 9): a preference of this computer for one
 * Private Space, kept in the webview's localStorage like the sidebar's layout; the key names the Space's folder.
 */
export const STARTERS_HIDDEN_PREFIX = "thoth.desktop.startersHidden.";

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // storage can be disabled; the starters then show
  }
}

export const startersHidden = (root: string): boolean => storage()?.getItem(STARTERS_HIDDEN_PREFIX + root) === "1";

export function setStartersHidden(root: string, hidden: boolean): void {
  try {
    if (hidden) storage()?.setItem(STARTERS_HIDDEN_PREFIX + root, "1");
    else storage()?.removeItem(STARTERS_HIDDEN_PREFIX + root);
  } catch {
    // full or disabled storage: the choice lasts until the window closes
  }
}
