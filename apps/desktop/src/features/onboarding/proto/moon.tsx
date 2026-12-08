/**
 * Mock-up (`pnpm proto` only): tonight's moon, as on the 0.15.0 Home, and the small moon that fills as something
 * advances (the tour's progress), in place of a spinner or dots.
 */

const SYNODIC_DAYS = 29.530588853;
/** A new moon: 2000-01-06 18:14 UTC. */
const NEW_MOON_MS = Date.UTC(2000, 0, 6, 18, 14);

/** Where the moon is in its month at `date`: 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter. */
export function moonPhase(date: Date = new Date()): number {
  const days = (date.getTime() - NEW_MOON_MS) / 86_400_000;
  const phase = (days / SYNODIC_DAYS) % 1;
  return phase < 0 ? phase + 1 : phase;
}

/** The lit part of a moon of radius `r` centred on (r, r), at `phase`; empty near new moon. */
export function litPath(phase: number, r: number): string {
  const k = Math.cos(2 * Math.PI * phase);
  if (k > 0.995) return "";
  const waxing = phase < 0.5;
  const rx = Math.abs(k) * r;
  // The outer edge runs down the lit side, the terminator (half an ellipse) comes back up.
  const outer = waxing ? 1 : 0;
  const back = waxing ? (k > 0 ? 0 : 1) : k < 0 ? 0 : 1;
  return `M${r} 0A${r} ${r} 0 0 ${outer} ${r} ${2 * r}A${rx.toFixed(3)} ${r} 0 0 ${back} ${r} 0Z`;
}

/** A moon disc at `phase`: the dark part faint, the lit part in `currentColor`. Decoration only. */
export function MoonDisc({ phase, size, className }: { phase: number; size: number; className?: string }) {
  const r = size / 2;
  return (
    <svg className={className} width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle className="pfr-moon-dark" cx={r} cy={r} r={r} />
      <path className="pfr-moon-lit" d={litPath(phase, r)} />
    </svg>
  );
}
