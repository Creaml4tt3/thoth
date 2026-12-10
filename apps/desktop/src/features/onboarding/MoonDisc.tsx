import { moonPath } from "@thoth/app-ui/home/moon.ts";

/**
 * A moon at `age` (home/moon.ts: 0 new, 0.5 full), drawn like Home's: the dark disc faint, the lit part in the colour
 * the sheet gives it. Tonight's moon behind the ibis and the Ready mark, and the tour's moon that fills as it goes on.
 * Decoration only.
 */
export function MoonDisc({ age, className }: { age: number; className: string }) {
  return (
    <svg className={`moon-disc ${className}`} viewBox="0 0 14 14" aria-hidden="true">
      <circle className="moon-disc-dark" cx="7" cy="7" r="6" />
      <path className="moon-disc-lit" d={moonPath(age)} />
    </svg>
  );
}
