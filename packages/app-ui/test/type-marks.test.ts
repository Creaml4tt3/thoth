// @vitest-environment jsdom
// Markdown and web addresses turn into the real thing as they are typed (ADR-0069).
import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";
import { docToMarkdown, markdownToDoc } from "@thoth/editor";
import { createEditorContext } from "../src/editor/context.ts";
import { createEditorExtensions } from "../src/editor/extensions.ts";

const ctx = createEditorContext({ lookup: () => ({}) as never, suggester: () => ({}) as never, openPage: () => {} } as never);
let editor: Editor;
afterEach(() => editor?.destroy());

const open = (md = "") => {
  editor = new Editor({ element: document.createElement("div"), extensions: createEditorExtensions(ctx), content: markdownToDoc(md).doc });
  editor.commands.setTextSelection(editor.state.doc.content.size - 1);
};
const press = (key: string, init: KeyboardEventInit = {}) => editor.view.someProp("handleKeyDown", (f) => f(editor.view, new KeyboardEvent("keydown", { key, ...init }))) === true;
/** As the browser does: each character goes through `handleTextInput`, else it is inserted. */
const type = (text: string) => {
  const { view } = editor;
  for (const key of text) {
    const { from, to } = view.state.selection;
    if (key === "\n") press("Enter");
    else if (!view.someProp("handleTextInput", (f) => f(view, from, to, key, () => view.state.tr.insertText(key, from, to)))) view.dispatch(view.state.tr.insertText(key, from, to));
  }
};
const md = () => docToMarkdown(editor.getJSON()).trimEnd();
const text = () => editor.state.doc.textContent;

describe("typed Markdown", () => {
  it.each(["ไทย**(หนา)**ต่อ", "ไทย*หนา!*ต่อ", "ไทย==หนา!==ต่อ", "ไทย~~หนา!~~ต่อ"])("%j is still styled when the page is opened again", (typed) => {
    open();
    type(typed);
    const shown = editor.getJSON().content![0]!.content;
    expect(shown).toHaveLength(3);
    const again = md();
    editor.destroy();
    open(again);
    expect(editor.getJSON().content![0]!.content).toEqual(shown);
  });

  it.each([
    ["1) a", "1. a"],
    ["3) a", "3. a"],
    ["• a", "- a"],
    ["[ ] a", "- [ ] a"],
    ["[x] a", "- [x] a"],
    ["[X] a", "- [x] a"],
    ["- [x] a", "- [x] a"],
    ["- [ ] a", "- [ ] a"],
    ["a **b** c", "a **b** c"],
    ["a *b c* d", "a *b c* d"],
    ["a `b*c*` d", "a `b*c*` d"],
    ["`**bold**` x", "`**bold**` x"],
    ["`~~a~~ ==b== [t](https://a.example) https://a.example y`", "`~~a~~ ==b== [t](https://a.example) https://a.example y`"],
    ["`a` **b**", "`a` **b**"],
    ["a ~~b~~ c", "a ~~b~~ c"],
    ["a ==b== c", "a ==b== c"],
    ["see [the site](https://a.example/x_(y)) now", "see [the site](https://a.example/x_\\(y\\)) now"],
    ["see https://a.example/x now", "see <https://a.example/x> now"],
    ["(www.a.example). now", "([www.a.example](https://www.a.example)). now"],
    ["ไทย**หนา**ต่อ", "ไทย**หนา**ต่อ"],
  ])("%j becomes %j", (typed, out) => {
    open();
    type(typed);
    expect(md().replace(/\\([()])/g, "$1")).toBe(out.replace(/\\([()])/g, "$1"));
    expect(md()).not.toContain("\\*");
  });

  it.each(["1234567890) invoice", "1234567890. invoice", "2*3*4 is 24", "a_b_c d", "a _b_ __init__ c", "ชื่อ_ไฟล์_ใหม่ a", "x==y==z a", "2**3**4 a", "** a ** b", "a == b == c", "5 * 3 * 2", "[t](javascript:x) a", "[t](notes.md) a", "http:// a", "a.b.c d", "*a", "f(**kw, **x) a", "foo`bar` a", "` a`", "https://a.example/s?q=*urgent*&p=2", "https://a.example/==a==/~~b~~/**c**", "https://a.example/*a*", "ดูhttps://a.example/s?q=*urgent*&p=2", "See <https://a.example/s?q=*urgent*&p=2", "(a+b)*c*d"])("%j stays as typed", (typed) => {
    open();
    type(typed);
    expect(text()).toBe(typed);
    let marks = 0;
    editor.state.doc.descendants((n) => void (marks += n.marks.length));
    expect(marks).toBe(0);
  });

  it("an address is linked by Enter too, which still makes a new line", () => {
    open();
    type("https://a.example\nnext");
    expect(md()).toBe("<https://a.example>\n\nnext");
  });

  it("nothing typed before a closing backtick is lost, and Enter makes no link after an open one", () => {
    for (const typed of ["` **BLUE**`", "it`**BLUE**`"]) {
      open();
      type(typed);
      expect(md()).toContain("**BLUE**");
      editor.destroy();
    }
    open();
    type("`sample https://a.example\nnext");
    expect(JSON.stringify(editor.getJSON())).not.toContain('"marks"');
  });

  it("Enter after a long paragraph does not stall", () => {
    open();
    editor.view.dispatch(editor.state.tr.insertText(`https://a.example/${")".repeat(100_000)} end`));
    const started = performance.now();
    press("Enter");
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("nothing changes in a code block or inline code", () => {
    open("```\ncode\n```\n");
    type(" **b** https://a.example ");
    expect(md()).toBe("```\ncode **b** https://a.example \n```");
    editor.destroy();
    open("`code`\n");
    type(" **b** https://a.example x");
    expect(md()).toBe("`code **b** https://a.example x`");
  });

  it.each([
    ["**b**", "**b**"],
    ["`b`", "`b`"],
    ["[t](https://a.example)", "[t](https://a.example)"],
    ["1) ", "1) "],
    ["https://a.example ", "https://a.example "],
  ])("Backspace, or undo, right after %j gives back what was typed", (typed, back) => {
    for (const undo of [() => press("Backspace"), () => press("z", { ctrlKey: true }) || press("z", { metaKey: true })]) {
      open();
      type(typed);
      expect(editor.isActive("list") || JSON.stringify(editor.getJSON()).includes('"marks"')).toBe(true);
      undo();
      expect(text()).toBe(back);
      expect(JSON.stringify(editor.getJSON())).not.toContain('"marks"');
      editor.destroy();
    }
  });

  it("an address that ends in a style of its own is linked whole", () => {
    open();
    type("https://a.example/?q=*urgent*, now *https://a.example/x* z");
    expect(editor.state.doc.firstChild!.firstChild!.text).toBe("https://a.example/?q=*urgent*");
    expect(editor.state.doc.firstChild!.firstChild!.marks[0]!.attrs["href"]).toBe("https://a.example/?q=*urgent*");
  });

  it.each([["A **x *y*** then", "A **x *y*** then"], ["A *x **y*** then", "A *x **y*** then"], ["A ~~x **y**~~ then", "A ~~x **y**~~ then"]])("after a style that ends in another, %j goes on plain", (typed, out) => {
    open();
    type(typed);
    expect(editor.state.doc.firstChild!.lastChild!.text).toBe(" then");
    expect(editor.state.doc.firstChild!.lastChild!.marks).toEqual([]);
    expect(md()).toBe(out);
  });

  it("typing goes on outside the mark, and other marks stay", () => {
    open("***x***\n");
    type(" and `y` z");
    expect(md()).toBe("***x and `y` z***");
  });
});
