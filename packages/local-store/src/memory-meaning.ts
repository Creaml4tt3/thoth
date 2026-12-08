/**
 * Meaning search for `recall` (Phase 2 spec part 5): memories close to the question in meaning, merged with the word
 * ranking by reciprocal rank fusion. The vectors come from outside (the meaning module, or the benchmark's file), so
 * this file only merges.
 */

/** Cosine similarity of the query to each memory path; a path it has no vector for is missing. `null`: no meaning. */
export interface MeaningSource {
  similar(query: string, paths: readonly string[]): Promise<Map<string, number> | null>;
}

export interface MeaningOptions {
  source: MeaningSource;
  /** A memory closer than this counts as found; measured per model on the benchmark's `none` questions. */
  floor: number;
  /** The fusion constant; 60 is the usual one. */
  k?: number;
  /** A memory found by meaning alone and less close than this is a `weak match`: shown, but recall says no good match. */
  sure?: number;
}

/** Two best-first lists merged by reciprocal rank fusion: each place adds 1 / (k + rank). Ties keep word order first. */
export function fuse(word: readonly string[], meaning: readonly string[], k = 60): string[] {
  const score = new Map<string, number>();
  for (const list of [word, meaning]) list.forEach((key, i) => score.set(key, (score.get(key) ?? 0) + 1 / (k + i + 1)));
  const first = [...new Set([...word, ...meaning])];
  return first.sort((a, b) => score.get(b)! - score.get(a)! || first.indexOf(a) - first.indexOf(b));
}

/** The paths at or above `floor` with their similarity, closest first; `[]` when the source has nothing or fails. */
export async function closest(options: MeaningOptions, query: string, paths: readonly string[]): Promise<[string, number][]> {
  let sims: Map<string, number> | null;
  try {
    sims = await options.source.similar(query, paths);
  } catch {
    return [];
  }
  if (!sims) return [];
  return [...sims].filter(([, s]) => s >= options.floor).sort((a, b) => b[1] - a[1]);
}
