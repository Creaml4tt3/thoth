import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SKY_STOPS, skyAt } from "../src/features/shell/SkyLine.tsx";

const at = (hours: number, minutes = 0) => skyAt(new Date(2026, 11, 9, hours, minutes));
const TOKENS = readFileSync(new URL("../../../packages/ui/src/tokens.css", import.meta.url), "utf8");

describe("the sky line", () => {
  it.each([
    [0, 0, "night", "moon"],
    [3, 0, "night", "moon"],
    [6, 0, "dawn", "moon"],
    [7, 0, "sunrise", "sun"],
    [9, 0, "gold", "sun"],
    [12, 0, "noon", "sun"],
    [16, 0, "gold", "sun"],
    [17, 30, "sunset", "sun"],
    [18, 45, "dusk", "moon"],
    [20, 0, "twilight", "moon"],
    [23, 30, "night", "moon"],
  ] as const)("at %i:%i the sky is %s with the %s", (h, m, stop, dot) => {
    const sky = at(h, m);
    expect(sky.stop).toBe(stop);
    expect(sky.dot).toBe(dot);
    expect(sky.colour).toBe(`var(--thoth-sky-${stop})`);
  });

  it("puts now where it is in the day, from midnight to midnight", () => {
    expect(at(0).now).toBe(0);
    expect(at(12).now).toBe(0.5);
    expect(at(18).now).toBe(0.75);
    expect(at(23, 59).now).toBeLessThan(1);
  });

  it("turns from Moon to sun at about 06:15 and back at about 18:15", () => {
    expect(at(6, 14).dot).toBe("moon");
    expect(at(6, 15).dot).toBe("sun");
    expect(at(18, 14).dot).toBe("sun");
    expect(at(18, 15).dot).toBe("moon");
  });

  it("runs from midnight to midnight in order, and every colour is a token", () => {
    expect(SKY_STOPS[0].at).toBe(0);
    expect(SKY_STOPS.at(-1)!.at).toBe(1);
    for (let i = 1; i < SKY_STOPS.length; i++) expect(SKY_STOPS[i]!.at).toBeGreaterThan(SKY_STOPS[i - 1]!.at);
    for (const name of [...new Set(SKY_STOPS.map((s) => s.name)), "sun"]) expect(TOKENS, name).toMatch(new RegExp(`--thoth-sky-${name}: #[0-9A-F]{6};`));
  });
});
