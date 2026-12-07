/**
 * The memory benchmark (spec: "How we know it is better: the memory benchmark"): copies the made-up set into a
 * temporary Private Space, asks every question through `recall`, and scores the rankings with metrics.ts.
 *
 * Quality is scored on the set as it is. Speed (p95) is measured on a second copy grown to 2,000 memories (the folder's
 * limit) with seeded filler, so the filler can never change a quality score.
 */
import { cp, mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_MEMORIES, recallMemories, type MeaningOptions, type MeaningSource, type Vault } from "@thoth/local-store";
import { openNodeVault } from "@thoth/local-store/node";
import { Q_TYPES, p95, score, type Answer, type QType, type Question, type Scores } from "./metrics.ts";

export type { Answer, QType, Question, Scores } from "./metrics.ts";

export const BENCH_DIR = fileURLToPath(new URL(".", import.meta.url));
export const SET_DIR = join(BENCH_DIR, "set");
/** The benchmark's fixed "now": every `until`, "last week" and start-of-session rule is judged at this time. */
export const BENCH_NOW = new Date("2026-12-07T00:00:00Z");
/** Results per question: enough for nDCG@10. */
export const LIMIT = 10;
/** Hand-written memories (no frontmatter) take their dates from the file, so every copied file gets this time. */
const FILE_TIME = new Date("2026-06-01T03:00:00Z");

export type RecallFn = (args: { query?: string; project?: string; since?: string; until?: string; limit: number; now: Date }) => Promise<Answer>;

export interface Row {
  q: Question;
  a: Answer;
  /** How long each timed `recall` of this question took (ms). */
  times: number[];
}

export interface Run {
  overall: Scores;
  byType: Record<QType, Scores>;
  /** Question id -> its first 3 paths. */
  top3: Record<string, string[]>;
  rows: Row[];
}

export async function loadQuestions(file: "questions.json" | "holdout.json" | "meaning-holdout.json" | "meaning-holdout-2.json" | "meaning-offtopic.json" | "meaning-thai.json"): Promise<Question[]> {
  return JSON.parse(await readFile(join(BENCH_DIR, file), "utf8")) as Question[];
}

/** Seeded PRNG (mulberry32), so the filler is the same on every run. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * `count` filler memories. Their words use only the letters j, k, q, v, x and z, so no question's word, prefix or
 * Thai text can ever match one: filler is never relevant.
 */
export function fillerMemories(count: number, seed = 20261207): { name: string; source: string }[] {
  const next = random(seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)]!;
  const word = () => Array.from({ length: 3 + Math.floor(next() * 6) }, () => pick([..."jkqvxz"])).join("");
  const words = (n: number) => Array.from({ length: n }, word).join(" ");
  return Array.from({ length: count }, (_, i) => {
    const month = String(1 + Math.floor(next() * 11)).padStart(2, "0");
    const day = String(1 + Math.floor(next() * 28)).padStart(2, "0");
    const at = `2026-${month}-${day}T10:00:00+07:00`;
    const source = [
      "---",
      `kind: ${pick(["work", "reference", "note", "preference", "people"] as const)}`,
      `title: ${words(3)}`,
      "source: Filler",
      `created: ${at}`,
      `updated: ${at}`,
      "updated_by: Filler",
      `topic: filler/${word()}`,
      "tags: [filler]",
      "certainty: stated",
      "---",
      `${words(30 + Math.floor(next() * 40))}.`,
      "",
    ].join("\n");
    return { name: `filler-${String(i + 1).padStart(4, "0")}.md`, source };
  });
}

/**
 * `asks` written blind (`asks-blind.json`): by an agent that saw only the memories and the `remember` description,
 * never the questions. They measure Phase 1 as agents will use it; the set itself stays frozen without them.
 */
export const BLIND_ASKS_PATH = join(BENCH_DIR, "asks-blind.json");

/** `source` with an `asks:` line added to its frontmatter (JSON strings are valid YAML). */
export function withAsks(source: string, asks: string[]): string {
  if (asks.length === 0) return source;
  const end = source.indexOf("\n---", 4);
  return end === -1 ? source : `${source.slice(0, end)}\nasks: [${asks.map((a) => JSON.stringify(a)).join(", ")}]${source.slice(end)}`;
}

