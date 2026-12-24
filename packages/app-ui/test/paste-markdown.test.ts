// @vitest-environment jsdom
// Pasted text that reads as Markdown becomes blocks; one undo gives back the plain text (ADR-0069).
import { Editor } from "@tiptap/core";
import { undo } from "@tiptap/pm/history";
import { afterEach, describe, expect, it } from "vitest";
import { docToMarkdown, markdownToDoc } from "@thoth/editor";
import { createEditorContext } from "../src/editor/context.ts";
import { createEditorExtensions } from "../src/editor/extensions.ts";
import { findUrls } from "../src/editor/paste-links.ts";
import { isPlainHtml, markdownSlice } from "../src/editor/paste-markdown.ts";

const ctx = createEditorContext({ lookup: () => ({ resolve: () => ({ status: "missing" }) }) as never, suggester: () => ({}) as never, openPage: () => {} } as never);
let editor: Editor;
afterEach(() => editor?.destroy());

const open = (md = "", at?: string) => {
  editor = new Editor({ element: document.createElement("div"), extensions: createEditorExtensions(ctx), content: markdownToDoc(md).doc });
  let pos = editor.state.doc.content.size - 1;
  if (at !== undefined) editor.state.doc.descendants((n, p) => void (n.isText && n.text!.includes(at) && (pos = p + n.text!.indexOf(at) + at.length)));
  editor.commands.setTextSelection(pos);
};
const paste = (text: string, html = "", keys: KeyboardEventInit = {}) => {
  const data = { getData: (type: string) => (type === "text/plain" ? text : type === "text/html" ? html : ""), files: [], items: [], types: html ? ["text/plain", "text/html"] : ["text/plain"] };
  const event = Object.assign(new Event("paste", { cancelable: true }), { clipboardData: data });
  if (keys.shiftKey) editor.view.dom.dispatchEvent(new KeyboardEvent("keydown", { key: "V", shiftKey: true }));
  if (html && !keys.shiftKey) editor.view.pasteHTML(html, event as unknown as ClipboardEvent);
  else editor.view.pasteText(text, event as unknown as ClipboardEvent);
};
const md = () => docToMarkdown(editor.getJSON()).trimEnd();
const back = () => undo(editor.state, editor.view.dispatch);

const ANSWER = `# Trip plan

Here is **the plan** for *Friday*:

1. Book a room
2. Pack
   - passport
   - ยาแก้แพ้

- [ ] call Mum
- [x] buy tickets

> Bring cash.

\`\`\`js
const a = "**not bold**";
\`\`\`

| Day | Place |
| --- | --- |
| Fri | Nan |

See https://a.example/map and [the site](https://b.example).`;

