/**
 * The sky line (spec 5.1, ADR-0063): a 2px line under the macOS window buttons (at the sidebar's top elsewhere),
 * coloured like the sky across today from midnight to midnight, with a sun dot by day and a Moon dot by night at "now".
 * Decoration only: hidden from assistive technology, never focused, hidden with the sidebar (shell.css).
 */
import { useEffect, useState, type CSSProperties } from "react";

/** The sky's colours through the day, at their fraction of the day (0 is midnight, 0.5 noon). Values in tokens.css. */
export const SKY_STOPS = [
  { at: 0, name: "night" },
  { at: 0.2, name: "night" },
  { at: 0.25, name: "dawn" },
  { at: 0.29, name: "sunrise" },
  { at: 0.36, name: "gold" },
  { at: 0.5, name: "noon" },
  { at: 0.66, name: "gold" },
  { at: 0.73, name: "sunset" },
  { at: 0.78, name: "dusk" },
  { at: 0.83, name: "twilight" },
  { at: 1, name: "night" },
] as const;

export type SkyStop = (typeof SKY_STOPS)[number]["name"];

/** Between these fractions of the day (about 06:15 and 18:15) the dot is the sun; otherwise the Moon. */
const DAY = [0.26, 0.76] as const;

export interface Sky {
  /** Where now sits in today, 0 to 1. */
  now: number;
  /** The stop nearest to now: the sky's colour at this time. */
  stop: SkyStop;
  /** The colour of that stop, as a token. */
  colour: string;
  dot: "sun" | "moon";
}

/** The sky at the local time of `date`: a pure function of the clock. */
export function skyAt(date: Date): Sky {
  const now = (date.getHours() * 60 + date.getMinutes()) / 1440;
  let nearest: (typeof SKY_STOPS)[number] = SKY_STOPS[0];
  for (const stop of SKY_STOPS) if (Math.abs(stop.at - now) < Math.abs(nearest.at - now)) nearest = stop;
  return { now, stop: nearest.name, colour: `var(--thoth-sky-${nearest.name})`, dot: now > DAY[0] && now < DAY[1] ? "sun" : "moon" };
}

const GRADIENT = `linear-gradient(90deg, ${SKY_STOPS.map((s) => `var(--thoth-sky-${s.name}) ${s.at * 100}%`).join(", ")})`;

export function SkyLine() {
  const [date, setDate] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setDate(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const sky = skyAt(date);
  return (
    <div className="sky-line" aria-hidden="true" data-dot={sky.dot} style={{ backgroundImage: GRADIENT, "--sky-now": `${(sky.now * 100).toFixed(2)}%` } as CSSProperties}>
      <i />
    </div>
  );
}
