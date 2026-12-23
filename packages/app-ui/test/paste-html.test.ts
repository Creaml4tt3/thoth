// @vitest-environment jsdom
// A paste from a web page keeps its bold, italic and checkboxes (ADR-0069).
import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";
import { docToMarkdown, markdownToDoc } from "@thoth/editor";
import { createEditorContext } from "../src/editor/context.ts";
import { createEditorExtensions } from "../src/editor/extensions.ts";

const ctx = createEditorContext({ lookup: () => ({}) as never, suggester: () => ({}) as never, openPage: () => {} } as never);
let editor: Editor;
afterEach(() => editor?.destroy());
const pasted = (html: string) => {
  editor = new Editor({ element: document.createElement("div"), extensions: createEditorExtensions(ctx), content: markdownToDoc("").doc });
  editor.view.pasteHTML(html, Object.assign(new Event("paste"), { clipboardData: { getData: (t: string) => (t === "text/html" ? html : "") } }) as unknown as ClipboardEvent);
  return docToMarkdown(editor.getJSON()).trimEnd();
};

describe("pasting from a web page", () => {
  it.each([
    ["<p>a <b>b</b> <i>c</i> <del>d</del></p>", "a **b** *c* ~~d~~"],
    ["<p>a <strong>b</strong> <em>c</em> <s>d</s></p>", "a **b** *c* ~~d~~"],
    ['<p>a <span style="font-weight:700">b</span> <span style="font-style:italic">c</span></p>', "a **b** *c*"],
    ['<p>a <span style="font-weight: 600; font-style: italic">b</span></p>', "a ***b***"],
    ['<p><span style="font-weight:400;font-style:normal">a</span></p>', "a"],
    ['<p><span data-color="red" style="font-weight:700">Name</span></p>', '<span data-color="red">**Name**</span>'],
    // Google Docs puts everything in a `<b>` that is not bold.
    ['<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><p dir="ltr"><span style="font-weight:400">a </span><span style="font-weight:700">b</span></p></b>', "a **b**"],
    ['<h2><span style="font-weight:700">Title</span></h2>', "## Title"],
    ['<p>Hi <b>there </b>you</p>', "Hi **there** you"],
    // A code editor's bold is its theme's; the text beside it has its own.
    ['<div style="white-space:pre">x <b>y</b> <span style="font-weight:700">z</span></div><p><span style="font-weight:700">text</span></p>', "x y z\n\n**text**"],
  ])("%s", (html, out) => {
    expect(pasted(html)).toBe(out);
  });

  it("checkboxes, as GitHub and others write them", () => {
    const github =
      '<ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" disabled> one <b>x</b></li>' +
      '<li class="task-list-item"><input type="checkbox" checked disabled> two<ul><li>deep</li></ul></li></ul>';
    expect(pasted(github)).toBe("- [ ] one **x**\n- [x] two\n  - deep");
    editor.destroy();
    expect(pasted('<ul><li><p><input type="checkbox" checked> a</p></li><li><label><input type="checkbox">b</label></li></ul>')).toBe("- [x] a\n- [ ] b");
    editor.destroy();
    expect(pasted("<ul><li>plain</li></ul>")).toBe("- plain");
    editor.destroy();
    expect(pasted('<ol start="5"><li><input type="checkbox" checked>yes</li><li>no</li></ol>')).toBe("5. [x] yes\n6. no");
    editor.destroy();
    expect(pasted('<ol start="3"><li>a</li><li>b</li></ol>')).toBe("3. a\n4. b");
    expect(editor.view.dom.querySelector("ol")!.getAttribute("start")).toBe("3");
  });

  it("a to-do copied in Thoth keeps its tick, and table cells still paste", () => {
    expect(pasted('<ul data-type="taskList" data-pm-slice="0 0 []"><li data-type="taskItem" data-checked="true"><p>done</p></li><li data-type="taskItem" data-checked="false"><p>open</p></li></ul>')).toBe("- [x] done\n- [ ] open");
    editor.destroy();
    expect(pasted("<table><tr><th>A</th></tr><tr><td><b>b</b></td></tr></table>")).toContain("| **b** |");
    editor.destroy();
    expect(pasted("<td><b>b</b></td><td>c</td>")).toContain("**b**");
  });
});
