import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { docToMarkdown, markdownToDoc, stripSourceAttrs, thothSchema } from "../src/index.ts";
import { FIXTURES, GOLDEN, canonical, markdownFiles, read, roundTrip, semantic, typesIn } from "./helpers.ts";

const names = readdirSync(GOLDEN)
  .filter((f) => f.endsWith(".in.md"))
  .map((f) => f.replace(".in.md", ""));

describe("canonical goldens", () => {
  it("has a golden for every input", () => {
    expect(names.length).toBeGreaterThanOrEqual(10);
    for (const name of names) expect(readdirSync(GOLDEN)).toContain(`${name}.out.md`);
  });

  describe.each(names)("%s", (name) => {
    const input = read(`${GOLDEN}${name}.in.md`);
    const expected = read(`${GOLDEN}${name}.out.md`);

    it("serializes to the expected canonical form", () => {
      expect(canonical(input)).toBe(expected);
    });

    it("is idempotent", () => {
      expect(canonical(expected)).toBe(expected);
    });

    it("reparses to an equivalent document", () => {
      expect(semantic(expected)).toEqual(semantic(input));
    });

    it("keeps the canonical form with CRLF line endings", () => {
      const crlf = input.replace(/\r?\n/g, "\r\n");
      expect(canonical(crlf)).toBe(expected.replace(/\r?\n/g, "\r\n"));
    });

    it("produces documents that satisfy the schema", () => {
      const schema = thothSchema();
      expect(() => schema.nodeFromJSON(markdownToDoc(input).doc).check()).not.toThrow();
    });
  });

  it("covers every node and mark type of the schema", () => {
    const seen = new Set<string>();
    for (const name of names) typesIn(markdownToDoc(read(`${GOLDEN}${name}.in.md`)).doc, seen);
    const schema = thothSchema();
    const all = [...Object.keys(schema.nodes), ...Object.keys(schema.marks)];
    expect(all.filter((t) => !seen.has(t))).toEqual([]);
  });

  it.each(markdownFiles(FIXTURES))("canonicalizes fixture %s idempotently and equivalently", (file) => {
    const source = read(file);
    const once = canonical(source);
    expect(canonical(once)).toBe(once);
    expect(semantic(once)).toEqual(semantic(source));
  });
});

describe("a to-do with an empty first line", () => {
  const p = (text = "") => ({ type: "paragraph", ...(text ? { content: [{ type: "text", text }] } : {}) });
  const item = (checked: boolean, ...content: object[]) => ({ type: "taskItem", attrs: { checked }, content });
  const tasks = (...content: object[]) => ({ type: "taskList", attrs: { ordered: false, start: 1, tight: true }, content });
  const bullets = (ordered: boolean, start: number) => ({ type: "list", attrs: { ordered, start, tight: true }, content: [{ type: "listItem", content: [p("milk")] }, { type: "listItem", content: [p("eggs")] }] });
  it.each([
    ["to-dos", tasks(item(true, p("Book room"))), "- [ ] &#x20;\n  - [x] Book room"],
    ["a list", bullets(false, 1), "- [ ] &#x20;\n  - milk\n  - eggs"],
    ["a numbered list from 3", bullets(true, 3), "- [ ] &#x20;\n\n  3. milk\n  4. eggs"],
    ["a heading", { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Head" }] }, "- [ ] &#x20;\n\n  # Head"],
    ["code", { type: "code", attrs: { lang: "js" }, content: [{ type: "text", text: "a\n\nb" }] }, "- [ ] &#x20;\n  ```js\n  a\n\n  b\n  ```"],
    ["text", p("below"), "- [ ] &#x20;\n\n  below"],
  ])("keeps %s below it", (_name, below, md) => {
    const doc = { type: "doc", content: [tasks(item(false, p(), below))] };
    expect(docToMarkdown(doc).trimEnd()).toBe(md);
    const again = markdownToDoc(md).doc.content![0]!.content![0]!;
    expect(again.type).toBe("taskItem");
    expect(again.content![0]).toEqual({ type: "paragraph" });
    expect(again.content![1]!.type).toBe((below as { type: string }).type);
    expect(docToMarkdown(stripSourceAttrs(markdownToDoc(md).doc)).trimEnd()).toBe(md);
  });

  it.each([
    ["bullet", false, "- a\n\n  -\n  - c\n\n- b"],
    ["number", true, "- a\n\n  1.\n  2. c\n\n- b"],
  ])("an empty first %s under an item stays one, and the item is no heading", (_name, ordered, md) => {
    const li = (...content: object[]) => ({ type: "listItem", content });
    const list = (o: boolean, ...content: object[]) => ({ type: "list", attrs: { ordered: o, start: 1, tight: true }, content });
    const doc = { type: "doc", content: [list(false, li(p("a"), list(ordered, li(p()), li(p("c")))), li(p("b")))] };
    expect(docToMarkdown(doc).trimEnd()).toBe(md);
    const again = semantic(md)[0]!.content![0]!.content!;
    expect(again.map((n) => n.type)).toEqual(["paragraph", "list"]);
    expect(again[1]!.content).toHaveLength(2);
    expect(roundTrip(md)).toBe(md);
  });

  it.each(["- [ ] ![[Page]]", "- [x] ![a](b.png)"])("%s stays on the box's line", (md) => {
    expect(canonical(md)).toBe(`${md}\n`);
  });
});
