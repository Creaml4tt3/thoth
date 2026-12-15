// The Board's Memory layer as data (spec 2026-11-25 §3): which agent, topic areas, real and dotted strings, badges.
import { describe, expect, it } from "vitest";
import { findMentions, findMentionsCompiled, compileMentionPatterns } from "../src/connections/mentions.ts";
import { agentMarks, agentOf, areaOf, matchMentions, memoryLayer, mentionCandidates, mentionMatcher, type MemoryInput } from "../src/board/memory-model.ts";
import type { Graph } from "../src/board/model.ts";

const page = (path: string) => ({ id: path, path, title: path.replace(/^.*\//, "").replace(/\.md$/, ""), tags: [], excerpt: "", modifiedMs: 0 });
const memory = (path: string, over: Partial<MemoryInput> = {}): MemoryInput => ({
  path,
  title: path.replace(/^.*\//, "").replace(/\.md$/, ""),
  kind: "note",
  agent: "Claude Code",
  stated: false,
  stale: false,
  ageDays: 1,
  area: null,
  text: "",
  hash: path,
  ...over,
});

describe("agentOf", () => {
  it("takes the from- tag, then the source, then You", () => {
    expect(agentOf({ tags: ["imported", "from-codex"], source: "Claude Code" })).toBe("Codex");
    expect(agentOf({ tags: ["from-claude-code"], source: "x" })).toBe("Claude Code");
    expect(agentOf({ tags: [], source: "Cursor" })).toBe("Cursor");
    expect(agentOf({ tags: [], source: "" })).toBe("You");
  });
});

describe("areaOf", () => {
  it("is the topic before the first slash", () => {
    expect(areaOf("thoth/updates")).toBe("thoth");
    expect(areaOf("writing")).toBe("writing");
    expect(areaOf(null)).toBeNull();
    expect(areaOf("  /x")).toBeNull();
  });
});

describe("matchMentions", () => {
  const graph: Graph = {
    pages: ["Roadmap.md", "Plan.md", "a/Plan.md", "Ops.md", "Atlas.md", "Bangkok Office.md"].map(page),
    links: [{ from: "Roadmap.md", to: "Ops.md" }],
  };
  const titles = mentionCandidates(graph);

  it("finds titles of 4 characters or more, never one two pages share", () => {
    const found = matchMentions({ id: 1, titles, memories: [{ path: "M/a.md", hash: "h", text: "See the roadmap and the plan, and Ops." }] });
    expect(found.byPath.get("M/a.md")!.map((m) => m.to)).toEqual(["Roadmap.md"]);
  });

  it("finds at most 5 a memory", () => {
    const many: Graph = { pages: Array.from({ length: 8 }, (_, i) => page(`Topic${i}.md`)), links: [] };
    const text = Array.from({ length: 8 }, (_, i) => `Topic${i}`).join(" and ");
    expect(matchMentions({ id: 1, titles: mentionCandidates(many), memories: [{ path: "m.md", hash: "h", text }] }).byPath.get("m.md")).toHaveLength(5);
  });

  it("takes the 300 most linked pages", () => {
    const pages = Array.from({ length: 310 }, (_, i) => page(`Page number ${String(i).padStart(3, "0")}.md`));
    const links = pages.slice(0, 300).map((p) => ({ from: p.path, to: pages[(pages.indexOf(p) + 1) % 300]!.path }));
    const candidates = mentionCandidates({ pages, links });
    expect(candidates).toHaveLength(300);
    expect(candidates.some((c) => c.path === "Page number 305.md")).toBe(false);
  });

  it("finds with compiled patterns what findMentions finds", () => {
    const text = "Plans for the Bangkok Office in Bangkok, and [[Atlas]] not twice: atlas.";
    const names = ["Bangkok Office", "Bangkok", "Atlas"];
    expect(findMentionsCompiled(text, compileMentionPatterns(names))).toEqual(findMentions(text, names));
  });

  it("keeps a memory's mentions while its text and the titles stay the same", () => {
    const match = mentionMatcher();
    const memories = [{ path: "m.md", hash: "h1", text: "the roadmap" }];
    const first = match({ id: 1, titles, memories }).byPath.get("m.md");
    expect(match({ id: 2, titles: [...titles], memories }).byPath.get("m.md")).toBe(first);
    expect(match({ id: 3, titles, memories: [{ path: "m.md", hash: "h2", text: "the plan" }] }).byPath.get("m.md")).not.toBe(first);
  });
});

describe("memoryLayer", () => {
  const graph: Graph = {
    pages: [page("Plan.md"), page("Roadmap.md"), page("M/a.md"), page("M/b.md")],
    links: [
      { from: "M/a.md", to: "Plan.md" },
      { from: "M/a.md", to: "Gone.md" },
    ],
  };

  it("draws a real string to a linked page, none to a page not in the graph, and dotted ones for mentions", () => {
    const dotted = new Map([["M/b.md", [{ from: "M/b.md", to: "Roadmap.md", name: "Roadmap", mention: { start: 4, text: "roadmap", occurrence: 0 } }]]]);
    const layer = memoryLayer(graph, [memory("M/a.md"), memory("M/b.md")], dotted);
    expect(layer.links).toEqual([{ from: "M/a.md", to: "Plan.md" }]);
    expect(layer.dotted.map((d) => `${d.from}>${d.to}`)).toEqual(["M/b.md>Roadmap.md"]);
    expect(layer.cards.map((c) => c.path)).toEqual(["M/a.md", "M/b.md"]);
  });

  it("drops a dotted string where a real link already joins the two", () => {
    const dotted = new Map([["M/a.md", [{ from: "M/a.md", to: "Plan.md", name: "Plan", mention: { start: 0, text: "Plan", occurrence: 0 } }]]]);
    expect(memoryLayer(graph, [memory("M/a.md")], dotted).dotted).toEqual([]);
  });

  it("lets a topic area glow with 5 memories or more, at most the 8 largest", () => {
    const ms = [
      ...Array.from({ length: 5 }, (_, i) => memory(`M/t${i}.md`, { area: "thoth" })),
      ...Array.from({ length: 4 }, (_, i) => memory(`M/w${i}.md`, { area: "writing" })),
      ...Array.from({ length: 9 }, (_, a) => Array.from({ length: 5 + a }, (_, i) => memory(`M/x${a}-${i}.md`, { area: `area${a}` }))).flat(),
    ];
    const areas = memoryLayer({ pages: [], links: [] }, ms, new Map()).areas;
    expect(areas).toHaveLength(8);
    expect(areas.map((a) => a.area)).not.toContain("writing");
    expect(areas.map((a) => a.area)).not.toContain("thoth"); // 5, the smallest of nine glowing areas
    expect(areas[0]).toMatchObject({ area: "area8", count: 13 });
  });

  it("gives one badge per agent, past 12 the smallest share Others", () => {
    const ms = Array.from({ length: 14 }, (_, a) => Array.from({ length: a + 1 }, (_, i) => memory(`M/${a}-${i}.md`, { agent: `Agent ${String(a).padStart(2, "0")}` }))).flat();
    const badges = memoryLayer({ pages: [], links: [] }, ms, new Map()).badges;
    expect(badges).toHaveLength(12);
    const others = badges.find((b) => b.name === "Others")!;
    expect(others.count).toBe(1 + 2 + 3);
    expect(others.agents).toEqual(["Agent 00", "Agent 01", "Agent 02"]);
    expect(badges.filter((b) => b.name !== "Others").map((b) => b.name)).toEqual([...badges.filter((b) => b.name !== "Others").map((b) => b.name)].sort());
  });

  it("carries kind, stale and age on each card", () => {
    const [card] = memoryLayer({ pages: [], links: [] }, [memory("M/s.md", { kind: "work", stale: true, ageDays: 40, stated: true })], new Map()).cards;
    expect(card).toMatchObject({ kind: "work", stale: true, ageDays: 40, stated: true, x: 0, y: 0 });
  });
});

describe("agentMarks", () => {
  it("gives Claude Code and Codex different marks, and every agent a short one", () => {
    const marks = agentMarks(["Claude Code", "Codex", "Cursor", "You", "Claude Desktop"]);
    expect(marks.get("Claude Code")).toBe("CC");
    expect(marks.get("Codex")).toBe("Co");
    expect(marks.get("Cursor")).toBe("Cu");
    expect(marks.get("You")).toBe("Yo");
    expect(marks.get("Claude Desktop")).toBe("CD");
    expect(new Set(marks.values()).size).toBe(5);
  });

  it("takes one more letter while two marks are the same, and keeps a lone agent's mark", () => {
    const marks = agentMarks(["Coda", "Codex"]);
    expect(marks.get("Coda")).not.toBe(marks.get("Codex"));
    expect(agentMarks(["Codex"]).get("Codex")).toBe("Co");
  });
});