/** A temporary Private Space with the set in `Memory/` (and filler up to `padTo` memories). Never the user's home. */
export async function openBenchVault(opts: { padTo?: number; asks?: Record<string, string[]> } = {}): Promise<{ vault: Vault; memories: number; close(): Promise<void> }> {
  const root = await mkdtemp(join(tmpdir(), "thoth-memory-bench-"));
  const folder = join(root, "Memory");
  await cp(SET_DIR, folder, { recursive: true });
  const names = (await readdir(folder)).filter((n) => n.endsWith(".md"));
  const own = names.filter((n) => n !== "About me.md").length;
  for (const n of names) {
    const asks = opts.asks?.[n];
    if (asks) await writeFile(join(folder, n), withAsks(await readFile(join(folder, n), "utf8"), asks));
  }
  let memories = own;
  if (opts.padTo !== undefined && opts.padTo > own) {
    await mkdir(join(folder, "filler"));
    for (const f of fillerMemories(opts.padTo - own)) await writeFile(join(folder, "filler", f.name), f.source);
    memories = opts.padTo;
  }
  for (const n of names) await utimes(join(folder, n), FILE_TIME, FILE_TIME);
  const { vault } = await openNodeVault(root);
  return {
    vault,
    memories,
    async close() {
      await vault.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

/** `recall` as the app runs it, through `recallMemories`, with Phase 1's `project` and `until` passed through. */
export function recallAdapter(vault: Vault, meaning?: MeaningOptions): RecallFn {
  return async (args) => {
    const found = await recallMemories(
      vault,
      {
        limit: args.limit,
        ...(meaning ? { meaning } : {}),
        ...(args.query !== undefined ? { query: args.query } : {}),
        ...(args.project !== undefined ? { project: args.project } : {}),
        ...(args.since !== undefined ? { since: args.since } : {}),
        ...(args.until !== undefined ? { until: args.until } : {}),
      },
      args.now,
    );
    // Only weak matches (and memories linked from them) is an honest "no good match": the answer marks each `weak match`.
    return { paths: found.memories.map((m) => m.path), nothingMatched: found.nothingMatched || found.memories.every((m) => m.weak || m.linkedFrom !== null) };
  };
}

const argsOf = (q: Question, now: Date) => ({
  limit: LIMIT,
  now,
  ...(q.query !== undefined ? { query: q.query } : {}),
  ...(q.project !== undefined ? { project: q.project } : {}),
  ...(q.since !== undefined ? { since: q.since } : {}),
  ...(q.until !== undefined ? { until: q.until } : {}),
});

/** Overall and per-type scores of some answered questions; p95 over every timing they carry. */
export function summarize(rows: Row[]): Pick<Run, "overall" | "byType"> {
  const of = (rs: Row[]): Scores => ({ ...score(rs.map(({ q, a }) => ({ q, a }))), p95ms: p95(rs.flatMap((r) => r.times)) });
  const byType = Object.fromEntries(Q_TYPES.map((t) => [t, of(rows.filter((r) => r.q.type === t))])) as Record<QType, Scores>;
  return { overall: of(rows), byType };
}

/**
 * Asks every question once through `recall` and scores the answers. With `speedRecall` (the padded copy), each question
 * is also timed `rounds` times there after one warm-up call, and p95 comes from those timings; otherwise from the
 * answering calls.
 */
export async function runBench(opts: { questions: Question[]; recall: RecallFn; now: Date; speedRecall?: RecallFn; rounds?: number }): Promise<Run> {
  const timed = async (fn: RecallFn, q: Question) => {
    const started = performance.now();
    const a = await fn(argsOf(q, opts.now));
    return { a, ms: performance.now() - started };
  };
  const rows: Row[] = [];
  for (const q of opts.questions) {
    const { a, ms } = await timed(opts.recall, q);
    rows.push({ q, a, times: opts.speedRecall ? [] : [ms] });
  }
  if (opts.speedRecall) {
    await opts.speedRecall({ limit: LIMIT, now: opts.now }); // warm-up: the first call reads every file
    for (const row of rows) for (let i = 0; i < (opts.rounds ?? 3); i++) row.times.push((await timed(opts.speedRecall, row.q)).ms);
  }
  return { ...summarize(rows), top3: Object.fromEntries(rows.map((r) => [r.q.id, r.a.paths.slice(0, 3)])), rows };
}

/**
 * The open path's top 3 for every question but the link type, with the hop along links left out: `closed.rs` has no
 * index to follow links with (ADR-0061 decision 9), and checks it agrees with the rest.
 */
export const OPEN_TOP3_PATH = join(BENCH_DIR, "open-top3.json");
/** The same with meaning on, from the fixed similarities in meaning-sims.json (Phase 2 parity, plan Task 6). */
export const OPEN_TOP3_MEANING_PATH = join(BENCH_DIR, "open-top3-meaning.json");
export const MEANING_SIMS_PATH = join(BENCH_DIR, "meaning-sims.json");

/** meaning-sims.json: each question's similarity to each memory at or above `floor`, with the model's thresholds. */
export interface SimsFile {
  floor: number;
  sure: number;
  k: number;
  sims: Record<string, Record<string, number>>;
}

/** Meaning from fixed similarities: only the paths asked, in the order asked; a question it has none for gets none. */
export function simsSource(file: SimsFile): MeaningSource {
  return {
    similar: async (query, paths) => {
      const row = file.sims[query];
      return row ? new Map(paths.flatMap((p) => (row[p] === undefined ? [] : [[p, row[p]] as const]))) : null;
    },
  };
}

async function writeOpenTop3(vault: Vault): Promise<void> {
  const questions = [...(await loadQuestions("questions.json")), ...(await loadQuestions("holdout.json"))].filter((q) => q.type !== "link");
  const noLinks = new Proxy(vault, {
    get: (target, key) => {
      if (key === "backlinks" || key === "outgoingLinks") return async () => [];
      const value = Reflect.get(target, key) as unknown;
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const sims = JSON.parse(await readFile(MEANING_SIMS_PATH, "utf8")) as SimsFile;
  for (const [path, meaning] of [
    [OPEN_TOP3_PATH, undefined],
    [OPEN_TOP3_MEANING_PATH, { source: simsSource(sims), floor: sims.floor, sure: sims.sure, k: sims.k }],
  ] as const) {
    const recall = recallAdapter(noLinks, meaning);
    const top3: Record<string, string[]> = {};
    for (const q of questions) top3[q.id] = (await recall(argsOf(q, BENCH_NOW))).paths.slice(0, 3);
    await writeFile(path, JSON.stringify(top3, null, 2) + "\n");
  }
}

/** A spike's vectors (`meaning/embed.py`): the model's vector for each set memory and each question. */
export interface VectorFile {
  model: string;
  repo: string;
  file: string;
  dims: number;
  memories: Record<string, number[]>;
  queries: Record<string, number[]>;
}

const dot = (a: readonly number[], b: readonly number[]) => a.reduce((s, x, i) => s + x * b[i]!, 0);

/**
 * Meaning from a vectors file. With `padded`, a path it has no vector for (the filler) gets a fixed made-up one, so the
 * 2,000-memory timing does the full work; without it, such a path has no vector, as a memory not yet embedded.
 */
export function vectorSource(file: VectorFile, opts: { padded?: boolean } = {}): MeaningSource {
  const made = new Map<string, number[]>();
  const vectorOf = (path: string): number[] | undefined => {
    const v = file.memories[path];
    if (v || !opts.padded) return v;
    let m = made.get(path);
    if (!m) {
      const r = random(made.size + 1);
      m = Array.from({ length: file.dims }, () => r() - 0.5);
      const norm = Math.hypot(...m);
      m = m.map((x) => x / norm);
      made.set(path, m);
    }
    return m;
  };
  return {
    similar: async (query, paths) => {
      const q = file.queries[query];
      if (!q) return null;
      return new Map(paths.flatMap((p) => {
        const v = vectorOf(p);
        return v ? [[p, dot(q, v)] as const] : [];
      }));
    },
  };
}

/** Recall with meaning from `file` at `floor`, timed on 2,000 memories (no open-top3.json: that is the word path). */
export async function benchMeaning(questions: Question[], file: VectorFile, floor: number): Promise<Run> {
  const set = await openBenchVault();
  const padded = await openBenchVault({ padTo: MAX_MEMORIES });
  try {
    return await runBench({
      questions,
      recall: recallAdapter(set.vault, { source: vectorSource(file), floor }),
      speedRecall: recallAdapter(padded.vault, { source: vectorSource(file, { padded: true }), floor }),
      now: BENCH_NOW,
    });
  } finally {
    await set.close();
    await padded.close();
  }
}

/** Today's recall on the set, timed on 2,000 memories: what the benchmark command runs (and, with it, open-top3.json). */
export async function benchRecall(questions: Question[], opts: { asks?: Record<string, string[]> } = {}): Promise<Run> {
  const set = await openBenchVault(opts);
  const padded = await openBenchVault({ ...opts, padTo: MAX_MEMORIES });
  try {
    if (process.env.THOTH_BENCH === "1" && !opts.asks) await writeOpenTop3(set.vault);
    return await runBench({ questions, recall: recallAdapter(set.vault), speedRecall: recallAdapter(padded.vault), now: BENCH_NOW });
  } finally {
    await set.close();
    await padded.close();
  }
}

// ------------------------------------------------------------------ reports

const n = (x: number) => x.toFixed(2);
const change = (now: number, base: number | undefined) => (base === undefined ? n(now) : `${n(base)} → ${n(now)} (${now - base >= 0 ? "+" : ""}${n(now - base)})`);

/** A Markdown table: type | Hit@3 | MRR | nDCG@10 | stale | empty, with "baseline → now" when a baseline is given. */
export function table(run: Pick<Run, "overall" | "byType">, base?: Pick<Run, "overall" | "byType">, counts?: Record<string, number>): string {
  const row = (name: string, s: Scores, b?: Scores) =>
    `| ${name}${counts ? ` (${counts[name] ?? 0})` : ""} | ${change(s.hit3, b?.hit3)} | ${change(s.mrr, b?.mrr)} | ${change(s.ndcg10, b?.ndcg10)} | ${change(s.staleRate, b?.staleRate)} | ${change(s.emptyRate, b?.emptyRate)} |`;
  return [
    "| type | Hit@3 | MRR | nDCG@10 | stale | empty |",
    "|---|---|---|---|---|---|",
    ...Q_TYPES.map((t) => row(t, run.byType[t], base?.byType[t])),
    row("overall", run.overall, base?.overall),
  ].join("\n");
}

export const countByType = (questions: Question[]): Record<string, number> => {
  const counts: Record<string, number> = { overall: questions.length };
  for (const q of questions) counts[q.type] = (counts[q.type] ?? 0) + 1;
  return counts;
};
