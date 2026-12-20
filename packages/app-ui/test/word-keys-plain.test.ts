// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { keymap } from "@codemirror/view";
import { plainWordKeymap } from "../src/editor/plain/word-keys.ts";

// Destroyed after each test: a view left open measures on a later animation frame, which jsdom cannot.
const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((v) => v.destroy()));
const make = (doc: string, anchor: number, head = anchor) => {
  const view = new EditorView({
    state: EditorState.create({ doc, selection: EditorSelection.single(anchor, head), extensions: [keymap.of(plainWordKeymap("mac"))] }),
    parent: document.body,
  });
  views.push(view);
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
  it("leaves a selection to CodeMirror: a move collapses it, a delete deletes it (and announces it)", () => {
    for (const k of ["ArrowRight", "ArrowLeft", "Backspace", "Delete"]) {
      const view = make("ฉันชอบกิน", 0, 3); // ฉัน selected
      expect(run(view, k), k).toBe(false);
      expect([view.state.doc.toString(), view.state.selection.main.anchor, view.state.selection.main.head], k).toEqual(["ฉันชอบกิน", 0, 3]);
    }
    const english = make("hello ไทย", 0, 5);
    expect(run(english, "Backspace")).toBe(false);
  });
  it("still extends a selection with Shift", () => {
    const view = make("ฉันชอบกิน", 0, 3);
    expect(run(view, "ArrowRight", true)).toBe(true);
    expect([view.state.selection.main.anchor, view.state.selection.main.head]).toEqual([0, 6]);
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
  it("leaves a key the input method marks as its own (isComposing, or keyCode 229 from Safari)", () => {
    for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
      for (const key of ["ArrowRight", "Backspace"]) {
        const view = make("ฉันชอบกิน", 6);
        const event = new KeyboardEvent("keydown", { key, altKey: true, bubbles: true, cancelable: true, ...init });
        expect(runScopeHandlers(view, event, "editor"), `${key} ${JSON.stringify(init)}`).toBe(false);
        expect([view.state.doc.toString(), view.state.selection.main.head]).toEqual(["ฉันชอบกิน", 6]);
      }
    }
  });
  it("never leaves half a grapheme when deleting from inside one (Review Focus 2)", () => {
    const seg = new Intl.Segmenter(undefined, { granularity: "grapheme" });
    for (const t of ["ก่อนนี้", "น้ำ"]) {
      const own = new Set([...seg.segment(t)].map((g) => g.segment));
      for (let at = 0; at <= t.length; at++)
        for (const k of ["Backspace", "Delete"]) {
          const view = make(t, at);
          run(view, k);
          const rest = view.state.doc.toString();
          expect([...seg.segment(rest)].every((g) => own.has(g.segment)), `${t} ${at} ${k}: ${rest}`).toBe(true);
        }
    }
    const view = make("น้ำ", 1);
    expect(run(view, "Backspace")).toBe(true);
    expect(view.state.doc.toString()).toBe("");
  });
});
