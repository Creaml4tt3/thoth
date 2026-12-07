/**
 * The memory benchmark's tests. Plain `pnpm test` runs the metric check only (the gate is skipped until the owner
 * turns it on in baseline.json) and writes nothing. `pnpm bench:memory` (THOTH_BENCH=1) runs the benchmark and writes
 * results/<date>.md; THOTH_BENCH_WRITE_BASELINE=1 also writes baseline.json; THOTH_BENCH_HOLDOUT=1 adds holdout.json.
 * THOTH_BENCH_BLIND_ASKS=1 scores both files again with asks-blind.json added to the set (results/<date>-blind-asks.md).
 * THOTH_BENCH_MEANING=1 scores every model in meaning/cache/ (Phase 2 spike, plan Task 3) on all three question files
 * (results/<date>-meaning-spike.run.md; the committed summary is results/<date>-meaning-spike.md, by hand).
 */
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BENCH_DIR, BENCH_NOW, BLIND_ASKS_PATH, LIMIT, benchMeaning, benchRecall, openBenchVault, recallAdapter, vectorSource, type VectorFile, countByType, loadQuestions, runBench, summarize, table, type QType, type Question, type RecallFn, type Run, type Scores } from "./bench.ts";
import { Q_TYPES, hitAt3, ndcgAt10, reciprocalRank, staleWins } from "./metrics.ts";

interface Section {
  overall: Scores;
  byType: Record<QType, Scores>;
  top3?: Record<string, string[]>;
}
interface Baseline {
  gate: boolean;
  all: Section;
  questions: Section;
  holdout: Section;
}

const BASELINE_PATH = join(BENCH_DIR, "baseline.json");
const baseline = JSON.parse(readFileSync(BASELINE_PATH, "utf8")) as Baseline;
const env = (name: string) => process.env[name] === "1";

describe("memory benchmark metrics", () => {
  it("metrics score a hand-made ranking exactly", async () => {
    const q: Question = { id: "q", type: "keyword", query: "x", relevant: { "Memory/answer.md": 2, "Memory/useful.md": 1 } };
    const at = (rank: number, path = "Memory/answer.md") => ({ paths: [...Array.from({ length: rank - 1 }, (_, i) => `Memory/other-${i}.md`), path] });

    expect(hitAt3(q, at(3))).toBe(1);
    expect(hitAt3(q, at(4))).toBe(0);
    expect(hitAt3(q, at(1, "Memory/useful.md"))).toBe(0); // grade 1 is not the answer
    expect(reciprocalRank(q, at(2))).toBe(0.5);
    expect(reciprocalRank(q, at(3, "Memory/useful.md"))).toBeCloseTo(1 / 3, 10); // any relevant path counts
    expect(reciprocalRank(q, { paths: [] })).toBe(0);
    // answer at rank 2 only: (2 / log2 3) / (2 / log2 2 + 1 / log2 3)
    expect(ndcgAt10(q, at(2))).toBeCloseTo(2 / Math.log2(3) / (2 + 1 / Math.log2(3)), 10);
    expect(ndcgAt10(q, { paths: ["Memory/answer.md", "Memory/useful.md"] })).toBe(1);

    const stale: Question = { id: "s", type: "stale", query: "x", relevant: { "Memory/new.md": 2 }, mustNotOutrank: ["Memory/old.md"] };
    expect(staleWins(stale, { paths: ["Memory/old.md", "Memory/new.md"] })).toBe(true);
    expect(staleWins(stale, { paths: ["Memory/new.md", "Memory/old.md"] })).toBe(false);
    expect(staleWins(stale, { paths: ["Memory/old.md"] })).toBe(true); // a missing answer ranks last
    expect(staleWins(stale, { paths: [] })).toBe(false);

    const none: Question = { id: "n", type: "none", query: "x", relevant: {} };
    expect(hitAt3(none, { paths: [] })).toBe(1);
    expect(hitAt3(none, { paths: ["Memory/a.md"], nothingMatched: true })).toBe(1);
    expect(hitAt3(none, { paths: ["Memory/a.md"] })).toBe(0);

    // The same through runBench: the replaced path ranks first, so staleRate is 1; the empty answer counts once.
    const answers: Record<string, string[]> = { q: at(2).paths, s: ["Memory/old.md", "Memory/new.md"], n: [], e: [] };
    const recall: RecallFn = async (args) => ({ paths: answers[args.query!]! });
    const ask = (id: string, base: Question): Question => ({ ...base, id, query: id });
    const empty: Question = { id: "e", type: "keyword", query: "e", relevant: { "Memory/answer.md": 2 } };
    const run = await runBench({ questions: [ask("q", q), ask("s", stale), ask("n", none), empty], recall, now: BENCH_NOW });
    expect(run.byType.stale.staleRate).toBe(1);
    expect(run.byType.stale.hit3).toBe(1);
    expect(run.byType.keyword.mrr).toBe(0.25); // (0.5 + 0) / 2
    expect(run.byType.keyword.emptyRate).toBe(0.5);
    expect(run.overall.emptyRate).toBeCloseTo(1 / 3, 10); // the none question has no answer to miss
    expect(run.overall.hit3).toBe(0.75); // q (rank 2), s and n hit; e is empty
    expect(run.top3.s).toEqual(["Memory/old.md", "Memory/new.md"]);
  });
});

