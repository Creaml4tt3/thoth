/**
 * `recall` (ADR-0061, spec parts 1, 3, 5, 6 and 7): ranks memories by how many of the query's words they hold, knows
 * which memories are replaced or ended, stays on a project, briefs a new agent, and follows one hop along links.
 *
 * Coverage is counted here, on the memories `loadMemories` already holds, not in the index: the closed-app path
 * (`closed.rs`) has no index and must rank the same way. Words in spaced scripts match by word prefix, as the word
 * index does; a run of Thai (or another script written without spaces) is cut into words and each counts when the
 * memory's text contains it, as the trigram index does.
 */
import { collisionKey } from "@thoth/domain";
import { tokenize } from "./search-query.ts";
import { RECENT_WORK_DAYS, ageDays, loadMemories, matches, newestFirst, readAtStart, untilTime, type Memory, type MemoryFilter } from "./memory.ts";
import type { Vault } from "./vault.ts";
import { closest, fuse, type MeaningOptions } from "./memory-meaning.ts";

export * from "./memory-meaning.ts";

export interface Recalled extends Memory {
  /**
   * Higher is better, so Spaces can be merged by it: the share of the query found, 0 to 1, each word weighted by how few
   * memories hold it and doubled in a field; times 1.5 for a memory of the `project`. 0 without a query.
   */
  score: number;
  /** Query words found, of the query's words (stop words left out). 0 of 0 without a query. */
  matched: number;
  of: number;
  /** Half the words or fewer matched (1 of 2 is weak): comes after every stronger result. */
  weak: boolean;
  /** The live memory in the same folder that says `replaces:` this one. */
  replacedBy: { id: string; path: string; title: string; updated: string } | null;
  /** `until`, when it is in the past. */
  ended: string | null;
  /** The title of the result this one was reached from along a `[[link]]`. */
  linkedFrom: string | null;
  /** Found by meaning only: no word of the query is in it. */
  meaningOnly?: true;
}

export interface RecallResult {
  about: Memory | null;
  memories: Recalled[];
  total: number;
  /** What `project` held back, by area. */
  heldBack: Record<string, number>;
  /** The query matched nothing: `memories` is the start-of-session set. */
  nothingMatched: boolean;
  /** Every area, when `project` matched no memory (and nothing was held back). */
  unknownProject: string[] | null;
}

export interface RecallArgs extends MemoryFilter {
  query?: string;
  /** The repo or project the agent works in: scopes `work` and `reference` memories to it. */
  project?: string;
  limit: number;
  folder?: string;
  /** Only the replaced memories. */
  replaced?: boolean;
  /** Meaning search (Phase 2): merged with the word ranking when given. */
  meaning?: MeaningOptions;
}

/** Words that carry no meaning in a question, so "how do I" does not dilute coverage: NLTK's English list, and a few more. */
const STOP_WORDS = new Set(
  (
    "i me my myself we our ours ourselves you you're you've you'll you'd your yours yourself yourselves he him his himself she " +
    "she's her hers herself it it's its itself they them their theirs themselves what which who whom this that that'll these " +
    "those am is are was were be been being have has had having do does did doing a an the and but if or because as until " +
    "while of at by for with about against between into through during before after above below to from up down in out on off " +
    "over under again further then once here there when where why how all any both each few more most other some such no nor " +
    "not only own same so than too very s t can will just don don't should should've now d ll m o re ve y ain aren aren't " +
    "couldn couldn't didn didn't doesn doesn't hadn hadn't hasn hasn't haven haven't isn isn't ma mightn mightn't mustn " +
    "mustn't needn needn't shan shan't shouldn shouldn't wasn wasn't weren weren't won won't wouldn wouldn't " +
    "would could i'm i've i'd i'll we're what's that's there's let's"
  ).split(" "),
);
/** Words of a spaced script score more in the title, topic, tags or `asks` than in the text. */
const FIELD_WEIGHT = 2;
/** With `project`, a memory of that project scores this much more than one about the user or no project. */
const PROJECT_WEIGHT = 1.5;
/** Memories reached along links from the top results: at most this many, from the top `HOP_FROM`. */
const MAX_HOPS = 3;
const HOP_FROM = 3;
/** Scripts written without spaces: matched inside the text, the way the trigram index matches. */
const UNSPACED = /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });
const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC").replace(/’/g, "'").toLowerCase();
const words = (s: string) => [...segmenter.segment(fold(s))].flatMap((w) => (w.isWordLike ? [w.segment] : []));

