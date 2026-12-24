// @vitest-environment jsdom
// `#tags` show as pills, by the index's rules; the page's text does not change (ADR-0069).
import { Editor } from "@tiptap/core";
import { afterEach, expect, it } from "vitest";
import { docToMarkdown, markdownToDoc } from "@thoth/editor";
import { createEditorContext } from "../src/editor/context.ts";
import { createEditorExtensions } from "../src/editor/extensions.ts";

const ctx = createEditorContext({ lookup: () => ({ resolve: () => ({ state: "unresolved" }) }) as never, suggester: () => ({}) as never, openPage: () => {} } as never);
let editor: Editor;
afterEach(() => editor?.destroy());
const open = (md: string) => (editor = new Editor({ element: document.createElement("div"), extensions: createEditorExtensions(ctx), content: markdownToDoc(md).doc }));
const pills = () => [...editor.view.dom.querySelectorAll(".tag-pill")].map((el) => el.textContent);

it("marks tags in text, headings, lists and tables, whole Thai words too, and nothing else", () => {
  const md = "# Plan #work\n\nDo #a/b-c, (#next) and #งานที่บ้าน. **#bo**ld\n\n- #item\n\n| #cell |\n| --- |\n| x |\n\nNot #1, a#b, https://a.example/#top, http://localhost/?a=#one, [t#x](https://b.example), `#code` or [[Page#part]].\n\n```\n#fence\n```\n";
  open(md);
  expect(pills()).toEqual(["#work", "#a/b-c", "#next", "#งานที่บ้าน", "#bo", "#item", "#cell"]);
  expect(docToMarkdown(editor.getJSON())).toBe(md);
});

it("a very long paragraph full of tags and addresses keeps up with typing", () => {
  open(`${"https://example.test/#frag #work ".repeat(6000)}end\n`);
  const started = performance.now();
  editor.commands.insertContentAt(editor.state.doc.content.size - 1, "x", { updateSelection: false });
  expect(performance.now() - started).toBeLessThan(1000);
  expect(pills()).toHaveLength(6000);
});

it("follows typing, in one block at a time", () => {
  open("a #wor\n\nb #two\n");
  editor.commands.insertContentAt(7, "k");
  expect(pills()).toEqual(["#work", "#two"]);
  editor.commands.insertContentAt(3, "x");
  expect(pills()).toEqual(["#two"]);
});
