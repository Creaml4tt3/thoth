import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseOne, type ParseInput } from "@thoth/local-store";
import { workerParsePool } from "../src/app/worker-parse-pool.ts";

type Mode = "reply" | "throw" | "silent" | "late" | "short";

/** A stand-in for a module Web Worker: it runs parseOne on what it is sent, throws, never answers, answers after 40 s
 * (even once terminated), or answers one page short. */
class FakeWorker {
  static all: FakeWorker[] = [];
  /** How workers answer the next message they are sent. */
  static mode: Mode = "reply";
  /** Reply delays by worker index, to make later sub-chunks answer first. */
  static delays: number[] = [];
  /** How a worker answers these inputs, over `mode`: lets one sub-chunk's worker hang while its peers answer. */
  static modeOf: ((inputs: ParseInput[]) => Mode | undefined) | undefined;
  readonly index = FakeWorker.all.length;
  readonly received: { id: number; inputs: ParseInput[] }[] = [];
  terminated = false;
  private readonly listeners = new Map<string, Set<(event: unknown) => void>>();

  readonly url: URL | string;
  readonly options: WorkerOptions;

  constructor(url: URL | string, options: WorkerOptions) {
    this.url = url;
    this.options = options;
    FakeWorker.all.push(this);
  }
  addEventListener(type: string, fn: (event: unknown) => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }
  removeEventListener(type: string, fn: (event: unknown) => void) {
    this.listeners.get(type)?.delete(fn);
  }
  listening() {
    return [...this.listeners.values()].reduce((n, set) => n + set.size, 0);
  }
  emit(type: string, event: unknown) {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn(event);
  }
  postMessage(data: { id: number; inputs: ParseInput[] }) {
    this.received.push(data);
    const mode = FakeWorker.modeOf?.(data.inputs) ?? FakeWorker.mode;
    if (mode === "silent") return;
    setTimeout(
      () => {
        if (this.terminated && mode !== "late") return;
        if (mode === "throw") this.emit("error", new Error("worker crashed"));
        else this.emit("message", { data: { id: data.id, outputs: data.inputs.map(parseOne).slice(mode === "short" ? 1 : 0) } });
      },
      mode === "late" ? 40_000 : (FakeWorker.delays[this.index] ?? 0),
    );
  }
  terminate() {
    this.terminated = true;
  }
}

