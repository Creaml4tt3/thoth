// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEditorContext } from "../src/editor/context.ts";
import { createEditorExtensions } from "../src/editor/extensions.ts";

const ctx = createEditorContext({ lookup: () => ({}) as never, suggester: () => ({}) as never, openPage: () => {} } as never);
let editor: Editor;
beforeEach(() => void vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"));
afterEach(() => {
  editor?.destroy();
  vi.restoreAllMocks();
});

function open(content: unknown, caret: number): Editor {
  editor = new Editor({ element: document.createElement("div"), extensions: createEditorExtensions(ctx), content: content as never });
  editor.commands.setTextSelection(caret);
  return editor;
}
const para = (...content: unknown[]) => ({ type: "doc", content: [{ type: "paragraph", content }] });
const text = (t: string, marks?: unknown[]) => ({ type: "text", text: t, ...(marks ? { marks } : {}) });
// Real key events carry the modifier flags, not a combined name.
const send = (key: string, mods: { alt?: boolean; ctrl?: boolean; shift?: boolean } = {}, init: KeyboardEventInit = {}) =>
  editor.view.someProp("handleKeyDown", (f) => f(editor.view, new KeyboardEvent("keydown", { key, altKey: !!mods.alt, ctrlKey: !!mods.ctrl, shiftKey: !!mods.shift, ...init }))) === true;
const before = () => editor.state.doc.textBetween(1, editor.state.selection.head);

describe("Blocks word moves in Thai (mac)", () => {
  it("Option+Right goes to the end of the word", () => {
    open(para(text("ฉันชอบกิน")), 1);
    expect(send("ArrowRight", { alt: true })).toBe(true);
    expect(before()).toBe("ฉัน");
  });

  it("crosses a link mark's edge as plain text", () => {
    open(para(text("อ่าน"), text("หน้า", [{ type: "link", attrs: { href: "x" } }]), text("ต่อ")), 1);
    const seen: string[] = [];
    for (let i = 0; i < 3; i++) {
      expect(send("ArrowRight", { alt: true })).toBe(true);
      seen.push(before());
    }
    expect(seen).toEqual(["อ่าน", "อ่านหน้า", "อ่านหน้าต่อ"]);
  });

  it("Option+Left goes back to the start of the word", () => {
    open(para(text("ฉันชอบกิน")), 10);
    expect(send("ArrowLeft", { alt: true })).toBe(true);
    expect(before()).toBe("ฉันชอบ");
  });

  it("Shift extends the selection", () => {
    open(para(text("ฉันชอบกิน")), 1);
    expect(send("ArrowRight", { alt: true, shift: true })).toBe(true);
    expect(editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to)).toBe("ฉัน");
  });

  it("Option+Delete and Option+Backspace delete to the boundary", () => {
    open(para(text("ฉันชอบกิน")), 1);
    expect(send("Delete", { alt: true })).toBe(true);
    expect(editor.state.doc.textContent).toBe("ชอบกิน");
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    expect(send("Backspace", { alt: true })).toBe(true);
    expect(editor.state.doc.textContent).toBe("ชอบ");
  });

  it("leaves a selection to the normal delete", () => {
    open(para(text("ฉันชอบกิน")), 1);
    editor.commands.setTextSelection({ from: 1, to: 3 });
    send("Backspace", { alt: true });
    expect(editor.state.doc.textContent).toBe("นชอบกิน"); // only the selected "ฉั" went
  });

  it("leaves a move with a selection to the browser, which collapses it; Shift still extends", () => {
    open(para(text("ฉันชอบกิน")), 1);
    editor.commands.setTextSelection({ from: 1, to: 4 }); // ฉัน
    expect(send("ArrowRight", { alt: true })).toBe(false);
    expect(send("ArrowLeft", { alt: true })).toBe(false);
    expect(send("ArrowRight", { alt: true, shift: true })).toBe(true);
    expect(editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to)).toBe("ฉันชอบ");
  });

  it("falls through next to a mention atom", () => {
    open(para(text("ฉัน"), { type: "mention", attrs: { id: "u", label: "A" } }), 4);
    expect(send("ArrowRight", { alt: true })).toBe(false);
  });

  it("falls through for English", () => {
    open(para(text("hello world")), 1);
    expect(send("ArrowRight", { alt: true })).toBe(false);
  });

  it("does nothing while composing", () => {
    open(para(text("ฉันชอบกิน")), 1);
    Object.defineProperty(editor.view, "composing", { get: () => true });
    expect(send("ArrowRight", { alt: true })).toBe(false);
  });

  it("does nothing for a key the browser marks as composing, even when the view is not", () => {
    for (const init of [{ isComposing: true }, { keyCode: 229 }] as KeyboardEventInit[]) {
      open(para(text("ฉันชอบกิน")), 1);
      expect(editor.view.composing).toBe(false);
      expect(send("ArrowRight", { alt: true }, init), JSON.stringify(init)).toBe(false);
      expect(send("Backspace", { alt: true }, init), JSON.stringify(init)).toBe(false);
      expect(editor.state.selection.head).toBe(1);
      editor.destroy();
    }
  });

  it("never leaves half a grapheme when deleting from inside one (Review Focus 2)", () => {
    const seg = new Intl.Segmenter(undefined, { granularity: "grapheme" });
    for (const t of ["ก่อนนี้", "น้ำ"]) {
      const own = new Set([...seg.segment(t)].map((g) => g.segment));
      for (let at = 0; at <= t.length; at++)
        for (const k of ["Backspace", "Delete"]) {
          open(para(text(t)), 1 + at);
          send(k, { alt: true });
          const rest = editor.state.doc.textContent;
          expect([...seg.segment(rest)].every((g) => own.has(g.segment)), `${t} ${at} ${k}: ${rest}`).toBe(true);
          editor.destroy();
        }
    }
    open(para(text("น้ำ")), 2);
    expect(send("Backspace", { alt: true })).toBe(true);
    expect(editor.state.doc.textContent).toBe("");
  });
});