/** A spaced word cut to the part every form shares (`stickers` → `sticker`, `pricing` → `pric`), to match as a prefix. */
function stem(word: string): string {
  const w = word.replace(/'s$/, "");
  if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith("ied")) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith("ies")) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith("ed")) return w.slice(0, -2);
  if (w.length > 4 && /(s|x|z|ch|sh)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !/(ss|us|is)$/.test(w)) return w.slice(0, -1);
  return w;
}

interface Term {
  word: string;
  unspaced: boolean;
}

/** The query's words to count: from `tokenize`, cut into words (Thai too), stop words and repeats dropped. */
function recallTerms(query: string): Term[] {
  const out = new Map<string, Term>();
  for (const w of tokenize(query).flatMap(words)) {
    if (STOP_WORDS.has(w)) continue;
    const unspaced = UNSPACED.test(w);
    const word = unspaced ? w : stem(w);
    if (word !== "") out.set(word, { word, unspaced });
  }
  return [...out.values()];
}

/** A memory's words and text, kept while the memory object is (`loadMemories` reuses it until the file changes). */
const indexed = new WeakMap<Memory, { field: string; fieldWords: string[]; body: string; bodyWords: string[] }>();
function indexOf(m: Memory) {
  let got = indexed.get(m);
  if (!got) {
    const field = [m.title, m.topic ?? "", m.tags.join(" "), m.asks.join(" ")].join("\n");
    got = { field: fold(field), fieldWords: [...new Set(words(field))], body: fold(m.text), bodyWords: [...new Set(words(m.text))] };
    indexed.set(m, got);
  }
  return got;
}

/** Where a memory holds a term: 2 in a field, 1 in the text, 0 not at all. */
function holds(m: Memory, t: Term): 0 | 1 | 2 {
  const i = indexOf(m);
  if (t.unspaced) return i.field.includes(t.word) ? 2 : i.body.includes(t.word) ? 1 : 0;
  return i.fieldWords.some((w) => w.startsWith(t.word)) ? 2 : i.bodyWords.some((w) => w.startsWith(t.word)) ? 1 : 0;
}

const key = (s: string) => s.toLowerCase().replace(/\s+/g, "");

/** The area a memory belongs to: its topic before the first `/` (the whole topic when it has none). */
export function memoryArea(m: Pick<Memory, "topic">): string | null {
  const area = m.topic?.split("/")[0]!.trim();
  return area ? area : null;
}

/** A memory belongs to a project by its area, its whole topic or a tag; case and spaces ignored. */
export function inProject(m: Pick<Memory, "topic" | "tags">, project: string): boolean {
  const p = key(project);
  return (m.topic !== null && (key(memoryArea(m) ?? "") === p || key(m.topic) === p)) || m.tags.some((t) => key(t) === p);
}

/** Has a project at all: a topic or a tag. */
const hasProject = (m: Pick<Memory, "topic" | "tags">) => memoryArea(m) !== null || m.tags.length > 0;
/** Only work and reference are about a project; the rest is about the user (spec part 5). */
const scoped = (m: Pick<Memory, "kind">) => m.kind === "work" || m.kind === "reference";

/**
 * What `recall` finds. With a query: the memories holding any of its words, the most first, weak matches after strong
 * ones, up to 3 linked memories right after the results they were reached from, replaced and ended memories last. Without one (or when the
 * query matched nothing): the start-of-session set, replaced and ended memories left out; with `project`, the brief.
 * About me comes separately.
 */
