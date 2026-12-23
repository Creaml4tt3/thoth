import type { JSONContent } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { TEXT_COLORS, docToMarkdown, markdownToDoc, stripSourceAttrs } from "../src/index.ts";
import { renderInline } from "../src/inline.ts";
import { canonical, pick, rng, roundTrip, semantic, textOf } from "./helpers.ts";

/** Text styles of ADR-0016 rule 1: highlight `==x==`, underline `<u>x</u>`, colour `<span data-color="NAME">x</span>`. */

const para = (...content: JSONContent[]): JSONContent => ({ type: "doc", content: [{ type: "paragraph", content }] });
const text = (t: string, ...marks: JSONContent["marks"] & object): JSONContent => ({ type: "text", text: t, ...(marks.length ? { marks } : {}) });
const write = (doc: JSONContent) => docToMarkdown(doc, { frontmatter: "" });
const inlineOf = (source: string) => semantic(source)[0]?.content ?? [];

describe("text styles", () => {
  it("reads the three styles as marks", () => {
    expect(inlineOf('a ==b== <u>c</u> <span data-color="red">d</span>\n')).toEqual([
      text("a "),
      text("b", { type: "highlight" }),
      text(" "),
      text("c", { type: "underline" }),
      text(" "),
      text("d", { type: "textColor", attrs: { color: "red" } }),
    ]);
  });

  it("writes every palette colour by name, never as CSS", () => {
    for (const color of TEXT_COLORS) {
      const md = write(para(text("x", { type: "textColor", attrs: { color } })));
      expect(md).toBe(`<span data-color="${color}">x</span>\n`);
      expect(inlineOf(md)).toEqual([text("x", { type: "textColor", attrs: { color } })]);
    }
  });

  it("code that is only partly bold, a link or coloured keeps all its text", () => {
    for (const mark of [{ type: "bold" }, { type: "link", attrs: { href: "https://a.example", title: null } }, { type: "textColor", attrs: { color: "red" } }]) {
      const doc = para(text("a ", { type: "inlineCode" }), text("b", mark, { type: "inlineCode" }), text(" c", { type: "inlineCode" }));
      const md = write(doc);
      expect(inlineOf(md).map((n) => n.text).join("")).toBe("a b c");
      expect(inlineOf(md)[1]!.marks!.map((m) => m.type)).toEqual([mark.type, "inlineCode"]);
    }
  });

  const table = (...content: JSONContent[]): JSONContent => {
    const cell = (type: string, inside: JSONContent[]) => ({ type, content: inside });
    return { type: "doc", content: [{ type: "table", attrs: { align: [] }, content: [{ type: "tableRow", content: [cell("tableHeader", content), cell("tableHeader", [text("other")])] }] }] };
  };

  it("a | in an address or a title does not end a table's cell", () => {
    const href = "https://a.example/x|y";
    const link = (label: string, title: string | null, ...more: { type: string }[]) => text(label, { type: "link", attrs: { href, title } }, ...more);
    const image = { type: "inlineImage", attrs: { src: "a|b.png", alt: "p|q", title: "t|u" } };
    for (const node of [link("b", null), link("b", "t|u"), link(href, null), link("b", null, { type: "inlineCode" }), image]) {
      const [read] = semantic(write(table(text("a "), node)));
      expect(read!.type).toBe("table");
      expect(read!.content![0]!.content![0]!.content![1]).toMatchObject(node);
    }
  });

  it("a picture or a line break in a selection made code stays; what has a text form is code", () => {
    const code = { type: "inlineCode" };
    const around = (node: JSONContent) => inlineOf(write(para(text("a", code), node, text("b", code))));
    for (const node of [{ type: "inlineImage", attrs: { src: "a.png", alt: "", title: null } }, { type: "hardBreak" }])
      for (const marks of [[code], [{ type: "bold" }, code]]) expect(around({ ...node, marks })).toMatchObject([text("a", code), node, text("b", code)]);
    expect(around({ type: "wikilink", attrs: { target: "Page", fragment: null, label: "Title" }, marks: [code] })).toEqual([text("a[[Page|Title]]b", code)]);
    expect(around({ type: "mention", attrs: { id: "u1", label: "Ada" }, marks: [code] })).toEqual([text("a@Adab", code)]);
  });

  it("HTML and a person's name made code change nothing beside them", () => {
    const code = { type: "inlineCode" };
    const raw = (source: string) => ({ type: "inlineRaw", attrs: { source }, marks: [code] });
    const read = semantic(write(para(text("a"), { type: "hardBreak", marks: [code] }, raw("<div>"), text(" after"))));
    expect(read).toHaveLength(1);
    expect(read[0]!.content).toEqual([text("a"), { type: "hardBreak" }, text("<div>", code), text(" after")]);
    expect(semantic(write(table(raw('<i data-x="a|b">'))))[0]!.type).toBe("table");
    const link = { type: "link", attrs: { href: "https://a.example", title: null } };
    expect(textOf({ type: "p", content: inlineOf(write(para({ type: "mention", attrs: { id: "u1", label: "Ada" }, marks: [link, code] }, text("&amp;")))) })).toBe("@Ada&amp;");
  });

  it("an address or a title that looks like it holds a character reference stays", () => {
    const attrs = { href: "https://a.example/?a&amp;|b\\&lt;", title: "t&amp;\\&lt;" };
    for (const doc of [para, table]) expect(JSON.stringify(semantic(write(doc(text("x", { type: "link", attrs })))))).toContain(JSON.stringify(attrs).slice(1, -1));
  });

  it("very long blanks and backslashes in a style are written at once", () => {
    const started = performance.now();
    for (const run of [" ", "\\"]) for (const end of ["", "b"]) write(para(text(`a${run.repeat(100_000)}${end}`, { type: "bold" }), text("c")));
    expect(performance.now() - started).toBeLessThan(8000);
  });

  it("a row with more cells than the header keeps them", () => {
    const row = (type: string, ...cells: string[]) => ({ type: "tableRow", content: cells.map((c) => ({ type, content: [text(c)] })) });
    const md = write({ type: "doc", content: [{ type: "table", attrs: { align: ["left"] }, content: [row("tableHeader", "a", "b"), row("tableCell", "1", "2", "3")] }] });
    expect(md).toBe("| a | b |  |\n| :-- | --- | --- |\n| 1 | 2 | 3 |\n");
    expect(semantic(md)[0]!.type).toBe("table");
  });

  it("a line break at the edge of a style stays a line break, and the style too", () => {
    const bold = { type: "bold" };
    const br = { type: "hardBreak" };
    expect(write(para(text("x", bold), { ...br, marks: [bold] }, text("y")))).toBe("**x**\\\ny\n");
    expect(write(para(text("x"), { ...br, marks: [bold] }, text("y", bold)))).toBe("x\\\n**y**\n");
    expect(inlineOf(write(para(text("x\\", bold), { ...br, marks: [bold] }, text("y"))))).toEqual([text("x\\", bold), br, text("y")]);
  });

  it("HTML after a line break stays in its paragraph, and the blocks below stay blocks", () => {
    const raw = (source: string) => ({ type: "inlineRaw", attrs: { source } });
    const heading = { type: "heading", attrs: { level: 1 }, content: [text("Still a heading")] };
    for (const source of ["<pre>", "<div>", "<!-- c -->", "<kbd>"]) for (const marks of [[], [{ type: "inlineCode" }], [{ type: "bold" }]]) {
      const inside = [text("x"), { type: "hardBreak", marks }, raw(source), text("hello")];
      const md = write({ type: "doc", content: [{ type: "paragraph", content: inside }, heading, { type: "paragraph", content: [text("note")] }] });
      const read = semantic(md);
      expect(read.map((n) => n.type), md).toEqual(["paragraph", "heading", "paragraph"]);
      expect(read[0]!.content, md).toMatchObject([text("x"), { type: "hardBreak" }, raw(source), text("hello")]);
    }
    expect(write(para(text("x"), { type: "hardBreak" }, raw("<kbd>")))).toBe("x\\\n<kbd>\n");
  });

  it("code of spaces around a hard space keeps them all", () => {
    expect(inlineOf(write(para(text("a"), text(" \u00a0 ", { type: "inlineCode" }), text("b"))))[1]!.text).toBe(" \u00a0 ");
  });

  it("no text is lost, whatever is code or styled", () => {
    const r = rng(7);
    const marks = [{ type: "inlineCode" }, { type: "bold" }, { type: "italic" }, { type: "strike" }, { type: "highlight" }, { type: "underline" }, { type: "textColor", attrs: { color: "red" } }, { type: "link", attrs: { href: "https://a.example/x|y", title: null } }];
    const plain = (n: JSONContent) => textOf(n).replace(/[*~=]/g, "");
    for (let i = 0; i < 3000; i++) {
      const parts = Array.from({ length: 1 + Math.floor(r() * 5) }, () => text(pick(r, ["a", "b c", "ไทย", "1", "x|y", " d ", "(e)", "`"]), ...marks.filter((m) => r() < (m.type === "inlineCode" ? 0.6 : 0.2))));
      const want = plain({ type: "p", content: parts });
      expect(plain({ type: "p", content: inlineOf(write(para(...parts))) }).trim(), JSON.stringify(parts)).toBe(want.trim());
      const [read] = semantic(write(table(...parts)));
      expect(read!.type, JSON.stringify(parts)).toBe("table");
      expect(plain(read!.content![0]!.content![0]!).trim(), JSON.stringify(parts)).toBe(want.trim());
    }
  });

  it("a style between letters whose edge is a symbol, code or a link stays a style", () => {
    const [bold, italic, strike, highlight] = ["bold", "italic", "strike", "highlight"].map((type) => ({ type }));
    for (const mark of [bold!, italic!, strike!, highlight!])
      for (const inside of [text("(หนา)", mark), text("หนา!", mark), text("“b”", mark), text("c", mark, { type: "inlineCode" }), text("(e)", mark, mark === bold ? italic! : bold!)]) {
        for (const [a, b] of [["ไทย", "ต่อ"], ["x", "y"], ["𝒳", "𝒴"], ["ที่", "่"]]) {
          const parts = [text(a!), inside, text(b!)];
          const read = inlineOf(write(para(...parts)));
          expect(read.map((n) => [n.text, (n.marks ?? []).map((m) => m.type).sort()]), JSON.stringify(parts)).toEqual(parts.map((n) => [n.text, (n.marks ?? []).map((m) => m.type).sort()]));
        }
      }
    expect(write(para(text("ไทย"), text("(หนา)", bold!), text("ต่อ")))).toBe("ไท&#xE22;**(หนา)**&#xE15;่อ\n");
    // Nothing is written that way where it isn't needed.
    expect(write(para(text("ไทย"), { type: "wikilink", attrs: { target: "Page", fragment: null, label: null }, marks: [bold!] }, text("ต่อ")))).toBe("ไทย**[[Page]]**ต่อ\n");
    expect(write(para(text("ไทย"), text("หนา", bold!), text("ต่อ ("), text("b", bold!), text(") "), text("(c)", bold!), text(", d")))).toBe("ไทย**หนา**ต่อ (**b**) **(c)**, d\n");
    expect(write(para(text("x"), text("b", bold!, italic!), text("y"), text("c", bold!, strike!), text("z")))).toBe("x***b***y**~~c~~**z\n");
    expect(inlineOf("x***b***y**~~c~~**z\n").map((n) => n.text)).toEqual(["x", "b", "y", "c", "z"]);
  });

  it("a symbol-edged style changes no address beside it, and no character that has no reference", () => {
    const [bold, highlight] = [{ type: "bold" }, { type: "highlight" }];
    const plain = (nodes: JSONContent[]) => nodes.map((n) => n.text).join("").replace(/[*=]/g, "");
    for (const mark of [bold, highlight])
      for (const [a, b] of [["https://example.com/a", ""], ["https://example.com/a", "tail"], ["ada@example.com", "tail"], ["see www.example.com/a", " b"], ["ada@example.com", ""], ["", "www.example.com/a"], ["x", "https://example.com/a"], ["", "ada@example.com"], ["x", "\u0085y"], ["x\u0085", "y"], ["x\uFDD0", "\uFFFFy"]]) {
        const parts = [text(a!), text("(b)", mark), text(b!)].filter((n) => n.text !== "");
        for (const doc of [para, table]) expect(plain((doc === para ? inlineOf : (md: string) => semantic(md)[0]!.content![0]!.content![0]!.content!)(write(doc(...parts)))), JSON.stringify(parts)).toBe(`${a}(b)${b}`);
      }
  });

  it("right after a link or a person's name, a symbol-edged style stays one", () => {
    const bold = { type: "bold" };
    for (const before of [text("เว็บ นี้", { type: "link", attrs: { href: "https://a.example/x", title: null } }), { type: "mention", attrs: { id: "u1", label: "Ada" } }])
      expect(inlineOf(write(para(before, text("ไทย"), text("(หนา)", bold), text("ต่อ")))).slice(1)).toEqual([text("ไทย"), text("(หนา)", bold), text("ต่อ")]);
  });

  it("very many symbol-edged styles after links in one paragraph are written at once", () => {
    const link = { type: "link", attrs: { href: "https://a.example/x", title: null } };
    const nodes = Array.from({ length: 2000 }, () => [text("เว็บ", link), text("ไทย"), text("(หนา)", { type: "bold" }), text("ต่อ ")]).flat();
    const started = performance.now();
    renderInline(nodes, { start: true, blockEscapes: true, flatten: false, cell: false });
    // About 30 ms; 1,800 when each piece looked through all the text before it.
    expect(performance.now() - started).toBeLessThan(800);
  });

  it("code with very many backticks is written", () => {
    const ticks = "` ".repeat(200_000);
    const node = { type: "code", attrs: { lang: null, meta: null }, content: [{ type: "text", text: ticks }] };
    expect(write({ type: "doc", content: [node] })).toBe(`\`\`\`\n${ticks}\n\`\`\`\n`);
  });

  it("drops a colour outside the palette instead of writing it", () => {
    expect(write(para(text("x", { type: "textColor", attrs: { color: "#ff0000" } })))).toBe("x\n");
  });

  it("keeps other spans and unknown colours as raw HTML", () => {
    const nodes = inlineOf('<span class="k">a</span> <span data-color="pink">b</span>\n');
    expect(nodes.filter((n) => n.type === "inlineRaw").map((n) => n.attrs?.["source"])).toEqual([
      '<span class="k">',
      "</span>",
      '<span data-color="pink">',
      "</span>",
    ]);
    expect(nodes.some((n) => n.marks?.some((m) => m.type === "textColor"))).toBe(false);
  });

  it("does not read `==` in code, around spaces, or escaped as a highlight", () => {
    for (const source of ["`==a==`\n", "a == b\n", "\\==a==\n", "a===b===\n"]) {
      expect(JSON.stringify(inlineOf(source)), source).not.toContain("highlight");
    }
  });

  it("round-trips untouched styled text byte for byte", () => {
    const sources = [
      "Mixed ==hi== and <U>upper tag</U> and <span data-color='blue'>quoted</span>.\n",
      "<span data-color=green>bare</span> and **==nested==** and ==**other**==\n",
      "a == b and ==unpaired\r\n\r\nnext <u>para</u>\r\n",
    ];
    for (const source of sources) expect(roundTrip(source), source).toBe(source);
  });

  it("serializes an edit to canonical Markdown that reads back the same", () => {
    const doc = para(
      text("plain "),
      text("both", { type: "bold" }, { type: "highlight" }),
      text(" "),
      text("blue under", { type: "underline" }, { type: "textColor", attrs: { color: "blue" } }),
      text(" a == b"),
    );
    const md = write(doc);
    expect(md).toBe('plain ==**both**== <span data-color="blue"><u>blue under</u></span> a \\== b\n');
    expect(stripSourceAttrs(markdownToDoc(md).doc).content?.[0]?.content).toEqual([
      text("plain "),
      text("both", { type: "highlight" }, { type: "bold" }),
      text(" "),
      text("blue under", { type: "textColor", attrs: { color: "blue" } }, { type: "underline" }),
      text(" a == b"),
    ]);
    expect(canonical(md)).toBe(md);
  });

  it("escapes `=` that touches a highlight so the run does not grow", () => {
    const md = write(para(text("=a=", { type: "highlight" })));
    expect(md).toBe("==\\=a\\===\n");
    expect(inlineOf(md)).toEqual([text("=a=", { type: "highlight" })]);
  });
});
