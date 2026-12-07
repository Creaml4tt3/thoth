import type { SearchHit } from "@thoth/local-store";

/**
 * Meaning's answer (`full`: the words and meaning fused by `Vault.search`) arriving after the words' hits (`shown`) are
 * on screen. Until the person has moved the highlight, the fused order is taken and the highlight follows its page by
 * path. After that, the rows do not move: only the hits not shown yet are added below. `active` is the highlighted row
 * in `hits` (0 when nothing was highlighted).
 */
export function mergeMeaning(shown: readonly SearchHit[], full: readonly SearchHit[], opts: { moved: boolean; highlighted?: string | undefined }): { hits: SearchHit[]; active: number } {
  const keepsPlace = opts.moved || (opts.highlighted !== undefined && !full.some((h) => h.path === opts.highlighted));
  const seen = new Set(shown.map((h) => h.path));
  const hits = keepsPlace ? [...shown, ...full.filter((h) => !seen.has(h.path))] : [...full];
  return { hits, active: Math.max(0, hits.findIndex((h) => h.path === opts.highlighted)) };
}
