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
  it("leaves English alone", () => {
    const input = setup("hello world", 0);
    const e = key("ArrowRight");
    expect(handleWordKey(e, input, "other")).toBe(false);
    expect(e.defaultPrevented).toBe(false);
  });
});
