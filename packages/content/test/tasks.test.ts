import { describe, expect, it } from "vitest";
import { parsePage, parsePageTree, parseTasks, taskChecks } from "../src/index.ts";

const at = (s: string, sub: string) => s.indexOf(sub);

describe("parseTasks", () => {
  it("finds tasks in a mixed list, not the plain bullets", () => {
    const src = "- a\n- [ ] b\n  - [x] c\n- d\n";
    const tasks = parseTasks(src);
    expect(tasks).toHaveLength(2);
    expect(tasks[0]).toMatchObject({ text: "b", done: false, line: 2, check: at(src, "[ ]") + 1 });
    expect(tasks[1]).toMatchObject({ text: "c", done: true, line: 3, check: at(src, "[x]") + 1 });
  });

  it("reads ordered, * and + markers", () => {
    expect(parseTasks("1. [ ] one\n* [X] two\n+ [ ] three\n").map((t) => t.done)).toEqual([false, true, false]);
  });

  it("never counts tasks in code, HTML, comments or front matter", () => {
    for (const src of ["```\n- [ ] x\n```\n", "    - [ ] x\n", "<div>\n- [ ] x\n</div>\n", "<!--\n- [ ] x\n-->\n", '---\nt: "- [ ] x"\n---\n']) {
      expect(parseTasks(src), src).toEqual([]);
    }
    const fm = '---\nt: "- [ ] x"\n---\n- [ ] real\n';
    const [task] = parseTasks(fm);
    expect(task).toMatchObject({ text: "real", check: at(fm, "- [ ] real") + 3, line: 4 });
  });

  it("counts tasks in a blockquote and a callout", () => {
    const quote = "> - [ ] q\n";
    expect(parseTasks(quote)).toMatchObject([{ text: "q", check: at(quote, "[ ]") + 1 }]);
    const callout = "> [!note]\n> - [ ] c\n";
    const [task] = parseTasks(callout);
    expect(task).toMatchObject({ text: "c", check: at(callout, "[ ]") + 1 });
    expect(callout[task!.check]).toBe(" ");
  });

  it("reads every due form", () => {
    for (const marker of ["📅 2026-12-20", "📅️ 2026-12-20", "📆 2026-12-20", "🗓 2026-12-20", "🗓️ 2026-12-20", "[due:: 2026-12-20]", "(due:: 2026-12-20)"]) {
      const src = `- [ ] Pay rent ${marker}\n`;
      const [task] = parseTasks(src);
      expect(task, marker).toMatchObject({ due: "2026-12-20", dueFixed: false, text: "Pay rent" });
      expect(src.slice(task!.dueMarker!.date, task!.dueMarker!.date + 10)).toBe("2026-12-20");
      expect(src.slice(task!.dueMarker!.start, task!.dueMarker!.end)).toBe(marker);
    }
  });

  it("ignores markers in code, links, wikilinks, comments and after a backslash", () => {
    for (const rest of ["`📅 2026-12-20`", "[x](📅 2026-12-20)", "[[📅 2026-12-20]]", "\\📅 2026-12-20", "%%📅 2026-12-20%%"]) {
      const [task] = parseTasks(`- [ ] Pay ${rest}\n`);
      expect(task, rest).toMatchObject({ due: null, dueFixed: false, dueMarker: null });
    }
  });

  it("two markers or a bad date: no date, and the date is fixed", () => {
    for (const rest of ["📅 2026-12-20 [due:: 2026-12-21]", "📅 2026-02-30", "📅 2026-13-01"]) {
      const [task] = parseTasks(`- [ ] Pay ${rest}\n`);
      expect(task, rest).toMatchObject({ due: null, dueFixed: true, dueMarker: null });
    }
  });

  it("reads repeats", () => {
    for (const rest of ["🔁 every week", "[repeat:: every week]", "(repeat:: every week)"]) {
      expect(parseTasks(`- [ ] Water plants ${rest}\n`)[0]!.repeats, rest).toBe(true);
    }
    expect(parseTasks("- [ ] Once\n")[0]!.repeats).toBe(false);
  });

  it("puts a new date at the line's end, before trailing spaces and the line break", () => {
    const src = "- [ ] Do it  \r\n";
    expect(parseTasks(src)[0]!.dateAt).toBe(at(src, "  \r\n"));
    const last = "- [ ] Do it";
    expect(parseTasks(last)[0]!.dateAt).toBe(last.length);
  });

  it("puts a new date before ❌, ✅ or a trailing ^id", () => {
    const done = "- [ ] Do ⏳ 2026-12-01 ✅ 2026-12-02 ^ab12\n";
    expect(done.slice(parseTasks(done)[0]!.dateAt).startsWith("✅")).toBe(true);
    const cancelled = "- [ ] Do 🔁 every day ❌ 2026-12-02\n";
    expect(cancelled.slice(parseTasks(cancelled)[0]!.dateAt).startsWith("❌")).toBe(true);
    const anchored = "- [ ] Do it ^ab12\n";
    expect(parseTasks(anchored)[0]!.dateAt).toBe(at(anchored, " ^ab12"));
  });

  it("cleans the text for display", () => {
    const [task] = parseTasks("- [ ] Call [[People/Mali|Mali]] about [the plan](Plan.md) 📅 2026-12-20\n");
    expect(task!.text).toBe("Call Mali about the plan");
    expect(parseTasks("- [ ] See [[Plan]]\n")[0]!.text).toBe("See Plan");
  });

  it("records the nearest heading above", () => {
    expect(parseTasks("- [ ] w\n# A\n- [ ] x\n## B\n- [ ] y\n").map((t) => t.heading)).toEqual([null, "A", "B"]);
  });

  it("gets offsets and lines right with CRLF, mixed endings and no final newline", () => {
    const src = "# H\r\n- [ ] a\n- [ ] b\r\n- [ ] c";
    const tasks = parseTasks(src);
    expect(tasks.map((t) => t.line)).toEqual([2, 3, 4]);
    expect(tasks.map((t) => src[t.check - 1] + src[t.check]! + src[t.check + 1])).toEqual(["[ ]", "[ ]", "[ ]"]);
    expect(tasks.map((t) => t.text)).toEqual(["a", "b", "c"]);
  });

  it("counts offsets from the file's start, BOM included", () => {
    const src = "﻿- [ ] x";
    expect(parseTasks(src)[0]!.check).toBe(at(src, "[ ]") + 1);
  });

  it("keeps Thai text exactly, with an emoji before the date", () => {
    const src = "- [ ] ก่อนนี้ 🚀 ส่งงาน 📅 2026-12-20";
    const [task] = parseTasks(src);
    expect(src[task!.check]).toBe(" ");
    expect(task).toMatchObject({ text: "ก่อนนี้ 🚀 ส่งงาน", due: "2026-12-20" });
  });

  it("leaves out a to-do whose first line is empty, as Thoth writes it, and counts the one below", () => {
    const source = "- [ ] &#x20;\n  - [x] Book room\n";
    expect(parseTasks(source).map((t) => t.text)).toEqual(["Book room"]);
    expect(taskChecks(source)).toEqual([3, 18]);
  });

  it("leaves out tasks with no text (Review Focus 5)", () => {
    expect(parseTasks("- [ ]\n- [ ] 📅 2026-12-20\n- [ ]   \n")).toEqual([]);
  });
});

describe("parseTasks with the page's tree", () => {
  it("reads the same tasks from the tree parsePageTree gives, which gives parsePage's document", () => {
    const source = "\uFEFF---\ntitle: Plan\n---\n# Week\n\n- [ ] Call the bank 📅 2026-12-16\n  - [x] Nested\n\n```\n- [ ] not a task\n```\n";
    const { doc, tree } = parsePageTree("Plan.md", source);
    expect(doc).toEqual(parsePage("Plan.md", source));
    expect(parseTasks(source, { tree, bodyOffset: doc.bodyOffset })).toEqual(parseTasks(source));
    expect(parseTasks(source).map((t) => t.text)).toEqual(["Call the bank", "Nested"]);
  });
});
