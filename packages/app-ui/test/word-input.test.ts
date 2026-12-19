// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { handleWordKey } from "../src/keyboard/word-input.ts";

const setup = (value: string, at: number) => {
  const input = document.createElement("input");
  input.value = value;
  input.setSelectionRange(at, at);
  return input;
};
const key = (k: string) => new KeyboardEvent("keydown", { key: k, ctrlKey: true, cancelable: true });

describe("handleWordKey", () => {
  it("moves by Thai word", () => {
    const input = setup("ฉันชอบกิน", 0);
    const e = key("ArrowRight");
    expect(handleWordKey(e, input, "other")).toBe(true);
    expect(input.selectionStart).toBe(3);
    expect(e.defaultPrevented).toBe(true);
  });
  it("deletes a word and fires one input event", () => {
    const input = setup("ฉันชอบกิน", 6);
    const on = vi.fn();
    input.addEventListener("input", on);
    expect(handleWordKey(key("Backspace"), input, "other")).toBe(true);
    expect(input.value).toBe("ฉันกิน");
    expect(on).toHaveBeenCalledTimes(1);
  });
  it("does nothing for a composing key (Safari's keyCode 229)", () => {
    const input = setup("ฉันชอบกิน", 0);
    for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
      const e = new KeyboardEvent("keydown", { key: "ArrowRight", ctrlKey: true, cancelable: true, ...init });
      expect(handleWordKey(e, input, "other"), JSON.stringify(init)).toBe(false);
    }
    expect(input.selectionStart).toBe(0);
  });
  it("leaves a move with a selection to the browser, which collapses it; Shift still extends", () => {
    const input = setup("ฉันชอบกิน", 0);
    input.setSelectionRange(0, 3);
    for (const k of ["ArrowRight", "ArrowLeft", "Backspace"]) expect(handleWordKey(key(k), input, "other"), k).toBe(false);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 3]);
    const shift = new KeyboardEvent("keydown", { key: "ArrowRight", ctrlKey: true, shiftKey: true, cancelable: true });
    expect(handleWordKey(shift, input, "other")).toBe(true);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 6]);
  });
  it("leaves English alone", () => {
    const input = setup("hello world", 0);
    const e = key("ArrowRight");
    expect(handleWordKey(e, input, "other")).toBe(false);
    expect(e.defaultPrevented).toBe(false);
  });
  it("never leaves half a grapheme when deleting from inside one (Review Focus 2)", () => {
    for (const t of ["ก่อนนี้", "น้ำ"])
      for (let at = 0; at <= t.length; at++)
        for (const k of ["Backspace", "Delete"]) {
          const input = setup(t, at);
          handleWordKey(key(k), input, "other");
          expect(whole(input.value, t), `${t} ${at} ${k}`).toBe(true);
        }
    const input = setup("น้ำ", 1);
    expect(handleWordKey(key("Backspace"), input, "other")).toBe(true);
    expect(input.value).toBe("");
  });
});

const seg = new Intl.Segmenter(undefined, { granularity: "grapheme" });
/** Every grapheme of `rest` is one of `original`'s: no mark was cut off its letter. */
const whole = (rest: string, original: string) => {
  const own = new Set([...seg.segment(original)].map((g) => g.segment));
  return [...seg.segment(rest)].every((g) => own.has(g.segment));
};
