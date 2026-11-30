// The Board's live memory queue (spec 2026-11-25 §3, plan Task 10): events wait until the index has the memory's new
// version, merge per path within 300 ms, and a forget cancels a create still waiting.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryEventQueue, type MemoryEvent } from "../src/board/memory-events.ts";

const ROOT = "/Notes";
const ev = (action: MemoryEvent["action"], path: string, afterHash: string | null = action === "forgot" ? null : `h-${path}`, root = ROOT): MemoryEvent => ({
  app: "Claude Code",
  action,
  root,
  path,
  title: path.replace(/^.*\//, ""),
  afterHash,
});

let indexed: Map<string, string>;
let batches: MemoryEvent[][];
const make = () => memoryEventQueue({ root: ROOT, hashOf: (p) => indexed.get(p) ?? null, apply: (b) => batches.push(b) });

beforeEach(() => {
  vi.useFakeTimers();
  indexed = new Map();
  batches = [];
});
afterEach(() => vi.useRealTimers());

describe("memoryEventQueue", () => {
  it("ignores another Private Space", () => {
    const q = make();
    indexed.set("Memory/a.md", "h-Memory/a.md");
    q.push(ev("created", "Memory/a.md", "h-Memory/a.md", "/Other"));
    vi.advanceTimersByTime(400);
    expect(batches).toEqual([]);
  });

  it("applies a create once the index has its version, event first or index first", () => {
    const q = make();
    q.push(ev("created", "Memory/a.md"));
    vi.advanceTimersByTime(400);
    expect(batches).toEqual([]);
    indexed.set("Memory/a.md", "h-Memory/a.md");
    q.indexed();
    vi.advanceTimersByTime(400);
    expect(batches.flat().map((e) => e.path)).toEqual(["Memory/a.md"]);

    indexed.set("Memory/b.md", "h-Memory/b.md");
    q.push(ev("created", "Memory/b.md"));
    vi.advanceTimersByTime(400);
    expect(batches.flat().map((e) => e.path)).toEqual(["Memory/a.md", "Memory/b.md"]);
  });

  it("an update waits for its new hash, not just the path", () => {
    const q = make();
    indexed.set("Memory/a.md", "old");
    q.push(ev("updated", "Memory/a.md", "new"));
    q.indexed();
    vi.advanceTimersByTime(400);
    expect(batches).toEqual([]);
    indexed.set("Memory/a.md", "new");
    q.indexed();
    vi.advanceTimersByTime(400);
    expect(batches.flat().map((e) => e.action)).toEqual(["updated"]);
  });

  it("drops an event the index never catches up with after 10 s", () => {
    const q = make();
    q.push(ev("created", "Memory/a.md"));
    vi.advanceTimersByTime(10_500);
    indexed.set("Memory/a.md", "h-Memory/a.md");
    q.indexed();
    vi.advanceTimersByTime(400);
    expect(batches).toEqual([]);
  });

  it("comes as one batch within 300 ms, one event per path; a create then an update is still new", () => {
    const q = make();
    for (const p of ["Memory/a.md", "Memory/b.md"]) indexed.set(p, `h-${p}`);
    q.push(ev("created", "Memory/a.md"));
    vi.advanceTimersByTime(100);
    q.push(ev("created", "Memory/b.md"));
    q.push(ev("updated", "Memory/a.md"));
    vi.advanceTimersByTime(400);
    expect(batches).toHaveLength(1);
    expect(batches[0]!.map((e) => `${e.action} ${e.path}`)).toEqual(["created Memory/a.md", "created Memory/b.md"]);
  });

  it("a create then a forget within 300 ms applies nothing; a forget needs no index entry", () => {
    const q = make();
    q.push(ev("created", "Memory/a.md"));
    q.push(ev("forgot", "Memory/a.md"));
    vi.advanceTimersByTime(400);
    expect(batches).toEqual([]);
    q.push(ev("forgot", "Memory/shown.md"));
    vi.advanceTimersByTime(400);
    expect(batches.flat().map((e) => `${e.action} ${e.path}`)).toEqual(["forgot Memory/shown.md"]);
  });

  it("dispose drops the queue", () => {
    const q = make();
    indexed.set("Memory/a.md", "h-Memory/a.md");
    q.push(ev("created", "Memory/a.md"));
    q.dispose();
    vi.advanceTimersByTime(400);
    expect(batches).toEqual([]);
  });
});
