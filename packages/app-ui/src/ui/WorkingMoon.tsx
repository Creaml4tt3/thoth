import { useEffect, useRef } from "react";
import { moonPath } from "../home/moon.ts";

/** Moon ages (home/moon.ts): new, half (first quarter) and full. */
const NEW = 0;
const HALF = 0.25;
const FULL = 0.5;

/**
 * Working (motion rule 8, tokens.css): a small moon that fills once, from new to full, over --thoth-dur-working, then
 * stays full until the work is done. Nothing spins or loops. Where that token is 0 (reduced motion) it is a still half
 * moon. Decorative: the words beside it say what is going on.
 */
export function WorkingMoon() {
  const lit = useRef<SVGPathElement>(null);
  useEffect(() => {
    const path = lit.current;
    if (!path) return;
    const ms = Number.parseFloat(getComputedStyle(path).getPropertyValue("--thoth-dur-working")) || 0;
    if (ms <= 0 || typeof requestAnimationFrame !== "function") return void path.setAttribute("d", moonPath(HALF));
    const start = performance.now();
    let frame = requestAnimationFrame(function fill(now) {
      const done = Math.min(1, Math.max(0, (now - start) / ms));
      path.setAttribute("d", moonPath(FULL * done));
      if (done < 1) frame = requestAnimationFrame(fill);
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <svg className="working-moon" viewBox="0 0 14 14" aria-hidden="true">
      <circle cx="7" cy="7" r="6" />
      <path ref={lit} d={moonPath(NEW)} />
    </svg>
  );
}
