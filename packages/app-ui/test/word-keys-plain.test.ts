// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { keymap } from "@codemirror/view";
import { plainWordKeymap } from "../src/editor/plain/word-keys.ts";

const make = (doc: string, anchor: number, head = anchor) => {
  const view = new EditorView({
    state: EditorState.create({ doc, selection: EditorSelection.single(anchor, head), extensions: [keymap.of(plainWordKeymap("mac"))] }),
    parent: document.body,
  });
  return view;
};
const run = (view: EditorView, key: string, shift = false) =>
  runScopeHandlers(view, new KeyboardEvent("keydown", { key, altKey: true, shiftKey: shift, bubbles: true, cancelable: true }), "editor");

describe("plainWordKeymap", () => {
  it("moves by Thai word", () => {
    const view = make("ฉันชอบกิน", 0);
    expect(run(view, "ArrowRight")).toBe(true);
    expect(view.state.selection.main.head).toBe(3);
  });
  it("extends with Shift", () => {
    const view = make("ฉันชอบกิน", 0);
    run(view, "ArrowRight", true);
    run(view, "ArrowRight", true);
    expect(view.state.selection.main.anchor).toBe(0);
    expect(view.state.selection.main.head).toBe(6);
  });
  it("deletes a word", () => {
    const view = make("ฉันชอบกิน", 6);
    expect(run(view, "Backspace")).toBe(true);
    expect(view.state.doc.toString()).toBe("ฉันกิน");
  });
  it("leaves English to CodeMirror", () => {
    const view = make("hello world", 0);
    expect(run(view, "ArrowRight")).toBe(false);
  });
  it("does nothing while composing", () => {
    const view = make("ฉันชอบกิน", 0);
    Object.defineProperty(view, "composing", { value: true });
    expect(run(view, "ArrowRight")).toBe(false);
  });
});
