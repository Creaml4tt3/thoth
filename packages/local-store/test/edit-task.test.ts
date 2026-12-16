import { mkdir, mkdtemp, readFile, rename, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sha256Hex } from "@thoth/domain";
import { decodeText, encodeText, parseTasks } from "@thoth/content";
import { applyTaskChange, editTaskLine, type TaskChange, type Vault } from "../src/index.ts";
import { openNodeVault } from "../src/node/index.ts";

/** The change touched only `[from, from + removed)` in `before`, replaced by `inserted`. */
function expectOnly(before: string, after: string, from: number, removed: number, inserted: string) {
  expect(after.slice(0, from)).toBe(before.slice(0, from));
  expect(after.slice(from, from + inserted.length)).toBe(inserted);
  expect(after.slice(from + inserted.length)).toBe(before.slice(from + removed));
}

const checkOf = (src: string, text: string) => parseTasks(src).find((t) => t.text === text)!.check;
const change = (src: string, text: string, c: TaskChange) => applyTaskChange(src, checkOf(src, text), c);

describe("applyTaskChange", () => {
  it("ticks and unticks one character in mixed and nested lists", () => {
    const src = "- a\n- [ ] b\n  - [ ] c\n";
    const ticked = change(src, "c", { done: true })!;
    expectOnly(src, ticked, checkOf(src, "c"), 1, "x");
    expect(applyTaskChange(ticked, checkOf(src, "c"), { done: false })).toBe(src);
  });

  it("keeps CRLF, mixed endings, no final newline and the BOM byte for byte", () => {
    const src = "﻿# H\r\n- [ ] a\n- [ ] b\r\n- [ ] c";
    const bytes = encodeText(src);
    const source = decodeText(bytes).text;
    for (const t of ["a", "b", "c"]) {
      const next = change(source, t, { done: true })!;
      const out = encodeText(next);
      expect(out.length).toBe(bytes.length);
      expect([...out].filter((b, i) => b !== bytes[i])).toHaveLength(1);
    }
  });

  it("keeps Thai with combining marks and an emoji before the span", () => {
    const src = "- [ ] ก่อนนี้ 🚀 ส่งงาน 📅 2026-12-20\n";
    const next = change(src, "ก่อนนี้ 🚀 ส่งงาน", { due: "2026-12-24" })!;
    expectOnly(src, next, src.indexOf("2026-12-20"), 10, "2026-12-24");
  });

  it("changes a date in its own form, with or without VS16", () => {
    for (const marker of ["📅 ", "📅️ ", "📆 ", "🗓 ", "[due:: ", "(due:: "]) {
      const close = marker.startsWith("[") ? "]" : marker.startsWith("(") ? ")" : "";
      const src = `- [ ] Pay ${marker}2026-12-20${close}\n`;
      const next = change(src, "Pay", { due: "2026-12-24" })!;
      expect(next, marker).toBe(`- [ ] Pay ${marker}2026-12-24${close}\n`);
    }
  });

  it("inserts a new date in Obsidian Tasks' order", () => {
    expect(change("- [ ] Do it\n", "Do it", { due: "2026-12-24" })).toBe("- [ ] Do it 📅 2026-12-24\n");
    expect(change("- [ ] Do it  \r\n", "Do it", { due: "2026-12-24" })).toBe("- [ ] Do it 📅 2026-12-24  \r\n");
    expect(change("- [ ] Do it", "Do it", { due: "2026-12-24" })).toBe("- [ ] Do it 📅 2026-12-24");
    expect(change("- [ ] Do ⏳ 2026-12-01 🔁 every day ✅ 2026-12-02 ^ab12\n", "Do ⏳ 2026-12-01 🔁 every day ✅ 2026-12-02 ^ab12", { due: "2026-12-24" })).toBe(
      "- [ ] Do ⏳ 2026-12-01 🔁 every day 📅 2026-12-24 ✅ 2026-12-02 ^ab12\n",
    );
    expect(change("- [ ] Do it ^ab12\n", "Do it ^ab12", { due: "2026-12-24" })).toBe("- [ ] Do it 📅 2026-12-24 ^ab12\n");
    expect(change("- [ ] Do it❌ 2026-12-02\n", "Do it❌ 2026-12-02", { due: "2026-12-24" })).toBe("- [ ] Do it 📅 2026-12-24 ❌ 2026-12-02\n");
  });

  it("a ✅ or ❌ inside a link's address or a code span, or not a done/cancelled date, is text: the date goes at the end", () => {
    const at = (src: string) => applyTaskChange(src, parseTasks(src)[0]!.check, { due: "2026-12-24" })!;
    for (const src of ["- [ ] [Review](https://example.org/✅)\n", "- [ ] Review `✅ ok`\n", "- [ ] Ship ✅ when green\n"]) {
      const next = at(src);
      expect(next).toBe(src.replace("\n", " 📅 2026-12-24\n"));
      expect(parseTasks(next)[0]!.due).toBe("2026-12-24");
    }
  });

  it("CR-only line endings: each task has its own line, and a date goes on its own line", () => {
    const src = "- [ ] First\r- [ ] Second\r";
    expect(parseTasks(src).map((t) => [t.line, t.text])).toEqual([
      [1, "First"],
      [2, "Second"],
    ]);
    expect(change(src, "First", { due: "2026-12-24" })).toBe("- [ ] First 📅 2026-12-24\r- [ ] Second\r");
    expect(parseTasks("---\nt: 1\n---\r\n- [ ] A\r\n\r\n- [ ] B\n").map((t) => t.line)).toEqual([4, 6]);
  });

  it("removes a date and the one space before it", () => {
    expect(change("- [ ] Pay 📅 2026-12-20 ✅ 2026-12-21\n", "Pay ✅ 2026-12-21", { due: null })).toBe("- [ ] Pay ✅ 2026-12-21\n");
    expect(change("- [ ] Pay [due:: 2026-12-20]\n", "Pay", { due: null })).toBe("- [ ] Pay\n");
  });

  it("refuses what the list may not do", () => {
    const repeat = "- [ ] Water 🔁 every week 📅 2026-12-20\n";
    expect(change(repeat, "Water 🔁 every week", { done: true })).toBeNull();
    expect(change(repeat, "Water 🔁 every week", { due: "2026-12-24" })).toBe("- [ ] Water 🔁 every week 📅 2026-12-24\n");
    const fixed = "- [ ] Pay 📅 2026-02-30\n";
    expect(change(fixed, "Pay 📅 2026-02-30", { due: "2026-12-24" })).toBeNull();
    expect(applyTaskChange("- [ ] a\n", 0, { done: true })).toBeNull();
  });
});