export async function recallMemories(
  vault: Parameters<typeof loadMemories>[0] & Pick<Vault, "backlinks" | "outgoingLinks">,
  args: RecallArgs,
  now: Date,
): Promise<RecallResult> {
  const folder = await loadMemories(vault, args.folder);
  const all = folder.memories;

  const recalled = recaller(all, now);

  // Project scope: an unknown project scopes nothing and lists the areas instead.
  const project = args.project?.trim() ? args.project : undefined;
  const known = project !== undefined && all.some((m) => inProject(m, project));
  const unknownProject = project !== undefined && !known ? [...new Set(all.flatMap((m) => memoryArea(m) ?? []))].sort() : null;
  const heldBack: Record<string, number> = {};
  const inScope = (m: Memory) => !known || !scoped(m) || !hasProject(m) || inProject(m, project!);
  /** In scope, or counted as held back by its area. */
  const keep = (m: Memory) => {
    if (inScope(m)) return true;
    const area = memoryArea(m) ?? m.tags[0]!;
    heldBack[area] = (heldBack[area] ?? 0) + 1;
    return false;
  };
  const filtered = (list: Recalled[]) => list.filter((r) => matches(r, args) && (args.replaced ? r.replacedBy !== null : true));

  const terms = args.query ? recallTerms(args.query) : [];
  let ranked: Recalled[] = [];
  let nothingMatched = false;
  if (terms.length > 0) {
    const byWords = rank(all, terms, recalled, (m) => (known && inProject(m, project!) ? PROJECT_WEIGHT : 1));
    const merged = args.meaning ? await withMeaning(args.meaning, args.query!, all, byWords, (m, weak) => recalled(m, { of: terms.length, meaningOnly: true, weak })) : byWords;
    const hits = filtered(merged).filter(keep);
    nothingMatched = hits.length === 0;
    ranked = nothingMatched ? [] : await hop(vault, hits, all, (m) => recalled(m, { of: terms.length }), (r) => !old(r) && matches(r, args) && !args.replaced && inScope(r));
  }
  if (terms.length === 0 || nothingMatched) {
    if (args.query) nothingMatched = true;
    for (const k of Object.keys(heldBack)) delete heldBack[k];
    const start = filtered(all.map((m) => recalled(m)))
      .filter((r) => args.replaced || !old(r))
      .filter(keep);
    ranked = known ? brief(start, project!, now) : start.sort((a, b) => Number(readAtStart(b, now)) - Number(readAtStart(a, now)) || newestFirst(a, b));
  }

  let about = folder.about;
  if (about?.text === "" || (terms.length > 0 && !nothingMatched && about && !terms.some((t) => holds(about!, t) > 0))) about = null;
  return { about, memories: ranked.slice(0, args.limit), total: ranked.length, heldBack, nothingMatched, unknownProject };
}

/** The memory `ref` names among `all`: its id, or its path (leading `/` and case ignored), as `replaces:` names one. */
export function memoryByRef(all: readonly Memory[]): (ref: string) => Memory | undefined {
  const byRef = new Map<string, Memory>();
  for (const m of all) byRef.set(m.id, m).set(collisionKey(m.path), m);
  return (ref) => byRef.get(ref) ?? byRef.get(collisionKey(ref.replace(/^\/+/, "")));
}

/**
 * Which live memory replaces which (spec part 3): a memory is replaced while another in the same folder says
 * `replaces:` its id or path; the newest such one replaces it. Worked out from the files, never stored on the old one.
 */
export function replacers(all: readonly Memory[]): Map<Memory, Memory> {
  const find = memoryByRef(all);
  const replacer = new Map<Memory, Memory>();
  for (const o of all) {
    const m = o.replaces === null ? undefined : find(o.replaces);
    const by = m && replacer.get(m);
    if (m && m !== o && (!by || newestFirst(o, by) < 0)) replacer.set(m, o);
  }
  return replacer;
}

/** `until`, when it is before `now`: the memory has ended. */
export const endedAt = (m: Pick<Memory, "until">, now: Date): string | null => (m.until !== null && untilTime(m.until) <= now.getTime() ? m.until : null);

type Recaller = (m: Memory, extra?: Partial<Recalled>) => Recalled;

/** A memory of `all` as recall gives it: replaced or ended worked out, the rest of `extra` added. */
function recaller(all: readonly Memory[], now: Date): Recaller {
  const replacer = replacers(all);
  return (m, extra = {}) => {
    const by = replacer.get(m);
    const replacedBy = by ? { id: by.id, path: by.path, title: by.title, updated: by.updated } : null;
    return { ...m, score: 0, matched: 0, of: 0, weak: false, replacedBy, ended: endedAt(m, now), linkedFrom: null, ...extra };
  };
}

const old = (r: Recalled) => r.replacedBy !== null || r.ended !== null;

/** The word ranking and the memories close in meaning, fused; replaced and ended memories still last (spec part 5). */
async function withMeaning(options: MeaningOptions, query: string, all: readonly Memory[], byWords: Recalled[], meaningOnly: (m: Memory, weak: boolean) => Recalled): Promise<Recalled[]> {
  const found = await closest(options, query, all.map((m) => m.path));
  if (found.length === 0) return byWords;
  const near = found.map(([p]) => p);
  const sim = new Map(found);
  const word = new Map(byWords.map((r) => [r.path, r]));
  const byPath = new Map(all.map((m) => [m.path, m]));
  // A weak word match is weak evidence: it joins the fusion only when meaning finds it too, and otherwise comes after.
  const strong = byWords.filter((r) => !r.weak).map((r) => r.path);
  const fused = fuse(strong, near, options.k);
  const weakOnly = byWords.filter((r) => r.weak && !fused.includes(r.path)).map((r) => r.path);
  const close = new Set(near);
  const merged = [...fused, ...weakOnly].flatMap((p) => {
    const w = word.get(p);
    // Meaning backs a weak word match: it is a match, not a `weak match`.
    const r = w ? (w.weak && close.has(p) && sim.get(p)! >= (options.sure ?? 0) ? { ...w, weak: false } : w) : byPath.has(p) ? meaningOnly(byPath.get(p)!, sim.get(p)! < (options.sure ?? 0)) : undefined;
    return r ? [r] : [];
  });
  return merged.sort((a, b) => Number(old(a)) - Number(old(b)));
}