describe("meaning search held-out set", () => {
  // Written blind on 2026-12-07 (Phase 2 plan, Task 1) from topics alone, then frozen: never edit it to fit a model.
  it("has 20 paraphrase questions whose answers are in the set and whose ids are new", async () => {
    const meaning = await loadQuestions("meaning-holdout.json");
    const known = new Set([...(await loadQuestions("questions.json")), ...(await loadQuestions("holdout.json"))].map((q) => q.id));
    // The second held-out set (owner, 2026-12-07: "try those two with more questions"): 40 written from topics, 40 from
    // the text with no shared word; replaced answers point at their replacements. Frozen like the first.
    const second = await loadQuestions("meaning-holdout-2.json");
    expect(second).toHaveLength(80);
    for (const q of second) for (const path of [...Object.keys(q.relevant), ...(q.mustNotOutrank ?? [])]) expect(existsSync(join(BENCH_DIR, "set", path.replace(/^Memory\//, ""))), path).toBe(true);
    expect(new Set([...meaning, ...second, ...[...known].map((id) => ({ id }))].map((q) => q.id)).size).toBe(100 + known.size);
    expect(meaning).toHaveLength(20);
    expect(new Set(meaning.map((q) => q.id)).size).toBe(20);
    for (const q of meaning) {
      expect(q.type, q.id).toBe("paraphrase");
      expect(known.has(q.id), q.id).toBe(false);
      for (const path of Object.keys(q.relevant)) expect(existsSync(join(BENCH_DIR, "set", path.replace(/^Memory\//, ""))), path).toBe(true);
    }
  });
});

describe("memory benchmark gate", () => {
  it.skipIf(!baseline.gate)(
    "Phase 1 beats the baseline (spec gate)",
    async () => {
      const questions = [...(await loadQuestions("questions.json")), ...(await loadQuestions("holdout.json"))];
      const now = await benchRecall(questions);
      const base = baseline.all;
      // The owner set 0.75 on 2026-12-07 (baseline 0.44); 0.90 is the stretch goal, reported but not gated.
      expect(now.overall.hit3, "Hit@3 overall: at least 0.75").toBeGreaterThanOrEqual(0.75);
      // Paraphrase at 0.70 moved to Phase 2 (meaning search), owner 2026-12-07: word matching and blind asks reach 0.27.
      // The per-type floor below keeps it from getting worse; Phase 2 must reach 0.70.
      expect(now.byType.stale.staleRate, "stale rate on stale questions").toBe(0);
      expect(now.overall.emptyRate, "empty rate on questions with an answer").toBe(0);
      for (const t of Q_TYPES) expect(now.byType[t].hit3, `${t} Hit@3: no worse than baseline - 0.02`).toBeGreaterThanOrEqual(base.byType[t].hit3 - 0.02);
      expect(now.overall.p95ms, "p95 on 2,000 memories").toBeLessThan(100);
    },
    300_000,
  );
});

describe.runIf(env("THOTH_BENCH"))("memory benchmark run (pnpm bench:memory)", () => {
  it(
    "runs the benchmark and writes the results",
    async () => {
      const writeBaseline = env("THOTH_BENCH_WRITE_BASELINE");
      const main = await loadQuestions("questions.json");
      const hold = writeBaseline || env("THOTH_BENCH_HOLDOUT") ? await loadQuestions("holdout.json") : [];
      const run = await benchRecall([...main, ...hold]);
      const part = (ids: Set<string>): Run["rows"] => run.rows.filter((r) => ids.has(r.q.id));
      const section = (qs: Question[]): Section => {
        const ids = new Set(qs.map((q) => q.id));
        return { ...summarize(part(ids)), top3: Object.fromEntries(Object.entries(run.top3).filter(([id]) => ids.has(id))) };
      };
      const scored = section(main);
      const day = new Date().toISOString().slice(0, 10);
      await mkdir(join(BENCH_DIR, "results"), { recursive: true });

      if (writeBaseline) {
        const all = summarize(run.rows);
        const held = section(hold);
        const out = {
          gate: baseline.gate,
          note: "Today's recall (recallMemories before Phase 1). Frozen: change only in a commit that says why.",
          now: BENCH_NOW.toISOString(),
          limit: LIMIT,
          all,
          questions: scored,
          holdout: held,
        };
        await writeFile(BASELINE_PATH, JSON.stringify(out, null, 2) + "\n");
        const report = [
          `# Memory benchmark: baseline (${BENCH_NOW.toISOString().slice(0, 10)})`,
          "",
          "Today's `recallMemories`, before any Phase 1 code. Each cell is a share from 0 to 1; stale is over the stale",
          "questions, empty over the questions that have an answer. Counts in brackets.",
          "",
          `p95 for one recall on 2,000 memories: ${all.overall.p95ms.toFixed(1)} ms.`,
          "",
          "## questions.json",
          "",
          table(scored, undefined, countByType(main)),
          "",
          "## holdout.json",
          "",
          table(held, undefined, countByType(hold)),
          "",
          "## Both",
          "",
          table(all, undefined, countByType([...main, ...hold])),
          "",
        ].join("\n");
        await writeFile(join(BENCH_DIR, "results", `${BENCH_NOW.toISOString().slice(0, 10)}-baseline.md`), report);
        console.log(report);
      } else {
        const base = hold.length > 0 ? baseline.all : baseline.questions;
        const now = hold.length > 0 ? summarize(run.rows) : scored;
        const report = [
          `# Memory benchmark: ${day}`,
          "",
          `${hold.length > 0 ? "questions.json and holdout.json" : "questions.json"}; each cell is baseline → now (change).`,
          "",
          `p95 for one recall on 2,000 memories: ${base.overall.p95ms.toFixed(1)} → ${now.overall.p95ms.toFixed(1)} ms.`,
          "",
          table(now, base, countByType([...main, ...hold])),
          "",
        ].join("\n");
        await writeFile(join(BENCH_DIR, "results", `${day}.md`), report);
        console.log(report);
      }
      expect(run.rows.length).toBe(main.length + hold.length);
    },
    300_000,
  );
});

describe.runIf(env("THOTH_BENCH_BLIND_ASKS"))("memory benchmark with blind asks (THOTH_BENCH_BLIND_ASKS=1)", () => {
  it(
    "scores both files with asks written by an agent that never saw the questions",
    async () => {
      const asks = JSON.parse(await readFile(BLIND_ASKS_PATH, "utf8")) as Record<string, string[]>;
      const qs = [...(await loadQuestions("questions.json")), ...(await loadQuestions("holdout.json"))];
      const run = await benchRecall(qs, { asks });
      const now = summarize(run.rows);
      const day = new Date().toISOString().slice(0, 10);
      const report = [
        `# Memory benchmark with blind asks: ${day}`,
        "",
        "questions.json and holdout.json, with `asks-blind.json` added to each memory. Those asks were written by an agent",
        "that saw only the memories and the `remember` description (\"Add 2–5 asks\"), never the questions. Each cell is",
        "baseline → now (change); the baseline has no asks.",
        "",
        table(now, baseline.all, countByType(qs)),
        "",
      ].join("\n");
      await mkdir(join(BENCH_DIR, "results"), { recursive: true });
      await writeFile(join(BENCH_DIR, "results", `${day}-blind-asks.md`), report);
      console.log(report);
      expect(Object.keys(asks).length).toBeGreaterThan(0);
    },
    300_000,
  );
});

describe.runIf(env("THOTH_BENCH_MEANING"))("meaning search spike (THOTH_BENCH_MEANING=1)", () => {
  it(
    "scores each embedded model against the Phase 2 gate",
    async () => {
      const cache = join(BENCH_DIR, "meaning", "cache");
      const files = (await readdir(cache)).filter((f) => f.endsWith(".json")).sort();
      const main = [...(await loadQuestions("questions.json")), ...(await loadQuestions("holdout.json"))];
      const blind = await loadQuestions("meaning-holdout.json");
      const blind2 = await loadQuestions("meaning-holdout-2.json");
      const all = [...main, ...blind, ...blind2];
      const words = summarize((await benchRecall(main)).rows);
      const blindWords = summarize((await benchRecall(blind)).rows);
      const blind2Words = (await benchRecall(blind2)).rows;
      const set = await openBenchVault();
      const lines: string[] = [];
      try {
        for (const f of files) {
          const vectors = JSON.parse(await readFile(join(cache, f), "utf8")) as VectorFile;
          // The floor: the lowest that keeps every `none` question honest, in steps of 0.01 (measured on questions.json
          // and holdout.json only, never on the blind set).
          let floor = 1;
          for (let x = 0.2; x <= 0.95; x += 0.01) {
            const run = await runBench({ questions: main.filter((q) => q.type === "none"), recall: recallAdapter(set.vault, { source: vectorSource(vectors), floor: x }), now: BENCH_NOW });
            if (run.overall.hit3 === 1) {
              floor = Math.round(x * 100) / 100;
              break;
            }
          }
          const run = await benchMeaning(all, vectors, floor);
          const ids = (qs: Question[]) => new Set(qs.map((q) => q.id));
          const now = summarize(run.rows.filter((r) => ids(main).has(r.q.id)));
          const held = summarize(run.rows.filter((r) => ids(blind).has(r.q.id)));
          const part = (rows: Run["rows"], prefix: string) => summarize(rows.filter((r) => r.q.id.startsWith(prefix)));
          const held2 = (prefix: string) => `${part(blind2Words, prefix).overall.hit3.toFixed(2)} → ${part(run.rows, prefix).overall.hit3.toFixed(2)}`;
          const failures = [
            now.byType.paraphrase.hit3 < 0.7 && `paraphrase ${now.byType.paraphrase.hit3.toFixed(2)} < 0.70`,
            held.overall.hit3 < 0.7 && `blind set ${held.overall.hit3.toFixed(2)} < 0.70`,
            ...Q_TYPES.filter((t) => t !== "paraphrase" && now.byType[t].hit3 < words.byType[t].hit3 - 0.02).map((t) => `${t} ${now.byType[t].hit3.toFixed(2)} < ${(words.byType[t].hit3 - 0.02).toFixed(2)}`),
            now.byType.stale.staleRate > 0 && "stale rate above 0",
            now.overall.emptyRate > 0 && "empty rate above 0",
            run.overall.p95ms >= 100 && `p95 ${run.overall.p95ms.toFixed(1)} ms`,
          ].filter(Boolean);
          lines.push(
            `## ${vectors.model} (\`${vectors.repo}\`, \`${vectors.file}\`, ${vectors.dims} dims)`,
            "",
            `Floor ${floor.toFixed(2)}. p95 for recall and merge on 2,000 memories (query embedding not included): ${run.overall.p95ms.toFixed(1)} ms.`,
            `Gate: ${failures.length === 0 ? "**passes**" : `fails: ${failures.join("; ")}`}.`,
            "",
            "questions.json and holdout.json, words only → with meaning:",
            "",
            table(now, words, countByType(main)),
            "",
            `meaning-holdout.json (20, blind): Hit@3 ${blindWords.overall.hit3.toFixed(2)} → ${held.overall.hit3.toFixed(2)}, MRR ${blindWords.overall.mrr.toFixed(2)} → ${held.overall.mrr.toFixed(2)}.`,
            `meaning-holdout-2.json Hit@3, words → with meaning: from topics (40) ${held2("meaning-b-")}; from the text, no shared words (40) ${held2("meaning-c-")}; stale ${part(run.rows, "meaning-").overall.staleRate.toFixed(2)}.`,
            "",
          );
        }
      } finally {
        await set.close();
      }
      const day = new Date().toISOString().slice(0, 10);
      // Writes the per-model sections; the summary at the top of a committed results file is written by hand.
      const report = [`# Meaning search spike: ${day}`, "", ...lines].join("\n");
      await mkdir(join(BENCH_DIR, "results"), { recursive: true });
      await writeFile(join(BENCH_DIR, "results", `${day}-meaning-spike.run.md`), report);
      console.log(report);
      expect(files.length).toBeGreaterThan(0);
    },
    1_800_000,
  );
});

describe.runIf(env("THOTH_BENCH_MEANING_SWEEP"))("meaning search, round 4: right answers against honesty (THOTH_BENCH_MEANING_SWEEP=1)", () => {
  it(
    "scores every cached model at every floor, on the same questions",
    async () => {
      const cache = join(BENCH_DIR, "meaning", "cache");
      const models = (process.env.THOTH_BENCH_MODELS ?? "gemma-300m,gemma-300m-titled,voyage-nano").split(",");
      const none = [...(await loadQuestions("questions.json")), ...(await loadQuestions("holdout.json"))].filter((q) => q.type === "none");
      const offtopic = await loadQuestions("meaning-offtopic.json");
      const blind = [...(await loadQuestions("meaning-holdout.json")), ...(await loadQuestions("meaning-holdout-2.json"))];
      const thai = await loadQuestions("meaning-thai.json");
      const set = await openBenchVault();
      const lines: string[] = [];
      try {
        for (const name of models) {
          const vectors = JSON.parse(await readFile(join(cache, `${name}.json`), "utf8")) as VectorFile;
          // floor: below it meaning finds nothing; sure: a meaning-only match below it is shown as a `weak match`, and a
          // recall of only weak matches says there was no good one (the Phase 1 rule for weak word matches).
          const rows: { floor: number; sure: number; wrong: number; blind: number; thai: number }[] = [];
          for (const floor of [0.3, 0.33, 0.36, 0.39, 0.42]) {
            for (let s = Math.round(floor * 100); s <= 66; s += 2) {
              const sure = s / 100;
              const run = await runBench({ questions: [...none, ...offtopic, ...blind, ...thai], recall: recallAdapter(set.vault, { source: vectorSource(vectors), floor, sure }), now: BENCH_NOW });
              const hits = (qs: Question[]) => run.rows.filter((r) => qs.some((q) => q.id === r.q.id) && hitAt3(r.q, r.a) === 1).length;
              rows.push({ floor, sure, wrong: none.length + offtopic.length - hits([...none, ...offtopic]), blind: hits(blind), thai: hits(thai) });
            }
          }
          lines.push(`## ${name}`, "", "| floor | sure | off-topic wrongly answered (of 58) | blind right (of 100) | Thai right (of 30) |", "|---|---|---|---|---|");
          for (const r of rows) lines.push(`| ${r.floor.toFixed(2)} | ${r.sure.toFixed(2)} | ${r.wrong} | ${r.blind} | ${r.thai} |`);
          lines.push("");
        }
      } finally {
        await set.close();
      }
      const day = new Date().toISOString().slice(0, 10);
      await writeFile(join(BENCH_DIR, "results", `${day}-meaning-sweep.run.md`), [`# Meaning search round 4 sweep: ${day}`, "", ...lines].join("\n"));
      expect(lines.length).toBeGreaterThan(0);
    },
    1_800_000,
  );
});