describe("editTaskLine", () => {
  let root: string;
  let vault: Vault;
  const put = async (path: string, content: string | Uint8Array) => {
    await mkdir(join(root, path, ".."), { recursive: true });
    await writeFile(join(root, path), content);
  };
  const rowOf = async (text: string) => (await vault.listTasks({ today: "2026-12-16", limit: 50 })).rows.find((r) => r.text === text)!;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "thoth-edit-task-"));
    await put("Tasks.md", "- [ ] Same\n- [ ] Same\n- [ ] Pay 📅 2026-12-20\n");
    ({ vault } = await openNodeVault(root));
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await vault.close();
    await rm(root, { recursive: true, force: true });
  });

  it("a tick reaches the file, and returns the file's new hash", async () => {
    const row = await rowOf("Pay");
    const result = await editTaskLine(vault, row, { done: true });
    const bytes = await readFile(join(root, "Tasks.md"));
    expect(bytes.toString("utf8")).toBe("- [ ] Same\n- [ ] Same\n- [x] Pay 📅 2026-12-20\n");
    expect(result).toEqual({ hash: sha256Hex(new Uint8Array(bytes)) });
  });

  it("two identical tasks, the first deleted: the survivor is never ticked", async () => {
    const rows = (await vault.listTasks({ today: "2026-12-16", limit: 50 })).rows.filter((r) => r.text === "Same");
    await writeFile(join(root, "Tasks.md"), "- [ ] Same\n- [ ] Pay 📅 2026-12-20\n");
    expect(await editTaskLine(vault, rows[1]!, { done: true })).toBe("changed");
    expect(await readFile(join(root, "Tasks.md"), "utf8")).toBe("- [ ] Same\n- [ ] Pay 📅 2026-12-20\n");
  });

  it("a date changed elsewhere while the picker was open writes nothing", async () => {
    const row = await rowOf("Pay");
    await writeFile(join(root, "Tasks.md"), "- [ ] Same\n- [ ] Same\n- [ ] Pay 📅 2026-12-22\n");
    expect(await editTaskLine(vault, row, { due: "2026-12-24" })).toBe("changed");
    expect(await readFile(join(root, "Tasks.md"), "utf8")).toContain("2026-12-22");
  });

  it("a stale Undo writes nothing", async () => {
    const row = await rowOf("Pay");
    const ticked = await editTaskLine(vault, row, { done: true });
    if (typeof ticked !== "object") throw new Error("tick failed");
    await writeFile(join(root, "Tasks.md"), "- [ ] Same\n- [ ] Same\n- [x] Pay 📅 2026-12-20\nmore\n");
    expect(await editTaskLine(vault, { path: row.path, hash: ticked.hash, check: row.check }, { done: false })).toBe("changed");
    expect(await readFile(join(root, "Tasks.md"), "utf8")).toContain("- [x] Pay");
  });

  it("a fresh Undo puts the box back", async () => {
    const row = await rowOf("Pay");
    const ticked = await editTaskLine(vault, row, { done: true });
    if (typeof ticked !== "object") throw new Error("tick failed");
    expect(await editTaskLine(vault, { path: row.path, hash: ticked.hash, check: row.check }, { done: false })).toMatchObject({ hash: row.hash });
  });

  it("a file moved or deleted since the row says changed, and does not throw (Review Focus 1)", async () => {
    const row = await rowOf("Pay");
    await unlink(join(root, "Tasks.md"));
    expect(await editTaskLine(vault, row, { done: true })).toBe("changed");
  });

  it("a file that goes between the write's stat and its read says changed, and does not throw", async () => {
    const row = await rowOf("Pay");
    const read = vault.fs.readFile.bind(vault.fs);
    let reads = 0;
    vi.spyOn(vault.fs, "readFile").mockImplementation(async (path: string) => {
      // The first read is the page; the next is the write's compare, after its stat found the file.
      if (path === "Tasks.md" && ++reads === 2) throw Object.assign(new Error("gone"), { code: "ENOENT" });
      return read(path);
    });
    expect(await editTaskLine(vault, row, { done: true })).toBe("changed");
  });

  it("a page renamed in case only (a case-insensitive volume still finds the old spelling) says changed, and is not written", async () => {
    const row = await rowOf("Pay");
    const before = await readFile(join(root, "Tasks.md"), "utf8");
    await rename(join(root, "Tasks.md"), join(root, "tasks.tmp"));
    await rename(join(root, "tasks.tmp"), join(root, "tasks.md"));
    // As on APFS or NTFS: any spelling opens the file; listing the folder gives the name as it is now.
    const real = (path: string) => (path.toLowerCase() === "tasks.md" ? "tasks.md" : path);
    for (const name of ["stat", "readFile"] as const) {
      const original = (vault.fs[name] as (p: string, ...rest: unknown[]) => Promise<unknown>).bind(vault.fs);
      vi.spyOn(vault.fs, name).mockImplementation(((path: string, ...rest: unknown[]) => original(real(path), ...rest)) as never);
    }
    expect(await editTaskLine(vault, row, { done: true })).toBe("changed");
    expect(await readFile(join(root, "tasks.md"), "utf8")).toBe(before);
  });

  it("a page that is not UTF-8 is never written (Review Focus 2)", async () => {
    const bytes = new Uint8Array([...encodeText("- [ ] Latin "), 0xe9, ...encodeText("t\n")]);
    await put("Latin.md", bytes);
    await vault.reconcile();
    const row = (await vault.listTasks({ today: "2026-12-16", limit: 50 })).rows.find((r) => r.path === "Latin.md")!;
    expect(await editTaskLine(vault, row, { done: true })).toBe("not-editable");
    expect(new Uint8Array(await readFile(join(root, "Latin.md")))).toEqual(bytes);
  });

  it("a change the list may not make is refused", async () => {
    await put("Repeat.md", "- [ ] Water 🔁 every week\n");
    await vault.reconcile();
    expect(await editTaskLine(vault, await rowOf("Water 🔁 every week"), { done: true })).toBe("refused");
  });
});