/**
 * The ranking (spec part 1): every memory of `all` holding any of `terms`, by the share of the query found, times
 * `boost`; weak matches after strong ones, replaced and ended memories last.
 */
function rank(all: readonly Memory[], terms: Term[], recalled: Recaller, boost: (m: Memory) => number): Recalled[] {
  // A word few memories hold says more than one most hold.
  const found = all.map((m) => ({ m, where: terms.map((t) => holds(m, t)) })).filter((f) => f.where.some((w) => w > 0));
  const weight = terms.map((_, i) => Math.log(1 + (all.length + 1) / (1 + found.filter((f) => f.where[i]! > 0).length)));
  const most = weight.reduce((s, w) => s + w * FIELD_WEIGHT, 0);
  const hits = found.map(({ m, where }) => {
    const matched = where.filter((w) => w > 0).length;
    const score = (where.reduce<number>((s, w, i) => s + w * weight[i]!, 0) / most) * boost(m);
    return recalled(m, { score, matched, of: terms.length, weak: matched * 2 <= terms.length });
  });
  const order = (r: Recalled) => (old(r) ? 2 : r.weak ? 1 : 0);
  return hits.sort((a, b) => order(a) - order(b) || b.score - a.score || newestFirst(a, b));
}

/** Memories of `all` like `text` (spec part 4): the recall ranking on it, best first. */
export function similarMemories(all: readonly Memory[], text: string, now: Date): Recalled[] {
  const terms = recallTerms(text);
  return terms.length === 0 ? [] : rank(all, terms, recaller(all, now), () => 1);
}

/** The brief (spec part 6): the overview, preferences (stated first), the project's work of the last 30 days, the rest. */
function brief(start: Recalled[], project: string, now: Date): Recalled[] {
  const group = (r: Recalled) => {
    if (r.topic !== null && key(r.topic) === key(project)) return 0;
    if (r.kind === "preference") return r.certainty === "stated" ? 1 : 2;
    if (r.kind === "work" && inProject(r, project) && ageDays(r, now) <= RECENT_WORK_DAYS) return 3;
    return readAtStart(r, now) ? 4 : 5;
  };
  return start.sort((a, b) => group(a) - group(b) || newestFirst(a, b));
}

/**
 * One hop along links (spec part 7): up to 3 memories linked to or from the top 3 results, each placed right after the
 * result it was reached from and marked with its title. A memory already above that place is not repeated; one further
 * down moves up.
 */
async function hop(
  vault: Pick<Vault, "backlinks" | "outgoingLinks">,
  hits: Recalled[],
  all: Memory[],
  recalled: (m: Memory) => Recalled,
  allowed: (r: Recalled) => boolean,
): Promise<Recalled[]> {
  const byPath = new Map(all.map((m) => [collisionKey(m.path), m]));
  const after = new Map<string, Recalled[]>();
  const added = new Set<string>();
  for (const [i, from] of hits.slice(0, HOP_FROM).entries()) {
    if (from.replacedBy !== null || from.ended !== null) continue;
    const above = new Set(hits.slice(0, i + 1).map((r) => r.path));
    const near: string[] = [];
    try {
      for (const l of await vault.outgoingLinks(from.path)) if (l.targetPath) near.push(l.targetPath);
    } catch {
      // gone since the folder was read
    }
    for (const b of await vault.backlinks(from.path)) near.push(b.sourcePath);
    for (const path of near) {
      if (added.size >= MAX_HOPS) break;
      const m = byPath.get(collisionKey(path));
      if (!m || above.has(m.path) || added.has(m.path)) continue;
      const r = hits.find((h) => h.path === m.path) ?? recalled(m);
      if (!allowed(r)) continue;
      added.add(m.path);
      after.set(from.path, [...(after.get(from.path) ?? []), { ...r, linkedFrom: from.title }]);
    }
  }
  return hits.flatMap((r) => (added.has(r.path) ? [] : [r, ...(after.get(r.path) ?? [])]));
}
