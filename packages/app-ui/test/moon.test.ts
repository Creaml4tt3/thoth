// Tonight's Moon on Home (spec 5.5): known new and full moons give their names, the quarters and the waxing or waning
// sides fall between them, and the phase is the local date's, never the next day's after midnight. The dates are ones
// where the night of that local date is the named phase in every time zone, so the test holds wherever it runs.
import { describe, expect, it } from "vitest";
import { moonAge, moonPath, moonPhase } from "../src/home/moon.ts";

const phaseOn = (y: number, m: number, d: number, h = 12) => moonPhase(moonAge(new Date(y, m - 1, d, h)));

describe("moon", () => {
  it.each([
    [2025, 11, 20],
    [2026, 1, 18],
  ])("%i-%i-%i is a new moon", (y, m, d) => expect(phaseOn(y, m, d)).toBe("new"));

  it.each([
    [2024, 1, 25],
    [2025, 11, 5],
    [2026, 1, 3],
  ])("%i-%i-%i is a full moon", (y, m, d) => expect(phaseOn(y, m, d)).toBe("full"));

  it("waxes, reaches the quarters, and wanes between them", () => {
    expect(phaseOn(2024, 1, 18)).toBe("firstQuarter");
    expect(phaseOn(2024, 2, 2)).toBe("lastQuarter");
    expect(phaseOn(2025, 11, 24)).toBe("waxingCrescent");
    expect(phaseOn(2025, 11, 1)).toBe("waxingGibbous");
    expect(phaseOn(2025, 11, 9)).toBe("waningGibbous");
    expect(phaseOn(2025, 11, 16)).toBe("waningCrescent");
  });

  it("is the local date's Moon: the same from just after midnight to just before the next, and a new day after", () => {
    const early = moonAge(new Date(2025, 10, 20, 0, 5));
    expect(moonAge(new Date(2025, 10, 20, 23, 55))).toBe(early);
    expect(moonAge(new Date(2025, 10, 20, 12))).toBe(early);
    expect(moonAge(new Date(2025, 10, 21, 0, 5))).not.toBe(early);
  });

  it("stays in [0, 1) before and after the known new moon", () => {
    for (const year of [1990, 2000, 2026, 2100]) {
      const age = moonAge(new Date(year, 5, 15));
      expect(age).toBeGreaterThanOrEqual(0);
      expect(age).toBeLessThan(1);
    }
  });

  it("draws a sliver at new, a half at the quarters and the whole disc at full, lit on the right while waxing", () => {
    expect(moonPath(0)).toBe("M7 1A6 6 0 0 1 7 13A6.00 6 0 0 0 7 1Z"); // back along the same right half: nothing lit
    expect(moonPath(0.25)).toBe("M7 1A6 6 0 0 1 7 13A0.00 6 0 0 0 7 1Z"); // the right half, closed by a straight line
    expect(moonPath(0.5)).toBe("M7 1A6 6 0 0 0 7 13A6.00 6 0 0 0 7 1Z"); // left half, then the right: the disc
    expect(moonPath(0.75)).toBe("M7 1A6 6 0 0 0 7 13A0.00 6 0 0 0 7 1Z"); // the left half
  });
});