describe("pasting Markdown text", () => {
  it("an answer copied from a chat becomes blocks", () => {
    open();
    paste(ANSWER);
    expect(md()).toBe(ANSWER.replace("https://a.example/map", "<https://a.example/map>"));
    expect(editor.state.doc.childCount).toBe(8);
  });

  it("one undo gives the plain text, a second takes the paste away", () => {
    open("before\n");
    paste("# One\n\n- a\n- b");
    expect(md()).toContain("- a\n- b");
    back();
    expect(editor.state.doc.textBetween(0, editor.state.doc.content.size, "\n")).toContain("# One");
    expect(md()).not.toContain("\n- a");
    back();
    expect(md()).toBe("before");
  });

  it.each([
    ["• a\n• b", "- a\n- b"],
    ["•\ta\n•\tb", "- a\n- b"],
    ["Shopping:\n• milk\n• eggs\n\nThanks", "Shopping:\n\n- milk\n- eggs\n\nThanks"],
    ["1) a\n2) b", "1. a\n2. b"],
    ["# a\r\n\r\ntext\r\n", "# a\n\ntext"],
  ])("%j becomes %j", (text, out) => {
    open();
    paste(text);
    expect(md().replace(/^(\d)\)/gm, "$1.")).toBe(out);
  });

  it.each([
    "Just a sentence.",
    "Two lines\nof text",
    "C:\\my_files\\a_b_c",
    "2*3*4 = 24",
    "a <b>c</b> d",
    "10. ",
    "    indented text",
    "Hello #work and @me",
    "[10:21] Ann: hi",
    "---\ntitle: a\n---\n# Page",
  ])("%j is not Markdown", (text) => {
    open();
    expect(markdownSlice(text, editor.schema)).toBeNull();
  });

  it("in the middle of a sentence, a styled line goes in line and the text around it stays", () => {
    open("one two\n", "one");
    paste(" **big**");
    expect(md()).toBe("one **big** two");
    editor.destroy();
    open("one two\n", "one ");
    paste("**big** ");
    expect(md()).toBe("one **big** two");
  });

  it("blocks pasted in the middle of a sentence lose nothing", () => {
    open("one two\n", "one");
    paste("- a\n- b");
    const text = md();
    for (const word of ["one", "two", "a", "b"]) expect(text).toContain(word);
    expect(text).toContain("- a");
  });

  it("list lines pasted in a list join it", () => {
    open("- one\n- \n");
    editor.commands.setTextSelection(editor.state.doc.content.size - 3);
    paste("- a\n- b");
    expect(md()).toBe("- one\n- a\n- b");
  });

  it("in code, and with Shift, the text goes in as it is", () => {
    open("```\ncode\n```\n");
    editor.commands.setTextSelection(3);
    paste("# a\n- b");
    expect(editor.state.doc.childCount).toBe(1);
    expect(editor.state.doc.textContent).toContain("# a\n- b");
    editor.destroy();
    open();
    paste("# a\n\n- b", "", { shiftKey: true });
    expect(editor.state.doc.firstChild!.type.name).toBe("paragraph");
    expect(editor.state.doc.textContent).toContain("# a");
  });

  it("code is left as it is, whatever fence it has, and bullets after it are list lines", () => {
    open();
    paste("````md\n```\n• literal\n```\n• also\n````\n\n• outside\n• two");
    expect(md()).toBe("````md\n```\n• literal\n```\n• also\n````\n\n- outside\n- two");
  });

  it("a callout stays one callout, and its title and a table cell take styled text in place", () => {
    open("> [!note] Title\n> Body\n", "Ti");
    paste("- a\n- b");
    let callouts = 0;
    editor.state.doc.descendants((n) => void (n.type.name === "callout" && callouts++));
    expect(callouts).toBe(1);
    expect(editor.state.doc.textContent).toContain("- a");
    editor.destroy();
    open("| h | i |\n| --- | --- |\n| orig | z |\n", "orig");
    paste("- a\n- b");
    expect(md()).not.toMatch(/^- a$/m);
    editor.destroy();
    open("| h | i |\n| --- | --- |\n| orig | z |\n", "orig");
    paste(" **big**");
    expect(md()).toContain("| orig **big** | z |");
  });

  it("numbered lines pasted in a bullet list keep their numbers and lines", () => {
    open("- one\n", "one");
    paste("3. a\n4. b");
    expect(md()).toBe("- one\n\n  3. a\n  4. b");
    expect(markdownToDoc(md()).doc.content![0]!.content![0]!.content![1]!.type).toBe("list");
  });

  it("styled HTML wins over the text beside it, but a code editor's bold and italic colours do not", () => {
    open();
    paste("**literal**", '<p><span style="font-style:italic">**literal**</span></p>');
    expect(md()).toBe("*\\*\\*literal\\*\\**");
    editor.destroy();
    open();
    const code = (line: string) => `<meta charset="utf-8"><div style="color:#ccc;font-family:Menlo, monospace;white-space: pre;"><div><span style="color:#569cd6;font-weight: bold;">${line}</span></div></div>`;
    paste("# Title", code("# Title"));
    expect(md()).toBe("# Title");
    editor.destroy();
    open();
    paste("return x", code("return x"));
    expect(md()).toBe("return x");
  });

  it("HTML pasted in inline code goes in as text", () => {
    open("a `code` b\n", "co");
    paste("Bold", "<b>Bold</b>");
    expect(md()).toBe("a `coBoldde` b");
  });

  it("HTML with structure wins over the text beside it; a code editor's colours do not", () => {
    open();
    paste("# not this", "<h2>From the web</h2><p>text</p>");
    expect(md()).toBe("## From the web\n\ntext");
    editor.destroy();
    open();
    paste("# Title\n\n- a", '<meta charset="utf-8"><div style="color:#ccc;font-family:Menlo"><div><span style="color:#569cd6"># Title</span></div><br><div>- a</div></div>');
    expect(md()).toBe("# Title\n\n- a");
    expect(isPlainHtml("<p>a <b>b</b></p>")).toBe(false);
    expect(isPlainHtml('<p data-pm-slice="1 1 []">**a**</p>')).toBe(false);
  });

  /** Selects `word` itself. */
  const select = (word: string) => {
    const end = editor.state.selection.from;
    editor.commands.setTextSelection({ from: end - word.length, to: end });
  };
  const VSCODE = (inner: string) => `<meta charset="utf-8"><div style="font-family:Menlo;white-space: pre;"><div>${inner}</div></div>`;

  it.each([
    ["NEW", "<td><b>NEW</b></td>", "a **NEW**"],
    ["NEW", "<table><tr><td>NEW</td></tr></table>", "a NEW"],
    ["Alpha\nBeta", "<p><strong>Alpha</strong></p><p><em>Beta</em></p>", "a **Alpha** *Beta*"],
    ["- a\n- b", "<ul><li>a</li><li>b</li></ul>", "a a b"],
    ["x\ny", "<p>x<br>y</p>", "a x y"],
    ["Alpha\n", "", "a Alpha"],
    ["Alpha\r\n\r\nBeta\r\n", "", "a Alpha Beta"],
    ["**A**\nb", "", "a **A** b"],
    ["---", "", "a ---"],
    ["# T", "", "a # T"],
  ])("a table cell and a callout's title take %j (%s) as one line", (text, html, out) => {
    open("| a tail | b |\n| --- | --- |\n| c | d |\n", "tail");
    select("tail");
    paste(text, html);
    expect(md()).toBe(`| ${out} | b |\n| --- | --- |\n| c | d |`);
    editor.destroy();
    open("> [!note] a tail\n> Body\n", "tail");
    select("tail");
    paste(text, html);
    expect(md()).toBe(`> [!note] ${out}\n> Body`);
  });

  it("spaces around lines that go in as one stay", () => {
    open("| ab |\n| --- |\n| c |\n", "a");
    paste("  Alpha\nBeta  ");
    expect(editor.state.doc.firstChild!.firstChild!.textContent).toBe("a  Alpha Beta  b");
  });

  it.each([
    ["", "<b>Alpha</b>", "`before Alpha`"],
    ["Alpha\nBeta", "<p><b>Alpha</b></p><p><i>Beta</i></p>", "`before Alpha Beta`"],
    ["Alpha\nBeta", "", "`before Alpha Beta`"],
    ["**x**", "", "`before **x**`"],
  ])("inline code takes %j (%s) as code", (text, html, out) => {
    open("a `before tail` z\n", "tail");
    select("tail");
    paste(text, html);
    expect(md()).toBe(`a ${out} z`);
  });

  it("over a selection that is only partly code, rich text keeps its styles", () => {
    open("a `code` z\n", " z");
    editor.commands.setTextSelection({ from: 1, to: editor.state.selection.from });
    paste("Bold", "<b>Bold</b>");
    expect(md()).toBe("**Bold**");
  });

  it.each([
    ["```\n- ```\n• keep\n```\n\n• out", "````\n- ```\n• keep\n````\n\n- out"],
    ["```\n1. ```\n• keep\n```\n\n• out", "````\n1. ```\n• keep\n````\n\n- out"],
    ["```\n> ```\n• keep\n```\n\n• out", "````\n> ```\n• keep\n````\n\n- out"],
    ["> ```\n> x\n\n• out", "> ```\n> x\n> ```\n\n- out"],
    ["# T\n\n    • code\n\n• out", "# T\n\n```\n• code\n```\n\n- out"],
  ])("what the reader says is code is left alone, and nothing else: %j", (text, out) => {
    open();
    paste(text);
    expect(md().replace("    • code", "```\n• code\n```")).toBe(out);
  });

  it("lines pasted before text in a nested list join that list", () => {
    open("- outer\n  - before tail\n  - sister\n- last\n", "outer");
    let at = 0;
    editor.state.doc.descendants((n, p) => void (n.text === "before tail" && (at = p)));
    editor.commands.setTextSelection(at);
    paste("- A\n- B");
    expect(md()).toBe("- outer\n  - A\n  - B\n  - before tail\n  - sister\n- last");
  });

  it.each([
    ["- onetwo\n  - child", "one", "- one\n- A\n- B\n- two\n  - child"],
    ["- one\n- two", "one", "- one\n- A\n- B\n- two"],
    ["- one\n\n  more\n- two", "more", "- one\n\n  more\n\n- A\n\n- B\n\n- two"],
    ["- one\n\n  more\n- two", "mo", "- one\n\n  mo\n\n- A\n\n- B\n\n- re\n\n- two"],
  ])("list lines pasted in %j after %j go between items, and undo gives it back", (source, at, out) => {
    open(`${source}\n`, at);
    const before = md();
    paste("- A\n- B");
    expect(md()).toBe(out);
    for (const word of ["one", "two", "A", "B"]) expect(editor.state.doc.textContent).toContain(word);
    back();
    back();
    expect(md()).toBe(before);
  });

  it("the text of a link that goes somewhere else keeps its address and style", () => {
    open();
    paste("https://example.com", '<a href="https://example.com/real"><b>https://example.com</b></a>');
    expect(md()).toBe("[**https://example.com**](https://example.com/real)");
    back();
    expect(editor.getJSON().content).toMatchObject([{ type: "paragraph", content: [{ type: "text", text: "https://example.com" }] }]);
    expect(md()).not.toMatch(/real|\*/);
    back();
    expect(md()).toBe("");
    editor.destroy();
    open();
    paste("https://example.com", '<a href="https://example.com/">Example</a>');
    expect(md()).toBe("<https://example.com>");
  });

  it("the first undo gives the clipboard's text, not its HTML's", () => {
    open();
    paste("# Heading\n\n    indented line", "<div># Heading</div><div>indented line</div>");
    expect(md()).toContain("# Heading\n\n");
    back();
    expect(editor.state.doc.textBetween(0, editor.state.doc.content.size, "\n")).toBe("# Heading\n\n    indented line");
  });

  it("a code editor's copy goes in as its plain text, tabs and all, and so does the first undo", () => {
    open();
    paste("\tlet x = 0;", VSCODE('<span style="font-weight:bold">&nbsp;&nbsp;&nbsp;&nbsp;let</span> x = 0;'));
    expect(editor.state.doc.textContent).toBe("\tlet x = 0;");
    editor.destroy();
    open();
    paste("# T\n\n\t- a", VSCODE('<span style="font-weight:bold"># T</span></div><br><div>&nbsp;&nbsp;- a'));
    expect(md()).toMatch(/^# T/);
    back();
    expect(editor.state.doc.textContent).toBe("# T\t- a");
  });

  const CHECKLIST = '<ul><li><input type="checkbox" checked> A</li><li><input type="checkbox"> B</li></ul>';
  it.each([
    [0, "- [x] A\n- [ ] B\n- [ ] onetwo"],
    [3, "- [ ] one\n- [x] A\n- [ ] B\n- [ ] two"],
    [6, "- [ ] onetwo\n- [x] A\n- [ ] B"],
  ])("a checklist from a web page keeps its ticks in another one, at %i", (offset, out) => {
    open("- [ ] onetwo\n", "onetwo");
    editor.commands.setTextSelection(editor.state.selection.from - 6 + offset);
    paste("A\nB", CHECKLIST);
    expect(md()).toBe(out);
    back();
    expect(md()).toBe("- [ ] onetwo");
  });

  it("one plain item from a web page goes in the line, as text does", () => {
    open("- onetwo\n", "one");
    paste("x", "<ul><li>x</li></ul>");
    expect(md()).toBe("- onextwo");
  });

  it("a selection that is only partly code is not code: a cell keeps one line, rich text its styles", () => {
    open("| a `b` c | d | e |\n| --- | --- | --- |\n| f | g | h |\n");
    editor.commands.setTextSelection({ from: 3, to: 8 });
    paste("Alpha\nBeta", "<p><b>Alpha</b></p><p>Beta</p>");
    expect(md()).toBe("| **Alpha** Beta | d | e |\n| --- | --- | --- |\n| f | g | h |");
    editor.destroy();
    open("`code` tail\n", "co");
    editor.commands.setTextSelection({ from: 3, to: 8 });
    paste("Alpha\nBeta", "<p><b>Alpha</b></p><p><i>Beta</i></p>");
    expect(md()).toBe("`co`**Alpha**\n\n*Beta*il");
  });

  it("a link's real address wins over a selection too", () => {
    open("see this now\n", "this");
    select("this");
    paste("https://example.com", '<a href="https://example.com/real">https://example.com</a>');
    expect(md()).toBe("see [this](https://example.com/real) now");
    back();
    expect(editor.state.doc.textContent).toBe("see https://example.com now");
  });

  it.each(["`x\n    • keep` y **z**", "text\n    • keep **z**"])("a bullet that makes no list line stays: %j", (text) => {
    open();
    paste(text);
    expect(editor.state.doc.textContent).toContain("• keep");
  });

  it("a text the reader can't take goes in as it is", () => {
    open();
    paste("```\n" + "` ".repeat(135_000) + "\n```");
    expect(editor.state.doc.firstChild!.type.name).toBe("code");
    editor.destroy();
    open();
    paste("> ".repeat(20_000) + "deep");
    expect(editor.state.doc.textContent).toContain("deep");
  });

  it("very long blanks paste without a freeze", () => {
    for (const [text, html, cell] of [["**A**" + " ".repeat(100_000) + "B", "", false], ["A B", `<b>A${"&nbsp;".repeat(100_000)}B</b>`, true]] as const) {
      open(cell ? "| ab |\n| --- |\n| c |\n" : "", ...(cell ? ["a"] : []));
      const started = performance.now();
      paste(text, html);
      expect(performance.now() - started).toBeLessThan(1500);
      expect(editor.state.doc.textContent).toContain("A");
      editor.destroy();
    }
  });

  it.each([
    ["# Before\n\nAfter", "Before", 2, "After", 4, "# Be\n\n- one\n- two\n\nr"],
    ["After\n\n# Before", "After", 4, "Before", 2, "Afte\n\n- one\n- two\n\n# fore"],
    ["# Before\n\n- After", "Before", 2, "After", 4, "# Be\n\n- one\n- two\n\n* r"],
    ["- Before\n- After", "Before", 2, "After", 4, "- Be\n- one\n- two\n- r"],
    ["- Before\n- After", "Before", 0, "After", 5, "- one\n- two"],
    ["- Before\n- mid\n- After\n  - in", "Before", 0, "After", 4, "- one\n- two\n- r\n  - in"],
    ["- Before\n  - After", "Before", 2, "After", 4, "- Be\n- one\n- two\n- r"],
  ])("a list pasted over parts of two blocks in %j leaves the rest the kind it is", (source, a, i, b, j, out) => {
    open(source);
    const at: number[] = [];
    editor.state.doc.descendants((n, p) => void (n.text === a ? (at[0] = p + i) : n.text === b && (at[1] = p + j)));
    editor.commands.setTextSelection({ from: at[0]!, to: at[1]! });
    paste("- one\n- two");
    expect(md()).toBe(out);
    back();
    back();
    expect(md()).toBe(source);
  });

  it("a checklist pasted over parts of two to-dos: each keeps its own tick", () => {
    open("- [ ] Prepare plan\n- [x] Send invoice");
    const at: number[] = [];
    editor.state.doc.descendants((n, p) => void (n.isText && at.push(p)));
    editor.commands.setTextSelection({ from: at[0]! + 4, to: at[1]! + 5 });
    paste("- [x] one\n- [ ] two");
    expect(md()).toBe("- [ ] Prep\n- [x] one\n- [ ] two\n- [x] invoice");
  });

  it("a web page's checklist pasted over parts of two to-dos: each keeps its own tick", () => {
    open("- [ ] Prepare plan\n- [x] Send invoice");
    const at: number[] = [];
    editor.state.doc.descendants((n, p) => void (n.isText && at.push(p)));
    editor.commands.setTextSelection({ from: at[0]! + 4, to: at[1]! + 5 });
    paste("one\ntwo", '<ul><li><input type="checkbox" checked> one</li><li><input type="checkbox"> two</li></ul>');
    expect(md()).toBe("- [ ] Prep\n- [x] one\n- [ ] two\n- [x] invoice");
  });

  const reopened = () => markdownToDoc(md()).doc.content;
  const types = (n: { type?: string; attrs?: Record<string, unknown> | undefined; text?: string; content?: object[] }): unknown => n.text ?? [n.type, n.attrs?.["checked"], ...(n.content ?? []).map((c) => types(c))];
  it.each(["- milk\n- eggs", "• milk\n• eggs", "1. one\n2. two", "# Head\n\ntext", "> quote", "| a | b |\n| - | - |\n| 1 | 2 |", "```js\na\n\nb\n```"])("%j pasted into an empty to-do reopens as it was shown", (text) => {
    open("- [ ] Call Mum\n- [ ] x");
    editor.commands.deleteRange({ from: editor.state.selection.from - 1, to: editor.state.selection.from });
    paste(text);
    const item = editor.state.doc.firstChild!.lastChild!;
    expect(item.type.name).toBe("taskItem");
    expect(item.childCount).toBeGreaterThan(1);
    expect(reopened()!.map(types)).toEqual((editor.getJSON().content ?? []).map(types));
    back();
    back();
    expect(editor.state.doc.textContent).toBe("Call Mum");
  });

  it.each([
    ["- [x] A\n- [ ] B", ""],
    ["A\nB", '<ul><li><input type="checkbox" checked> A</li><li><input type="checkbox"> B</li></ul>'],
  ])("%j pasted over to-dos: the last one's own to-do stays one, tick and all", (text, html) => {
    open("- [ ] Call Mum\n- [ ] Trip\n  - [x] Book room");
    const at: number[] = [];
    editor.state.doc.descendants((n, p) => void (n.isText && at.push(p)));
    editor.commands.setTextSelection({ from: at[0]!, to: at[1]! + 4 });
    paste(text, html);
    expect(JSON.stringify(reopened()!.map(types))).toContain('["taskItem",true,["paragraph",null,"Book room"]]');
    expect(reopened()!.map(types)).toEqual((editor.getJSON().content ?? []).map(types));
  });

  it.each([
    "class A:\n    def __init__(self, *args, **kwargs):\n        # keep it\n        self.x = x",
    "def __init__(self):",
    "__all__ = ['a']",
    'if __name__ == "__main__":\n    main()',
    "# Load the data\nimport pandas as pd\n\n# Read it\ndf = pd.read_csv('a.csv')\nprint(df)",
    "from os import path\n# where\nroot = path.join('a', 'b')",
    "/**\n * Adds.\n * - fast\n */\nfunction add(a, b) {\n  return a + b;\n}",
    "#!/bin/sh\n# Install\nset -e\necho hi",
  ])("%j is code, and stays as it was copied", (text) => {
    open();
    paste(text);
    // The editor's own paste of text leaves out blank lines.
    const lines = text.replace(/\n+/g, "\n");
    expect(editor.state.doc.textBetween(0, editor.state.doc.content.size, "\n")).toBe(lines);
    const again = editor.schema.nodeFromJSON(markdownToDoc(md()).doc);
    expect(again.textBetween(0, again.content.size, "\n")).toBe(lines);
  });

  it.each([
    "# Notes\n\nimport the data first, then:\n\n- clean it\n- save it",
    "for example:\n- one\n- two",
    "# Setup\n\nRun `import os` and **save**.\n\n1. from the menu\n2. return to Home",
    "# Class plan\n\nclass starts at 9:\n\n- maths\n- art",
    "# Python\n\n```python\ndef __init__(self):\n    pass\n```",
    "x = 5 and y = 6\n\n**So** 11",
    "Python magic methods:\n\n- `__init__()` runs first\n- `__str__()` gives text",
    "The `__init__()` method is **called** first.",
  ])("%j is no code", (text) => {
    open();
    expect(markdownSlice(text, editor.schema)).not.toBeNull();
  });

  it("sums and comparisons in pasted Markdown stay what they are", () => {
    for (const sum of ["2*3*4 = 24", "2**3**4", "(a+b)*c*d", "x==y==z", "a***b***c", "2*3*4*5*6"]) {
      open();
      paste(`**Calculation**\n\n${sum}\n\nand *this* \`2*3*4\` ==too==, ไทย**หนา**ต่อ`);
      expect(editor.state.doc.child(1).textContent).toBe(sum);
      expect(md()).toContain("and *this* `2*3*4` ==too==, ไทย**หนา**ต่อ");
      editor.destroy();
    }
  });

  it("sums in a page link, a formula, code or a footnote are not touched", () => {
    for (const text of ["[[Formula 2*3*4]]", "[[Ticket|x==y==z]]", "![[2*3*4]]", "$$2*3*4 + x==y==z$$", "$$\na*b*c\n$$", "`a*b*c`", "[a][2*3*4]\n\n[2*3*4]: https://a.example", "y[^1]\n\n[^1]: a*b*c"]) {
      open();
      paste(`**T**\n\n${text}`);
      expect(md()).toBe(`**T**\n\n${text}`);
      editor.destroy();
    }
  });

  it("a link to another app's address stays as it was written", () => {
    open();
    paste("# T\n\nUse [my **backup**](obsidian://open?vault=notes) or <obsidian://x>, [page](Other.md).");
    expect(editor.state.doc.child(1).textContent).toBe("Use [my backup](obsidian://open?vault=notes) or obsidian://x, page.");
    const saved = markdownToDoc(md()).doc;
    expect(editor.schema.nodeFromJSON(saved).child(1).textContent).toBe(editor.state.doc.child(1).textContent);
  });

  it("an address with two styles of its own is linked whole, and a long run of `*` takes no time", () => {
    open();
    paste("# T\n\nhttps://a.example/?q=*a*&r=*b* end");
    expect(editor.state.doc.child(1).firstChild!.text).toBe("https://a.example/?q=*a*&r=*b*");
    const started = performance.now();
    findUrls(`https://a.example/${"a".repeat(30_000)}${"*".repeat(30_000)}`);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("an address in pasted Markdown keeps its `*` and `==`", () => {
    for (const url of ["https://a.example/?q=x==y==z", "https://a.example/a*b*c", "https://a.example/?q=*urgent*&p=2"]) {
      for (const [before, after] of [["", ""], ["<", ">"], ["[t](", ")"]]) {
        open();
        paste(`**T**\n\n${before}${url}${after}`);
        const hrefs: string[] = [];
        editor.state.doc.descendants((n) => void n.marks.forEach((m) => m.type.name === "link" && hrefs.push(String(m.attrs["href"]))));
        expect(hrefs).toEqual([url]);
        editor.destroy();
      }
    }
  });

  it("a paste over parts of two header cells keeps the cells below", () => {
    open("| left | right | keep |\n| --- | --- | --- |\n| next | final | bottom |\n", "le");
    const from = editor.state.selection.from;
    editor.state.doc.descendants((n, p) => void (n.text === "right" && editor.commands.setTextSelection({ from, to: p + 2 })));
    paste("**Alpha**");
    for (const word of ["Alpha", "keep", "next", "final", "bottom"]) expect(md()).toContain(word);
    expect(markdownToDoc(md()).doc.content![0]!.type).toBe("table");
  });

  it("a long text pastes without a freeze", () => {
    open();
    const started = performance.now();
    paste("# Log\n\n" + "- a line with **words** in it\n".repeat(3000));
    expect(performance.now() - started).toBeLessThan(5000);
    expect(md().split("\n").length).toBe(3002);
  });
});
