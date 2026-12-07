import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { inProject, memoryArea, recallMemories, type Vault } from "../src/index.ts";
import { openNodeVault } from "../src/node/index.ts";

let root: string | undefined;
let vault: Vault | undefined;
const now = new Date("2026-12-07T00:00:00Z");
const day = (d: number) => new Date(now.getTime() + d * 86_400_000).toISOString();

interface Fm {
  kind?: string;
  title?: string;
  topic?: string;
  tags?: string[];
  asks?: string[];
  certainty?: string;
  replaces?: string;
  until?: string;
  updated?: string;
}

const file = (body: string, fm: Fm = {}) =>
  [
    "---",
    `kind: ${fm.kind ?? "reference"}`,
    ...(fm.title ? [`title: "${fm.title}"`] : []),
    `updated: ${fm.updated ?? day(-1)}`,
    ...(fm.topic ? [`topic: ${fm.topic}`] : []),
    ...(fm.tags ? [`tags: [${fm.tags.join(", ")}]`] : []),
    ...(fm.asks ? [`asks: [${fm.asks.map((a) => `"${a}"`).join(", ")}]`] : []),
    `certainty: ${fm.certainty ?? "stated"}`,
    ...(fm.replaces ? [`replaces: ${fm.replaces}`] : []),
    ...(fm.until ? [`until: ${fm.until}`] : []),
    "---",
    body,
    "",
  ].join("\n");

/** A made-up memory folder in a temporary Private Space (never HOME). */
async function open(files: Record<string, string>): Promise<Vault> {
  root = await mkdtemp(join(tmpdir(), "thoth-recall-"));
  for (const [name, source] of Object.entries(files)) {
    await mkdir(join(root, "Memory", name, ".."), { recursive: true });
    await writeFile(join(root, "Memory", name), source);
  }
  ({ vault } = await openNodeVault(root));
  return vault;
}

async function remove(name: string) {
  await rm(join(root!, "Memory", name));
  await vault!.reconcile({ changed: [`Memory/${name}`] });
}

