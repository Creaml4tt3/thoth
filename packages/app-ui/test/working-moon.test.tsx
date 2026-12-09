// @vitest-environment jsdom
// Working (motion rule 8): a small moon that fills once over --thoth-dur-working, then stays full; it never loops. Where
// the token is 0 (reduced motion) it is a still half moon.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { moonPath } from "../src/home/moon.ts";
import { WorkingMoon } from "../src/ui/WorkingMoon.tsx";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The token as the page's CSS would give it (jsdom does not read tokens.css). */
function withToken(value: string) {
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((el) => {
    const style = real(el);
    const get = style.getPropertyValue.bind(style);
    return Object.assign(style, { getPropertyValue: (name: string) => (name === "--thoth-dur-working" ? value : get(name)) });
  });
}

/** requestAnimationFrame by hand: `step(ms)` runs the waiting frame at that time. */
function frames() {
  let next: FrameRequestCallback | null = null;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => ((next = cb), 1));
  vi.stubGlobal("cancelAnimationFrame", () => (next = null));
  vi.spyOn(performance, "now").mockReturnValue(0);
  return {
    step(ms: number) {
      const cb = next;
      next = null;
      cb?.(ms);
    },
    waiting: () => next !== null,
  };
}

const lit = (container: HTMLElement) => container.querySelector("svg.working-moon path")!.getAttribute("d");

describe("WorkingMoon", () => {
  it("starts new, fills once over the token's time, then stops asking for frames", () => {
    withToken("1000ms");
    const raf = frames();
    const { container } = render(<WorkingMoon />);
    expect(container.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
    expect(lit(container)).toBe(moonPath(0));
    raf.step(500);
    expect(lit(container)).toBe(moonPath(0.25));
    raf.step(1000);
    expect(lit(container)).toBe(moonPath(0.5));
    // Full: it stays so until the work is done, and never starts over.
    expect(raf.waiting()).toBe(false);
  });

  it("is a still half moon where the token is 0 (reduced motion) or missing", () => {
    for (const value of ["0ms", ""]) {
      withToken(value);
      const raf = frames();
      const { container, unmount } = render(<WorkingMoon />);
      expect(lit(container)).toBe(moonPath(0.25));
      expect(raf.waiting()).toBe(false);
      unmount();
      vi.restoreAllMocks();
    }
  });
});
