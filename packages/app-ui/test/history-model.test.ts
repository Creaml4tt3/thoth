import { describe, expect, it } from "vitest";
import { compare, groupByDay, sameTextAs, writerLabel, type HistoryEntry } from "../src/history/model.ts";
import { en } from "../src/strings/en.ts";

const entry = (id: string, at: Date, hash = id): HistoryEntry => ({ id, at: at.getTime(), label: "You", size: 1, hash, current: false });

describe("groupByDay", () => {
  it("puts versions under today, yesterday and their local date, newest first", () => {
    const now = new Date(2026, 11, 1, 10, 0);
    const groups = groupByDay(
      [entry("a", new Date(2026, 11, 1, 9, 0)), entry("b", new Date(2026, 11, 1, 0, 5)), entry("c", new Date(2026, 10, 30, 23, 59)), entry("d", new Date(2026, 10, 3, 12, 0))],
      now,
    );
    expect(groups.map((g) => [g.day, g.entries.map((e) => e.id)])).toEqual([
      ["today", ["a", "b"]],
      ["yesterday", ["c"]],
      ["2026-11-03", ["d"]],
    ]);
  });
});

describe("compare", () => {
  const lines = (n: number, prefix = "line") => Array.from({ length: n }, (_, i) => `${prefix} ${i + 1}`).join("\n") + "\n";

  it("counts added and removed lines", () => {
    const result = compare("a\nb\nc\n", "a\nB\nc\nd\n");
    if (result === "too-different") throw new Error("gave up");
    expect([result.added, result.removed]).toEqual([2, 1]);
    expect(result.rows.filter((r) => r.kind !== "fold").map((r) => r.kind)).toEqual(["same", "del", "add", "same", "add"]);
  });

  it("folds a run of more than 6 unchanged lines, keeping 2 around each change", () => {
    const before = lines(20);
    const after = before.replace("line 10\n", "line ten\n");
    const result = compare(before, after);
    if (result === "too-different") throw new Error("gave up");
    const kinds = result.rows.map((r) => r.kind);
    expect(kinds).toEqual(["fold", "same", "same", "del", "add", "same", "same", "fold"]);
    expect(result.rows[0]).toEqual({ kind: "fold", lines: lines(7).trimEnd().split("\n") });
    // Six or fewer stay as they are.
    const short = compare("1\n2\n3\n4\n5\n6\nx\n", "1\n2\n3\n4\n5\n6\ny\n");
    if (short === "too-different") throw new Error("gave up");
    expect(short.rows.some((r) => r.kind === "fold")).toBe(false);
  });

  it("gives up as too different when the diff runs out of time", () => {
    const a = Array.from({ length: 4000 }, (_, i) => `a${i * 7919 % 4001}`).join("\n");
    const b = Array.from({ length: 4000 }, (_, i) => `b${i * 104_729 % 4003}`).join("\n");
    expect(compare(a, b, 0)).toBe("too-different");
  });
});

describe("sameTextAs", () => {
  it("names the older entry a newer one has the same text as", () => {
    const at = new Date(2026, 0, 1);
    const same = sameTextAs([entry("3", at, "h1"), entry("2", at, "h2"), entry("1", at, "h1")]);
    expect([...same.entries()].map(([id, older]) => [id, older.id])).toEqual([["3", "1"]]);
  });
});

describe("writerLabel", () => {
  it("names the edits an Undo kept, and an Undo's own write as a restore", () => {
    const when = () => "1 Dec";
    expect(writerLabel({ kind: "beforeUndo" }, en.history.by, when)).toBe("You, before Undo");
    expect(writerLabel({ kind: "restore", from: 1, at: 0, undo: true }, en.history.by, when)).toBe("You restored the version of 1 Dec");
  });
});
