// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { armAfter, focusGuarded, once } from "../src/ui/guards.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

const pointer = (type: "pointerdown" | "pointermove", x: number, y: number) => window.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y }));

describe("armAfter: a confirm button that just appeared", () => {
  it("ignores a pointer click for 500ms, then while the pointer stays on the opener's spot, and counts it once the pointer leaves", () => {
    pointer("pointerdown", 100, 100); // the press on the opener
    const guard = armAfter(500);
    vi.advanceTimersByTime(499);
    expect(guard.accepts({ detail: 1 })).toBe(false);
    vi.advanceTimersByTime(2); // 501ms
    pointer("pointermove", 102, 101); // a drift under 4px is still the same spot
    expect(guard.accepts({ detail: 1 })).toBe(false);
    pointer("pointermove", 140, 100);
    expect(guard.accepts({ detail: 1 })).toBe(true);
    guard.stop();
  });

  it("never delays a keyboard Enter (a click with detail 0)", () => {
    pointer("pointerdown", 100, 100);
    const guard = armAfter(500);
    expect(guard.accepts({ detail: 0 })).toBe(true);
    vi.advanceTimersByTime(1);
    expect(guard.accepts({ detail: 0 })).toBe(true);
    guard.stop();
  });
});

describe("once: a button that flips in place", () => {
  it("acts once for a double-click", () => {
    const act = vi.fn();
    const onClick = once(act);
    onClick({ detail: 1 });
    onClick({ detail: 2 });
    expect(act).toHaveBeenCalledTimes(1);
    onClick({ detail: 0 }); // a keyboard click always acts
    expect(act).toHaveBeenCalledTimes(2);
  });
});

describe("focusGuarded: focus jumps to a button", () => {
  it("ignores a second Enter within 500ms, and takes the next one after", () => {
    const button = document.body.appendChild(document.createElement("button"));
    const acted = vi.fn();
    document.body.addEventListener("keydown", (e) => e.key === "Enter" && acted());
    focusGuarded(button, 500);
    expect(document.activeElement).toBe(button);
    const enter = () => button.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    vi.advanceTimersByTime(499);
    expect(enter()).toBe(false); // default prevented: the button does not activate
    expect(acted).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2);
    expect(enter()).toBe(true);
    expect(acted).toHaveBeenCalledTimes(1);
  });

  it("only guards buttons: Enter in a text field is never held back", () => {
    const input = document.body.appendChild(document.createElement("input"));
    focusGuarded(input, 500);
    expect(document.activeElement).toBe(input);
    expect(input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))).toBe(true);
  });
});
