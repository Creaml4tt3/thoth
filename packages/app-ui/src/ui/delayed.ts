import { useEffect, useRef, useState } from "react";

/** A quick load shows no skeleton; one that was shown stays a moment, so it never flickers (spec 3.5, motion rule 8). */
export const SHOW_AFTER_MS = 200;
export const KEEP_MS = 400;

/** Whether to show the loading skeleton: only after `after` ms of `loading`, and then for at least `atLeast` ms. */
export function useDelayed(loading: boolean, after = SHOW_AFTER_MS, atLeast = KEEP_MS): boolean {
  const [shown, setShown] = useState(false);
  const since = useRef(0);
  useEffect(() => {
    if (loading === shown) return;
    const timer = loading
      ? setTimeout(() => {
          since.current = Date.now();
          setShown(true);
        }, after)
      : setTimeout(() => setShown(false), Math.max(0, since.current + atLeast - Date.now()));
    return () => clearTimeout(timer);
  }, [loading, shown, after, atLeast]);
  return shown;
}
