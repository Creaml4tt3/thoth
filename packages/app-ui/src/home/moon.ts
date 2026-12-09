/**
 * Tonight's Moon for Home's crumb line (spec 5.5): days since a known new moon over the mean synodic month. The mean
 * month drifts from the real Moon by up to about half a day, which the names below absorb. Worked out for the local
 * date at 21:00 local time, so just after midnight it is already the coming night's Moon, in every time zone.
 */

/** The mean synodic month, in days. */
const SYNODIC_DAYS = 29.530588853;
/** A new moon: 6 January 2000, 18:14 UTC. */
const KNOWN_NEW_MOON = Date.UTC(2000, 0, 6, 18, 14);
const DAY_MS = 86_400_000;

export type MoonPhase = "new" | "waxingCrescent" | "firstQuarter" | "waxingGibbous" | "full" | "waningGibbous" | "lastQuarter" | "waningCrescent";

/** How far into its month the Moon is on the night of `date`'s local day: 0 is new, 0.5 full, just under 1 new again. */
export function moonAge(date: Date): number {
  const tonight = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 21).getTime();
  return ((((tonight - KNOWN_NEW_MOON) / DAY_MS / SYNODIC_DAYS) % 1) + 1) % 1;
}

/** The phase's name for an age from `moonAge`. New, full and the quarters each get about a day and a half. */
export function moonPhase(age: number): MoonPhase {
  if (age < 0.03 || age > 0.97) return "new";
  if (age < 0.22) return "waxingCrescent";
  if (age < 0.28) return "firstQuarter";
  if (age < 0.47) return "waxingGibbous";
  if (age < 0.53) return "full";
  if (age < 0.72) return "waningGibbous";
  if (age < 0.78) return "lastQuarter";
  return "waningCrescent";
}

/**
 * The lit part as an SVG path in a 14×14 box (a disc of radius 6 at 7,7), lit on the right while waxing, as seen from
 * the northern hemisphere: a half circle on the lit side, closed by an ellipse whose width follows the age.
 */
export function moonPath(age: number): string {
  const k = Math.cos(2 * Math.PI * age);
  const waxing = age < 0.5;
  const rx = (6 * Math.abs(k)).toFixed(2);
  return `M7 1A6 6 0 0 ${waxing ? 1 : 0} 7 13A${rx} 6 0 0 ${k > 0 === waxing ? 0 : 1} 7 1Z`;
}
