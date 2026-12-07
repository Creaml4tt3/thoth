/**
 * How the memory benchmark scores a ranking (spec: "How we know it is better: the memory benchmark"). Pure functions,
 * so the unit test in bench.test.ts can check them on hand-made rankings.
 */

export const Q_TYPES = ["paraphrase", "keyword", "stale", "project", "time", "link", "thai", "none"] as const;
export type QType = (typeof Q_TYPES)[number];

export interface Question {
  id: string;
  type: QType;
  query?: string;
  project?: string;
  since?: string;
  until?: string;
  /** Memory path → grade: 2 is the answer, 1 is useful. Empty for `none` questions. */
  relevant: Record<string, 1 | 2>;
  /** Replaced or ended memories that must not rank above the best answer. */
  mustNotOutrank?: string[];
}

export interface Scores {
  hit3: number;
  mrr: number;
  ndcg10: number;
  staleRate: number;
  emptyRate: number;
  p95ms: number;
}

/** One question's answer: the ranked paths, and whether recall said it matched nothing. */
export interface Answer {
  paths: string[];
  nothingMatched?: boolean;
}

/** A `none` question is answered right by an empty result or an honest "nothing matched". */
const honestNone = (a: Answer) => a.paths.length === 0 || a.nothingMatched === true;
const isNone = (q: Question) => Object.keys(q.relevant).length === 0;

/** 1 when some grade-2 path is in the top 3. */
export function hitAt3(q: Question, a: Answer): number {
  if (isNone(q)) return honestNone(a) ? 1 : 0;
  return a.paths.slice(0, 3).some((p) => q.relevant[p] === 2) ? 1 : 0;
}

/** 1 / rank of the first relevant path (grade 1 or 2), or 0. */
export function reciprocalRank(q: Question, a: Answer): number {
  if (isNone(q)) return honestNone(a) ? 1 : 0;
  const i = a.paths.findIndex((p) => q.relevant[p] !== undefined);
  return i < 0 ? 0 : 1 / (i + 1);
}

/** nDCG@10 with gain = grade (2 or 1) and a log2(rank + 1) discount. */
export function ndcgAt10(q: Question, a: Answer): number {
  if (isNone(q)) return honestNone(a) ? 1 : 0;
  const dcg = (grades: number[]) => grades.slice(0, 10).reduce((sum, g, i) => sum + g / Math.log2(i + 2), 0);
  const ideal = dcg(Object.values(q.relevant).sort((x, y) => y - x));
  return dcg(a.paths.map((p) => q.relevant[p] ?? 0)) / ideal;
}

/** True when a `mustNotOutrank` path ranks above the best grade-2 path (a missing answer ranks last). */
export function staleWins(q: Question, a: Answer): boolean {
  const rank = (p: string) => {
    const i = a.paths.indexOf(p);
    return i < 0 ? Infinity : i;
  };
  const best = Math.min(...Object.entries(q.relevant).flatMap(([p, g]) => (g === 2 ? [rank(p)] : [])), Infinity);
  return (q.mustNotOutrank ?? []).some((p) => rank(p) < best);
}

/** The 95th percentile (nearest rank). */
export function p95(ms: number[]): number {
  if (ms.length === 0) return 0;
  const sorted = [...ms].sort((x, y) => x - y);
  return sorted[Math.ceil(0.95 * sorted.length) - 1]!;
}

const mean = (xs: number[]) => (xs.length === 0 ? 0 : xs.reduce((s, x) => s + x, 0) / xs.length);

/**
 * The scores of a set of answered questions:
 * - hit3, mrr and ndcg10 average over every question;
 * - staleRate is over the questions that have `mustNotOutrank`;
 * - emptyRate is over the questions that have an answer;
 * - p95ms is over the timings given (none: 0).
 */
export function score(rows: { q: Question; a: Answer; ms?: number }[]): Scores {
  const trapped = rows.filter((r) => (r.q.mustNotOutrank ?? []).length > 0);
  const answerable = rows.filter((r) => !isNone(r.q));
  return {
    hit3: mean(rows.map((r) => hitAt3(r.q, r.a))),
    mrr: mean(rows.map((r) => reciprocalRank(r.q, r.a))),
    ndcg10: mean(rows.map((r) => ndcgAt10(r.q, r.a))),
    staleRate: mean(trapped.map((r) => (staleWins(r.q, r.a) ? 1 : 0))),
    emptyRate: mean(answerable.map((r) => (r.a.paths.length === 0 ? 1 : 0))),
    p95ms: p95(rows.flatMap((r) => (r.ms === undefined ? [] : [r.ms]))),
  };
}
