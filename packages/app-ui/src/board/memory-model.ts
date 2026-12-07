/**
 * The Board's Memory layer as data (spec 2026-11-25 §3): memory cards, real strings to the pages a memory links, dotted
 * strings to pages it only mentions, one badge per agent, and topic areas. Pure: the desktop builds `MemoryInput` from
 * its memories (app-ui cannot read the vault), and mentions come in already matched (`matchMentions`, which may run in
 * a worker), so one new memory costs one memory's scan and never a layout.
 */
import { compileMentionPatterns, findMentionsCompiled, type CompiledName, type Mention } from "../connections/mentions.ts";
import type { BoardString, Graph } from "./model.ts";

export type MemoryKind = "profile" | "preference" | "work" | "people" | "reference" | "note";

/** One memory as the Board needs it. */
export interface MemoryInput {
  path: string;
  title: string;
  kind: MemoryKind;
  /** `agentOf`. */
  agent: string;
  stated: boolean;
  /** Older than its kind's check age. */
  stale: boolean;
  /** A live memory replaces it, or its `until` has passed: drawn faded like a stale one, with this word. */
  past?: "replaced" | "ended" | undefined;
  ageDays: number;
  /** `areaOf(topic)`. */
  area: string | null;
  /** The memory's text (no frontmatter): what mentions are looked for in. */
  text: string;
  /** Changes with the text: the mention cache's key. */
  hash: string;
}

export interface MemoryCard extends Omit<MemoryInput, "text" | "hash"> {
  x: number;
  y: number;
}

/** A page a memory names without linking it: a hint drawn dotted, linked only when the user says so. */
export interface MentionString {
  from: string;
  to: string;
  /** The page title it matched. */
  name: string;
  mention: Pick<Mention, "start" | "text" | "occurrence">;
}

export interface AgentBadge {
  name: string;
  count: number;
  /** The agents it stands for: itself, or every agent in "Others". */
  agents: string[];
}

export interface TopicArea {
  area: string;
  count: number;
  paths: string[];
}

/** Titles shorter than this are not matched in memories: too many false hits. */
const MIN_TITLE = 4;
/** The most-linked pages looked for. */
const MAX_TITLES = 300;
const MAX_PER_MEMORY = 5;
const MIN_AREA = 5;
const MAX_AREAS = 8;
const MAX_BADGES = 12;
export const OTHERS = "Others";

const AGENTS: Record<string, string> = { "claude-code": "Claude Code", codex: "Codex", chatgpt: "ChatGPT", "claude-ai": "Claude", cursor: "Cursor" };

/** The agent a memory came from: its `from-<agent>` tag (an import), else the app that wrote it, else "You". */
export function agentOf(m: { tags: readonly string[]; source: string | null | undefined }): string {
  const from = m.tags.find((t) => t.startsWith("from-") && t.length > 5)?.slice(5);
  if (from) return AGENTS[from] ?? from;
  return m.source?.trim() || "You";
}

/** The part of a topic before its first "/", or null. */
/**
 * A short mark for each agent name, distinct among `names` (Claude Code and Codex must not both be "C"): the initials
 * of a name of several words ("CC"), else its first two letters ("Co"); one more letter while two marks are the same.
 */
export function agentMarks(names: readonly string[]): Map<string, string> {
  const base = (name: string) => {
    const words = name.trim().split(/\s+/).filter(Boolean);
    return words.length > 1 ? words.map((w) => [...w][0]!).join("") : [...name.trim()].slice(0, 2).join("");
  };
  const marks = new Map(names.map((n) => [n, base(n)]));
  for (let extra = 1; extra <= 3; extra++) {
    const seen = new Map<string, number>();
    for (const m of marks.values()) seen.set(m.toLocaleLowerCase(), (seen.get(m.toLocaleLowerCase()) ?? 0) + 1);
    let clash = false;
    for (const [n, m] of marks)
      if (seen.get(m.toLocaleLowerCase())! > 1) {
        clash = true;
        marks.set(n, [...n.replace(/\s+/g, "")].slice(0, base(n).length + extra).join(""));
      }
    if (!clash) break;
  }
  for (const [n, m] of marks) marks.set(n, [...m].map((ch, i) => (i === 0 ? ch.toLocaleUpperCase() : ch)).join(""));
  return marks;
}

export function areaOf(topic: string | null | undefined): string | null {
  return topic?.split("/")[0]!.trim() || null;
}

export interface MentionCandidate {
  path: string;
  title: string;
  degree: number;
}

/** The pages memories are matched against: titles of 4 characters or more that only one page has, the 300 most linked. */
export function mentionCandidates(graph: Graph): MentionCandidate[] {
  const degree = new Map<string, number>();
  for (const { from, to } of graph.links) {
    if (from === to) continue;
    degree.set(from, (degree.get(from) ?? 0) + 1);
    degree.set(to, (degree.get(to) ?? 0) + 1);
  }
  const byTitle = new Map<string, number>();
  for (const p of graph.pages) byTitle.set(p.title.trim().toLocaleLowerCase(), (byTitle.get(p.title.trim().toLocaleLowerCase()) ?? 0) + 1);
  return graph.pages
    .filter((p) => [...p.title.trim()].length >= MIN_TITLE && byTitle.get(p.title.trim().toLocaleLowerCase()) === 1)
    .map((p) => ({ path: p.path, title: p.title.trim(), degree: degree.get(p.path) ?? 0 }))
    .sort((a, b) => b.degree - a.degree || a.path.localeCompare(b.path))
    .slice(0, MAX_TITLES);
}

