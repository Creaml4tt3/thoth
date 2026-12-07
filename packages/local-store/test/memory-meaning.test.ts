import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fuse, recallMemories, type MeaningSource, type Vault } from "../src/index.ts";
import { openNodeVault } from "../src/node/index.ts";

let root: string | undefined;
let vault: Vault | undefined;
const now = new Date("2026-12-07T00:00:00Z");
const day = (d: number) => new Date(now.getTime() + d * 86_400_000).toISOString();

const file = (body: string, fm: { kind?: string; title: string; topic?: string; replaces?: string; updated?: string }) =>
  [
    "---",
    `kind: ${fm.kind ?? "reference"}`,
    `title: "${fm.title}"`,
    `updated: ${fm.updated ?? day(-1)}`,
    ...(fm.topic ? [`topic: ${fm.topic}`] : []),
    "certainty: stated",
    ...(fm.replaces ? [`replaces: ${fm.replaces}`] : []),
    "---",
    body,
    "",
  ].join("\n");

/** A made-up memory folder in a temporary Private Space (never HOME). */
async function open(files: Record<string, string>): Promise<void> {
  root = await mkdtemp(join(tmpdir(), "thoth-meaning-"));
  await mkdir(join(root, "Memory"), { recursive: true });
  for (const [name, source] of Object.entries(files)) await writeFile(join(root, "Memory", name), source);
  ({ vault } = await openNodeVault(root));
}

afterEach(async () => {
  await vault?.close();
  if (root) await rm(root, { recursive: true, force: true });
  root = vault = undefined;
});

/** Fixed similarities by file name; a path it does not list has no vector. */
const source = (sims: Record<string, number>): MeaningSource => ({
  similar: async (_query, paths) => new Map(paths.flatMap((p) => (p.replace(/^Memory\//, "") in sims ? [[p, sims[p.replace(/^Memory\//, "")]!]] : []))),
});
const names = (r: { memories: { path: string }[] }) => r.memories.map((m) => m.path.replace(/^Memory\//, ""));
const recall = (query: string, sims: MeaningSource | Record<string, number>, extra: { project?: string } = {}) =>
  recallMemories(vault!, { query, limit: 10, ...extra, meaning: { source: "similar" in sims ? (sims as MeaningSource) : source(sims), floor: 0.5 } }, now);

describe("fuse", () => {
  it("merges two best-first lists by reciprocal rank", () => {
    expect(fuse(["a", "b"], ["b", "c"])).toEqual(["b", "a", "c"]);
    expect(fuse(["a"], [])).toEqual(["a"]);
    expect(fuse([], ["c", "d"])).toEqual(["c", "d"]);
  });
});

describe("recall by meaning", () => {
  const files = {
    "fonts.md": file("Headings use Inter, body text uses Source Serif.", { title: "Fonts", topic: "notes-app/fonts" }),
    "release.md": file("Run pnpm release, then upload the dmg.", { title: "Release steps", topic: "notes-app/release" }),
    "stickers.md": file("Stickers are printed by Printy.", { title: "Sticker printer", topic: "sticker-shop/printer", kind: "work" }),
  };

  it("finds a memory that shares no word with the question when it is close enough in meaning", async () => {
    await open(files);
    const found = await recall("which typeface for headers", { "fonts.md": 0.8, "release.md": 0.2 });
    expect(found.nothingMatched).toBe(false);
    expect(names(found)).toEqual(["fonts.md"]);
    expect(found.memories[0]!.meaningOnly).toBe(true);
  });

  it("marks a meaning-only match below `sure` weak, so recall says there is no good match", async () => {
    await open(files);
    const found = await recallMemories(vault!, { query: "which typeface for headers", limit: 10, meaning: { source: source({ "fonts.md": 0.55 }), floor: 0.5, sure: 0.6 } }, now);
    expect(names(found)).toEqual(["fonts.md"]);
    expect(found.memories[0]!.weak).toBe(true);
    const sure = await recallMemories(vault!, { query: "which typeface for headers", limit: 10, meaning: { source: source({ "fonts.md": 0.65 }), floor: 0.5, sure: 0.6 } }, now);
    expect(sure.memories[0]!.weak).toBe(false);
  });

  it("still says nothing matched when every memory is below the floor", async () => {
    await open(files);
    const found = await recall("which typeface for headers", { "fonts.md": 0.45, "release.md": 0.2 });
    expect(found.nothingMatched).toBe(true);
    const without = await recallMemories(vault!, { query: "which typeface for headers", limit: 10 }, now);
    expect(names(found)).toEqual(names(without));
  });

  it("keeps a word match that meaning also finds unmarked", async () => {
    await open(files);
    const found = await recall("release steps", { "release.md": 0.7, "fonts.md": 0.55 });
    expect(names(found)).toEqual(["release.md", "fonts.md"]);
    expect(found.memories[0]!.meaningOnly).toBeUndefined();
    expect(found.memories[0]!.matched).toBe(2);
  });

  it("puts a clear meaning match above memories that share only a weak word with the question", async () => {
    await open(files);
    // "release" alone is 1 of 3 words in release.md: a weak match, which meaning does not back.
    const found = await recall("release font typeface", { "fonts.md": 0.8 });
    expect(names(found)).toEqual(["fonts.md", "release.md"]);
    expect(found.memories[1]!.weak).toBe(true);
  });

  it("does not call a weak word match weak when meaning finds it too", async () => {
    await open(files);
    // "release" is 1 of 3 words in release.md, but the question means it.
    const found = await recall("release font typeface", { "release.md": 0.7 });
    expect(names(found)).toEqual(["release.md", "fonts.md"]); // "font" is a weak word match for fonts.md, unbacked
    expect(found.memories.map((m) => m.weak)).toEqual([false, true]);
  });

  it("keeps a weak word match weak when meaning finds it only below `sure`", async () => {
    await open(files);
    const found = await recallMemories(vault!, { query: "release font typeface", limit: 10, meaning: { source: source({ "release.md": 0.55 }), floor: 0.5, sure: 0.6 } }, now);
    expect(found.memories.find((m) => m.path === "Memory/release.md")!.weak).toBe(true);
  });

  it("never puts a replaced memory above its replacement, however close it is", async () => {
    await open({
      ...files,
      "old-host.md": file("The site is hosted on Netlify.", { title: "Netlify hosting", updated: day(-30) }),
      "new-host.md": file("The site moved to Cloudflare Pages.", { title: "Cloudflare", updated: day(-2), replaces: "Memory/old-host.md" }),
    });
    const found = await recall("where does the website live", { "old-host.md": 0.9, "new-host.md": 0.6 });
    expect(names(found)).toEqual(["new-host.md", "old-host.md"]);
    expect(found.memories[1]!.replacedBy?.path).toBe("Memory/new-host.md");
  });

  it("holds back and counts another project's work found only by meaning", async () => {
    await open(files);
    const found = await recall("who makes the decals", { "stickers.md": 0.8, "fonts.md": 0.6 }, { project: "notes-app" });
    expect(names(found)).toEqual(["fonts.md"]);
    expect(found.heldBack).toEqual({ "sticker-shop": 1 });
  });

  it("answers by words alone when the meaning source fails", async () => {
    await open(files);
    const words = await recallMemories(vault!, { query: "release steps", limit: 10 }, now);
    const nothing: MeaningSource = { similar: async () => null };
    const broken: MeaningSource = {
      similar: async () => {
        throw new Error("thoth-embed exited");
      },
    };
    expect(names(await recall("release steps", nothing))).toEqual(names(words));
    expect(names(await recall("release steps", broken))).toEqual(names(words));
  });
});