const encoder = new TextEncoder();
const pages = (n: number): ParseInput[] => Array.from({ length: n }, (_, i) => ({ path: `Page ${i}.md`, bytes: encoder.encode(`# Page ${i}\n\n- [ ] Task ${i} [[Link ${i}]]\n`) }));
const inThread = (inputs: ParseInput[]) => JSON.stringify(inputs.map(parseOne));

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  FakeWorker.all = [];
  FakeWorker.mode = "reply";
  FakeWorker.delays = [];
  FakeWorker.modeOf = undefined;
  vi.stubGlobal("Worker", FakeWorker);
  vi.stubGlobal("navigator", { hardwareConcurrency: 4 });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("workerParsePool", () => {
  it("splits a chunk evenly across min(4, cores - 1) module workers, and gives the results in input order", async () => {
    FakeWorker.delays = [30, 20, 10];
    const pool = workerParsePool();
    const inputs = pages(10);
    expect(JSON.stringify(await pool.parse(inputs))).toBe(inThread(inputs));
    expect(FakeWorker.all).toHaveLength(3);
    expect(FakeWorker.all.map((w) => w.received[0]!.inputs.map((i) => i.path))).toEqual([
      ["Page 0.md", "Page 1.md", "Page 2.md", "Page 3.md"],
      ["Page 4.md", "Page 5.md", "Page 6.md", "Page 7.md"],
      ["Page 8.md", "Page 9.md"],
    ]);
    expect(FakeWorker.all[0]!.options).toEqual({ type: "module" });
    expect(String(FakeWorker.all[0]!.url)).toContain("parse.worker");
    pool.close();
  });

  it("parses a sub-chunk on the main thread when its worker throws, and replaces that worker", async () => {
    vi.stubGlobal("navigator", { hardwareConcurrency: 2 });
    FakeWorker.mode = "throw";
    const pool = workerParsePool();
    const inputs = pages(3);
    expect(JSON.stringify(await pool.parse(inputs))).toBe(inThread(inputs));
    expect(FakeWorker.all).toHaveLength(1);
    expect(FakeWorker.all[0]!.terminated).toBe(true);

    FakeWorker.mode = "reply";
    expect(JSON.stringify(await pool.parse(inputs))).toBe(inThread(inputs));
    expect(FakeWorker.all).toHaveLength(2);
    expect(FakeWorker.all[1]!.received).toHaveLength(1);
    pool.close();
  });

  it("parses a sub-chunk on the main thread when its worker does not answer in 30 s", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("navigator", { hardwareConcurrency: 2 });
    FakeWorker.mode = "silent";
    const pool = workerParsePool();
    const inputs = pages(3);
    let result: string | undefined;
    void pool.parse(inputs).then((out) => (result = JSON.stringify(out)));
    await vi.advanceTimersByTimeAsync(29_999);
    expect(result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(result).toBe(inThread(inputs));
    expect(FakeWorker.all[0]!.terminated).toBe(true);
    pool.close();
  });

  it("close() terminates every worker", async () => {
    const pool = workerParsePool();
    await pool.parse(pages(6));
    expect(FakeWorker.all).toHaveLength(3);
    pool.close();
    expect(FakeWorker.all.every((w) => w.terminated)).toBe(true);
  });

  it("ignores a reply that comes after the 30 s fallback", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("navigator", { hardwareConcurrency: 2 });
    FakeWorker.mode = "late";
    const pool = workerParsePool();
    const inputs = pages(3);
    const results: string[] = [];
    void pool.parse(inputs).then((out) => results.push(JSON.stringify(out)));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(results).toEqual([inThread(inputs)]);
    expect(FakeWorker.all[0]!.listening()).toBe(0);
    await vi.advanceTimersByTimeAsync(10_000); // the late reply comes now, to no one
    expect(results).toEqual([inThread(inputs)]);
    FakeWorker.mode = "reply";
    const next = pool.parse(inputs);
    await vi.advanceTimersByTimeAsync(0);
    expect(JSON.stringify(await next)).toBe(inThread(inputs));
    expect(FakeWorker.all).toHaveLength(2);
    pool.close();
  });

  it("parses on the main thread when a reply has the wrong number of pages, and replaces the worker", async () => {
    vi.stubGlobal("navigator", { hardwareConcurrency: 2 });
    FakeWorker.mode = "short";
    const pool = workerParsePool();
    const inputs = pages(3);
    expect(JSON.stringify(await pool.parse(inputs))).toBe(inThread(inputs));
    expect(FakeWorker.all[0]!.terminated).toBe(true);
    pool.close();
  });

  it("says once that it fell back, and stays on the main thread after 3 failures in a row", async () => {
    vi.stubGlobal("navigator", { hardwareConcurrency: 2 });
    FakeWorker.mode = "throw";
    const pool = workerParsePool();
    const inputs = pages(2);
    for (let i = 0; i < 3; i++) expect(JSON.stringify(await pool.parse(inputs))).toBe(inThread(inputs));
    expect(FakeWorker.all).toHaveLength(3);
    expect(console.warn).toHaveBeenCalledTimes(1);
    FakeWorker.mode = "reply";
    expect(JSON.stringify(await pool.parse(inputs))).toBe(inThread(inputs));
    expect(FakeWorker.all).toHaveLength(3); // no new worker: in thread for good
    pool.close();
  });

  it("counts failures in a row only: a reply in between starts the count again", async () => {
    vi.stubGlobal("navigator", { hardwareConcurrency: 2 });
    const pool = workerParsePool();
    const inputs = pages(2);
    for (const mode of ["throw", "throw", "reply", "throw", "throw", "reply"] as const) {
      FakeWorker.mode = mode;
      expect(JSON.stringify(await pool.parse(inputs))).toBe(inThread(inputs));
    }
    expect(FakeWorker.all).toHaveLength(5);
    expect(FakeWorker.all.at(-1)!.received).toHaveLength(1);
    pool.close();
  });

  it("a silent worker next to a healthy one still trips the breaker: 3 chunks of 30 s, then in thread", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("navigator", { hardwareConcurrency: 3 });
    // Two slots: the first sub-chunk's worker never answers (nor does its replacement), the second answers at once.
    FakeWorker.modeOf = (inputs) => (inputs[0]?.path === "Page 0.md" ? "silent" : "reply");
    const pool = workerParsePool();
    const inputs = pages(4);
    for (let i = 0; i < 3; i++) {
      const out = pool.parse(inputs);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(JSON.stringify(await out)).toBe(inThread(inputs));
    }
    const workers = FakeWorker.all.length;
    let result: string | undefined;
    void pool.parse(inputs).then((out) => (result = JSON.stringify(out)));
    await vi.advanceTimersByTimeAsync(0);
    expect(result).toBe(inThread(inputs)); // no 30 s wait: the pool gave up on workers
    expect(FakeWorker.all).toHaveLength(workers);
    pool.close();
  });
});