/** What `matchMentions` is asked: plain data, so it can cross to a worker. `id` orders requests. */
export interface MentionRequest {
  id: number;
  titles: readonly MentionCandidate[];
  memories: readonly { path: string; hash: string; text: string }[];
}
export interface MentionResult {
  id: number;
  byPath: Map<string, MentionString[]>;
}

/**
 * A matcher that keeps its work: patterns compiled once per set of titles, each memory's mentions kept while its hash
 * and the titles stay the same. The caller drops a result whose `id` is older than its last request.
 */
export function mentionMatcher(): (request: MentionRequest) => MentionResult {
  let titlesKey = "";
  let compiled: CompiledName[] = [];
  let pathOf = new Map<string, string>();
  let cache = new Map<string, { hash: string; found: MentionString[] }>();
  return ({ id, titles, memories }) => {
    const key = titles.map((t) => `${t.path}\n${t.title}`).join("\n\n");
    if (key !== titlesKey) {
      titlesKey = key;
      compiled = compileMentionPatterns(titles.map((t) => t.title));
      pathOf = new Map(titles.map((t) => [t.title, t.path]));
      cache = new Map();
    }
    const byPath = new Map<string, MentionString[]>();
    const kept = new Map<string, { hash: string; found: MentionString[] }>();
    for (const m of memories) {
      let entry = cache.get(m.path);
      if (entry?.hash !== m.hash) {
        const seen = new Set<string>();
        const found: MentionString[] = [];
        for (const hit of findMentionsCompiled(m.text, compiled)) {
          const to = pathOf.get(hit.name);
          if (!to || to === m.path || seen.has(to)) continue;
          seen.add(to);
          found.push({ from: m.path, to, name: hit.name, mention: { start: hit.start, text: hit.text, occurrence: hit.occurrence } });
          if (found.length === MAX_PER_MEMORY) break;
        }
        entry = { hash: m.hash, found };
      }
      kept.set(m.path, entry);
      byPath.set(m.path, entry.found);
    }
    cache = kept;
    return { id, byPath };
  };
}

/** One-off matching (tests, and the fallback when no worker is wanted). */
export const matchMentions = (request: MentionRequest): MentionResult => mentionMatcher()(request);

/** Cards, real strings from memories to pages, dotted strings for mentions, badges and glowing areas. */
export function memoryLayer(
  graph: Graph,
  memories: readonly MemoryInput[],
  mentions: ReadonlyMap<string, readonly MentionString[]>,
): { cards: MemoryCard[]; links: BoardString[]; dotted: MentionString[]; badges: AgentBadge[]; areas: TopicArea[] } {
  const pages = new Set(graph.pages.map((p) => p.path));
  const mine = new Set(memories.map((m) => m.path));
  const cards = memories.map(({ text: _t, hash: _h, ...m }) => ({ ...m, x: 0, y: 0 }));

  const seen = new Set<string>();
  const links: BoardString[] = [];
  for (const { from, to } of graph.links) {
    const [memory, other] = mine.has(from) ? [from, to] : mine.has(to) ? [to, from] : [null, null];
    if (!memory || !other || memory === other || !pages.has(other)) continue;
    const [a, b] = memory < other ? [memory, other] : [other, memory];
    if (seen.has(`${a}\n${b}`)) continue;
    seen.add(`${a}\n${b}`);
    links.push({ from: a, to: b });
  }
  const dotted = memories.flatMap((m) =>
    (mentions.get(m.path) ?? []).filter((d) => pages.has(d.to) && !seen.has(m.path < d.to ? `${m.path}\n${d.to}` : `${d.to}\n${m.path}`)),
  );

  const perAgent = new Map<string, number>();
  for (const m of memories) perAgent.set(m.agent, (perAgent.get(m.agent) ?? 0) + 1);
  let agents = [...perAgent].map(([name, count]) => ({ name, count, agents: [name] }));
  if (agents.length > MAX_BADGES) {
    const bySize = [...agents].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    const rest = bySize.slice(MAX_BADGES - 1);
    agents = [...bySize.slice(0, MAX_BADGES - 1), { name: OTHERS, count: rest.reduce((n, a) => n + a.count, 0), agents: rest.map((a) => a.name).sort() }];
  }
  const badges = agents.sort((a, b) => (a.name === OTHERS ? 1 : b.name === OTHERS ? -1 : a.name.localeCompare(b.name)));

  const perArea = new Map<string, string[]>();
  for (const m of memories) if (m.area) perArea.set(m.area, [...(perArea.get(m.area) ?? []), m.path]);
  const areas = [...perArea]
    .filter(([, paths]) => paths.length >= MIN_AREA)
    .map(([area, paths]) => ({ area, count: paths.length, paths }))
    .sort((a, b) => b.count - a.count || a.area.localeCompare(b.area))
    .slice(0, MAX_AREAS);

  return { cards, links, dotted, badges, areas };
}