const paths = (r: { memories: { path: string }[] }) => r.memories.map((m) => m.path.replace(/^Memory\//, ""));
const recall = (args: Parameters<typeof recallMemories>[1]) => recallMemories(vault!, args, now);

afterEach(async () => {
  await vault?.close();
  if (root) await rm(root, { recursive: true, force: true });
  vault = undefined;
  root = undefined;
});

describe("recall ranks by coverage", () => {
  it("any-word match, more words first, field words weigh more", async () => {
    await open({
      "one.md": file("The oven is hot.", { title: "Kitchen" }),
      "two.md": file("The oven bakes bread daily.", { title: "Bakery" }),
      "title.md": file("Something about flour.", { title: "Bread oven" }),
      "none.md": file("Nothing here.", { title: "Garden" }),
    });
    const found = await recall({ query: "bread oven", limit: 10 });
    expect(paths(found)).toEqual(["title.md", "two.md", "one.md"]); // two words in the title beat two in the text
    expect(found.memories.map((m) => [m.matched, m.of])).toEqual([[2, 2], [2, 2], [1, 2]]);
    expect(found.nothingMatched).toBe(false);
    expect(found.memories[0]!.score).toBeGreaterThan(found.memories[1]!.score);
  });

  it("stop words do not count toward of", async () => {
    await open({ "a.md": file("Releases ship on Tuesday.") });
    const found = await recall({ query: "how do I ship a release", limit: 10 });
    expect(found.memories.map((m) => [m.matched, m.of])).toEqual([[2, 2]]);
  });

  it("weak matches come after strong ones and say weak", async () => {
    await open({
      "weak.md": file("Paint the fence.", { title: "Fence", updated: day(-1) }),
      "strong.md": file("Paint the shed green with a brush.", { title: "Shed", updated: day(-50) }),
    });
    const found = await recall({ query: "paint shed green brush", limit: 10 });
    expect(paths(found)).toEqual(["strong.md", "weak.md"]);
    expect(found.memories.map((m) => m.weak)).toEqual([false, true]);
  });

  it("nothing matched returns the start set with nothingMatched", async () => {
    await open({ "a.md": file("Likes tea.", { kind: "preference" }), "b.md": file("Old note.", { kind: "reference" }) });
    const found = await recall({ query: "kubernetes autoscaling", limit: 10 });
    expect(found.nothingMatched).toBe(true);
    expect(paths(found)).toEqual(paths(await recall({ limit: 10 })));
    expect(found.memories.length).toBe(2);
  });
});

describe("replaced and ended", () => {
  const pair = () => ({
    "old.md": file("Deploy the site to Netlify.", { title: "Netlify hosting", updated: day(-90) }),
    "new.md": file("The site moved to Cloudflare Pages.", { title: "Cloudflare hosting", updated: day(-5), replaces: "Memory/old.md" }),
    "other.md": file("Hosting the API on a VPS.", { title: "API", updated: day(-20), kind: "preference" }),
  });

  it("a replaced memory leaves the start set and comes last in a query, with replacedBy", async () => {
    await open(pair());
    expect(paths(await recall({ limit: 10 }))).not.toContain("old.md");
    const found = await recall({ query: "Netlify site hosting", limit: 10 });
    expect(paths(found).at(-1)).toBe("old.md"); // it matches best, and still comes last
    const old = found.memories.at(-1)!;
    expect(old.replacedBy).toMatchObject({ path: "Memory/new.md", title: "Cloudflare hosting" });
    expect(found.memories.find((m) => m.path === "Memory/new.md")!.replacedBy).toBeNull();
    expect(paths(await recall({ replaced: true, limit: 10 }))).toEqual(["old.md"]);
  });

  it("forgetting the replacing memory brings the old one back", async () => {
    await open(pair());
    await remove("new.md");
    const found = await recall({ limit: 10 });
    expect(paths(found)).toContain("old.md");
    expect(found.memories.find((m) => m.path === "Memory/old.md")!.replacedBy).toBeNull();
  });

  it("a chain C→B→A: only C current; forget B and A comes back", async () => {
    await open({
      "a.md": file("Plan A for the launch.", { updated: day(-30), kind: "preference" }),
      "b.md": file("Plan B for the launch.", { updated: day(-20), kind: "preference", replaces: "Memory/a.md" }),
      "c.md": file("Plan C for the launch.", { updated: day(-10), kind: "preference", replaces: "Memory/b.md" }),
    });
    expect(paths(await recall({ limit: 10 }))).toEqual(["c.md"]);
    expect(paths(await recall({ replaced: true, limit: 10 })).sort()).toEqual(["a.md", "b.md"]);
    await remove("b.md");
    expect(paths(await recall({ limit: 10 }))).toEqual(["c.md", "a.md"]);
  });

  it("an ended memory is marked and leaves the start set", async () => {
    await open({
      "freeze.md": file("Feature freeze for now.", { kind: "preference", until: "2026-12-01" }),
      "later.md": file("Freeze reviews until the new year.", { kind: "preference", until: "2027-01-01" }),
      "soon.md": file("Freeze builds soon.", { kind: "preference", until: "soon" }),
    });
    expect(paths(await recall({ limit: 10 })).sort()).toEqual(["later.md", "soon.md"]);
    const found = await recall({ query: "freeze", limit: 10 });
    expect(paths(found).at(-1)).toBe("freeze.md");
    expect(found.memories.at(-1)!.ended).toMatch(/^2026-12-01/);
    expect(found.memories.find((m) => m.path === "Memory/later.md")!.ended).toBeNull();
  });
});

describe("project scope", () => {
  const set = () => ({
    "quill-release.md": file("Release Quill on Tuesdays.", { kind: "work", topic: "notes-app/release" }),
    "site-deploy.md": file("Deploy the site with wrangler.", { kind: "work", topic: "portfolio/deploy" }),
    "site-colors.md": file("Site colors are teal.", { kind: "reference", topic: "portfolio/colors" }),
    "art.md": file("Art notes.", { kind: "reference", topic: "studio/art", tags: ["Notes-App"] }),
    "tea.md": file("Likes green tea.", { kind: "preference", topic: "portfolio/tea" }),
    "loose.md": file("A reference with no project.", { kind: "reference" }),
    "people.md": file("Ann is the accountant.", { kind: "people", topic: "portfolio/ann" }),
  });

  it("project scopes work and reference only; preferences always come", async () => {
    await open(set());
    const found = await recall({ project: "notes-app", limit: 10 });
    expect(paths(found).sort()).toEqual(["art.md", "loose.md", "people.md", "quill-release.md", "tea.md"]);
  });

  it("project matches topic area, whole topic or a tag", async () => {
    expect(memoryArea({ topic: "notes-app/release" })).toBe("notes-app");
    expect(memoryArea({ topic: "notes-app" })).toBe("notes-app");
    expect(memoryArea({ topic: null })).toBeNull();
    expect(inProject({ topic: "Notes-App/x", tags: [] }, " notes-app ")).toBe(true);
    expect(inProject({ topic: "notes app", tags: [] }, "Notes App")).toBe(true);
    expect(inProject({ topic: "studio/art", tags: ["notes-app"] }, "notes-app")).toBe(true);
    expect(inProject({ topic: "studio/notes-app", tags: [] }, "notes-app")).toBe(false);
  });

  it("heldBack counts every scoped-out memory by area", async () => {
    await open(set());
    const found = await recall({ project: "notes-app", limit: 10 });
    expect(found.heldBack).toEqual({ portfolio: 2 });
    expect(found.unknownProject).toBeNull();
    const query = await recall({ project: "notes-app", query: "deploy release", limit: 10 });
    expect(paths(query)).toEqual(["quill-release.md"]);
    expect(query.heldBack).toEqual({ portfolio: 1 });
  });

  it("an unknown project gives everything and lists the areas", async () => {
    await open(set());
    const found = await recall({ project: "notes-ap", limit: 10 });
    expect(found.memories.length).toBe(7);
    expect(found.heldBack).toEqual({});
    expect(found.unknownProject).toEqual(["notes-app", "portfolio", "studio"]);
  });

  it("the brief orders overview, stated preferences, recent work, rest", async () => {
    await open({
      "overview.md": file("Quill: where things stand.", { kind: "work", topic: "notes-app", updated: day(-60) }),
      "pref-inferred.md": file("Maybe likes dark mode.", { kind: "preference", certainty: "inferred", updated: day(-1) }),
      "pref-stated.md": file("Wants short commits.", { kind: "preference", updated: day(-40) }),
      "work-new.md": file("Shipped 1.4.", { kind: "work", topic: "notes-app/ship", updated: day(-2) }),
      "work-older.md": file("Fixed sync.", { kind: "work", topic: "notes-app/sync", updated: day(-10) }),
      "work-old.md": file("Old work.", { kind: "work", topic: "notes-app/old", updated: day(-90) }),
      "other-work.md": file("Site work.", { kind: "work", topic: "portfolio/x", updated: day(-1) }),
      "ref.md": file("A reference.", { kind: "reference", topic: "notes-app/ref", updated: day(-3) }),
    });
    const found = await recall({ project: "notes-app", limit: 10 });
    expect(paths(found)).toEqual(["overview.md", "pref-stated.md", "pref-inferred.md", "work-new.md", "work-older.md", "ref.md", "work-old.md"]);
    expect(found.heldBack).toEqual({ portfolio: 1 });
  });
});

describe("links, Thai and dates", () => {
  it("one hop adds at most 3 linked memories, marked linkedFrom, no repeats", async () => {
    await open({
      "ton.md": file("Ton draws the stickers. Contract: [[ton-contract]]. Pay: [[ton-pay]]. Style: [[ton-style]]. Tools: [[ton-tools]].", { title: "Ton the illustrator", kind: "people" }),
      "ton-contract.md": file("1,500 per design.", { title: "Ton's contract" }),
      "ton-pay.md": file("Paid on the 1st.", { title: "Ton's payday" }),
      "ton-style.md": file("Pastel, round.", { title: "Ton's style" }),
      "ton-tools.md": file("Procreate.", { title: "Ton's tools" }),
      "fan.md": file("Fan of [[ton]] and of illustrator books.", { title: "Fan" }),
    });
    const found = await recall({ query: "illustrator", limit: 10 });
    // Right after the result they were reached from; ton.md, linked from fan.md, is already above.
    expect(paths(found)).toEqual(["ton.md", "ton-contract.md", "ton-pay.md", "ton-style.md", "fan.md"]);
    const linked = found.memories.filter((m) => m.linkedFrom !== null);
    expect(linked.length).toBe(3);
    expect(linked.every((m) => m.linkedFrom === "Ton the illustrator")).toBe(true);
    expect(new Set(paths(found)).size).toBe(found.memories.length);
  });

  it("a Thai query matches a Thai memory and counts its tokens", async () => {
    await open({
      "release-day.md": file("ออกเวอร์ชันใหม่วันอังคารเท่านั้น ไม่ออกวันศุกร์", { title: "วันออกเวอร์ชันใหม่", kind: "preference" }),
      "other.md": file("ส่งของทุกวันจันทร์", { title: "วันส่งของ", kind: "preference" }),
    });
    const found = await recall({ query: "ออกเวอร์ชันใหม่วันไหน", limit: 10 });
    expect(found.nothingMatched).toBe(false);
    expect(paths(found)[0]).toBe("release-day.md");
    const top = found.memories[0]!;
    expect(top.of).toBeGreaterThan(1); // the one Thai run is counted as its words
    expect(top.matched).toBeGreaterThan(0);
    expect(top.weak).toBe(false);
  });

  it("since and until filter on updated", async () => {
    await open({
      "a.md": file("Alpha.", { updated: day(-20), kind: "preference" }),
      "b.md": file("Beta.", { updated: day(-10), kind: "preference" }),
      "c.md": file("Gamma.", { updated: day(-1), kind: "preference" }),
    });
    expect(paths(await recall({ since: day(-15), until: day(-5), limit: 10 }))).toEqual(["b.md"]);
    expect(paths(await recall({ until: day(-15), limit: 10 }))).toEqual(["a.md"]);
  });
});
