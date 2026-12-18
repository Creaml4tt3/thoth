import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseOne, type ParseInput } from "@thoth/local-store";
import { workerParsePool } from "../src/app/worker-parse-pool.ts";

type Mode = "reply" | "throw" | "silent";

/** A stand-in for a module Web Worker: it runs parseOne on what it is sent, throws, or never answers. */
class FakeWorker {
  static all: FakeWorker[] = [];
  /** How the next workers made behave; a worker keeps the mode it was made with. */
  static mode: Mode = "reply";
  /** Reply delays by worker index, to make later sub-chunks answer first. */
  static delays: number[] = [];
  readonly mode = FakeWorker.mode;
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
  private emit(type: string, event: unknown) {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn(event);
  }
  postMessage(data: { id: number; inputs: ParseInput[] }) {
    this.received.push(data);
    if (this.mode === "silent") return;
    setTimeout(() => {
      if (this.terminated) return;
      if (this.mode === "throw") this.emit("error", new Error("worker crashed"));
      else this.emit("message", { data: { id: data.id, outputs: data.inputs.map(parseOne) } });
    }, FakeWorker.delays[this.index] ?? 0);
  }
  terminate() {
    this.terminated = true;
  }
}

const encoder = new TextEncoder();
const pages = (n: number): ParseInput[] => Array.from({ length: n }, (_, i) => ({ path: `Page ${i}.md`, bytes: encoder.encode(`# Page ${i}\n\n- [ ] Task ${i} [[Link ${i}]]\n`) }));
const inThread = (inputs: ParseInput[]) => JSON.stringify(inputs.map(parseOne));

beforeEach(() => {
  FakeWorker.all = [];
  FakeWorker.mode = "reply";
  FakeWorker.delays = [];
  vi.stubGlobal("Worker", FakeWorker);
  vi.stubGlobal("navigator", { hardwareConcurrency: 4 });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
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
});
