import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { PageMeaningResult, PageMeaningSource, Vault } from "../src/index.ts";
import { openNodeVault } from "../src/node/index.ts";

let root: string | undefined;
let vault: Vault | undefined;

/** A made-up Private Space in a temporary folder (never HOME). */
async function open(files: Record<string, string>): Promise<Vault> {
  root = await mkdtemp(join(tmpdir(), "thoth-page-meaning-"));
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  ({ vault } = await openNodeVault(root));
  return vault;
}

afterEach(async () => {
  await vault?.close();
  if (root) await rm(root, { recursive: true, force: true });
  root = vault = undefined;
});

const pages = {
  "Design/Fonts.md": "# Fonts\n\nHeadings use Inter. Body text uses Source Serif.\n",
  "Design/Colors.md": "# Colors\n\nThe accent is a warm orange.\n",
  "Work/Release.md": "# Release\n\nRun pnpm release, then upload the dmg. Fonts are checked first.\n",
};

const result = (hits: PageMeaningResult["hits"], extra: Partial<PageMeaningResult> = {}): PageMeaningResult => ({ hits, floor: 0.3, sure: 0.56, k: 60, ...extra });
const source = (r: PageMeaningResult | null | Error): PageMeaningSource => ({
  pages: async () => {
    if (r instanceof Error) throw r;
    return r;
  },
});

describe("search with meaning over all notes", () => {
  it("finds a page about fonts by 'typeface', once, with its best piece as the snippet", async () => {
    const v = await open(pages);
    const hits = await v.search("typeface", 20, source(result([{ path: "Design/Fonts.md", similarity: 0.8, snippet: "Headings use Inter. Body text uses Source Serif." }])));
    expect(hits.map((h) => h.path)).toEqual(["Design/Fonts.md"]);
    expect(hits[0]).toMatchObject({ title: "Fonts", snippet: "Headings use Inter. Body text uses Source Serif.", meaningOnly: true });
  });

  it("shows a page found by words and by meaning once, with the words' snippet, first", async () => {
    const v = await open(pages);
    const hits = await v.search(
      "fonts",
      20,
      source(
        result([
          { path: "Design/Fonts.md", similarity: 0.9, snippet: "a piece" },
          { path: "Work/Release.md", similarity: 0.7, snippet: "another piece" },
        ]),
      ),
    );
    expect(hits.map((h) => h.path).sort()).toEqual(["Design/Fonts.md", "Work/Release.md"]);
    const fonts = hits.find((h) => h.path === "Design/Fonts.md")!;
    expect(fonts.snippet).toContain("[");
    expect(fonts).not.toHaveProperty("meaningOnly");
  });

  it("puts a meaning-only hit below 'sure' after the others and marks it weak", async () => {
    const v = await open(pages);
    const hits = await v.search(
      "typeface",
      20,
      source(
        result([
          { path: "Design/Colors.md", similarity: 0.4, snippet: "weak one" },
          { path: "Design/Fonts.md", similarity: 0.7, snippet: "sure one" },
        ]),
      ),
    );
    expect(hits.map((h) => h.path)).toEqual(["Design/Fonts.md", "Design/Colors.md"]);
    expect(hits[0]).not.toHaveProperty("weak");
    expect(hits[1]).toMatchObject({ meaningOnly: true, weak: true });
  });

  it("drops a hit below the floor, a page that is gone, and keeps to the limit", async () => {
    const v = await open(pages);
    const hits = await v.search(
      "typeface",
      1,
      source(
        result([
          { path: "Gone.md", similarity: 0.95, snippet: "x" },
          { path: "Design/Colors.md", similarity: 0.2, snippet: "below the floor" },
          { path: "Design/Fonts.md", similarity: 0.8, snippet: "a" },
          { path: "Work/Release.md", similarity: 0.7, snippet: "b" },
        ]),
      ),
    );
    expect(hits.map((h) => h.path)).toEqual(["Design/Fonts.md"]);
  });
});

describe("search without meaning is today's search", () => {
  it("is the same with no source, a source with nothing (memories), and a source that fails", async () => {
    const v = await open(pages);
    for (const query of ["fonts", "release", "typeface", "or"]) {
      const today = await v.search(query);
      expect(await v.search(query, 20, source(null))).toEqual(today);
      expect(await v.search(query, 20, source(result([])))).toEqual(today);
      expect(await v.search(query, 20, source(new Error("embed failed")))).toEqual(today);
    }
  });
});
