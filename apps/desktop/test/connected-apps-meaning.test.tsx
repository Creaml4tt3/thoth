// @vitest-environment jsdom
/**
 * Meaning search in recall (Phase 2, plan Task 6), in the desktop app against a fake host: a window answers `recall`
 * with the host's similarities merged in (a memory found by meaning alone says so), passes on how many memories the
 * host left to words, answers by words when meaning is missing or failing, and has the host fill in missing vectors
 * in the background when it opens and after a memory changes.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MeaningSearch, MeaningSettings, MeaningSimilar } from "@thoth/platform";
import { MEMORY_README_TEXT } from "@thoth/local-store";
import { cleanup, openApp, screen, waitFor } from "./support/render.tsx";
import { createNodePlatform, tempDirs } from "./support/node-platform.ts";
import { FakeConnectedApps } from "./support/connected-apps.ts";

const FONTS = "---\nkind: reference\ntitle: Fonts\nupdated: 2026-11-05T10:00:00+07:00\ncertainty: stated\n---\nHeadings use Inter.\n";
const RELEASE = "---\nkind: reference\ntitle: Release steps\nupdated: 2026-11-04T10:00:00+07:00\ncertainty: stated\n---\nRun pnpm release.\n";

/** The host's meaning search, made up: fixed similarities by file, and every call recorded. */
class FakeMeaning implements MeaningSearch {
  calls: string[][] = [];
  settings: MeaningSettings | null = { floor: 0.3, sure: 0.56, k: 60 };
  answer: (paths: readonly string[]) => Promise<MeaningSimilar | null> = async (paths) => ({ similar: paths.flatMap((p) => (p === "Memory/fonts.md" ? [[p, 0.8] as [string, number]] : [])), notYet: 0 });
  async status() {
    this.calls.push(["status"]);
    return this.settings;
  }
  async similar(query: string, paths: readonly string[]) {
    this.calls.push(["similar", query]);
    return this.answer(paths);
  }
  async fill(folder: string) {
    this.calls.push(["fill", folder]);
  }
}

const dirs = tempDirs();
let root: string;
let apps: FakeConnectedApps;
let meaning: FakeMeaning;

beforeEach(async () => {
  localStorage.clear();
  root = await dirs.dir();
  apps = new FakeConnectedApps();
  apps.state = { ...apps.state, enabled: true, listening: true, apps: [{ name: "Claude Code", allowed: true, decidedAt: "2026-11-02T08:00:00Z", propose: null }] };
  meaning = new FakeMeaning();
  await mkdir(join(root, "Memory"));
  await writeFile(join(root, "Memory/README.md"), MEMORY_README_TEXT);
  await writeFile(join(root, "Memory/fonts.md"), FONTS);
  await writeFile(join(root, "Memory/release.md"), RELEASE);
});

afterEach(async () => {
  cleanup();
  await dirs.cleanup();
});

async function open() {
  const platform = createNodePlatform({ vault: root, connectedApps: apps, meaning });
  const app = await openApp(root, {}, platform);
  await screen.findByRole("tree");
  const shown = platform.connections[0]!.root;
  apps.state.spaces = [shown];
  return { app, platform, shown };
}

let next = 0;
async function recall(shown: string, query: string) {
  const id = `r${next++}`;
  apps.request({ id, owner: "main", root: shown, space: "Notes", tool: "recall", args: { folder: "Memory", query, limit: 10 } });
  await waitFor(() => expect(apps.answers.find((a) => a.id === id)).toBeDefined());
  const { answer } = apps.answers.find((a) => a.id === id)!;
  return (answer as { result: { memories: { path: string; meaningOnly?: true; matched: number }[]; nothingMatched: boolean; notSearchable?: number } }).result;
}

describe("Recall with meaning search", () => {
  it("merges the host's similarities: a memory found by meaning alone is marked", async () => {
    const { shown } = await open();
    const found = await recall(shown, "which typeface for headers");
    expect(found.nothingMatched).toBe(false);
    expect(found.memories.map((m) => m.path)).toEqual(["Memory/fonts.md"]);
    expect(found.memories[0]!.meaningOnly).toBe(true);
    expect(found.notSearchable).toBeUndefined();
    expect(meaning.calls).toContainEqual(["similar", "which typeface for headers"]);
    // Found by words too: no mark, the word count stays.
    const both = await recall(shown, "release steps");
    expect(both.memories[0]).toMatchObject({ path: "Memory/release.md", matched: 2 });
    expect(both.memories[0]!.meaningOnly).toBeUndefined();
  });

  it("passes on how many memories the host left to words", async () => {
    meaning.answer = async () => ({ similar: [["Memory/fonts.md", 0.8]], notYet: 21 });
    const { shown } = await open();
    expect((await recall(shown, "which typeface")).notSearchable).toBe(21);
  });

  it("answers by words when the module is missing, or meaning fails or throws", async () => {
    const { shown } = await open();
    meaning.settings = null;
    const words = await recall(shown, "release steps");
    expect(words.memories.map((m) => m.path)).toEqual(["Memory/release.md"]);
    expect((await recall(shown, "which typeface for headers")).nothingMatched).toBe(true);
    expect(meaning.calls.some((c) => c[0] === "similar")).toBe(false);
    meaning.settings = { floor: 0.3, sure: 0.56, k: 60 };
    meaning.answer = async () => null;
    expect(await recall(shown, "release steps")).toEqual(words);
    meaning.answer = async () => {
      throw new Error("thoth-embed exited");
    };
    expect(await recall(shown, "release steps")).toEqual(words);
    meaning.status = async () => {
      throw new Error("host gone");
    };
    expect(await recall(shown, "release steps")).toEqual(words);
  });

  it("has the host fill in missing vectors when the window opens and after a memory changes, not after other changes", async () => {
    const { platform, shown } = await open();
    const fills = () => meaning.calls.filter((c) => c[0] === "fill");
    // No memory folder recorded yet: nothing to fill.
    await new Promise((r) => setTimeout(r, 2300));
    expect(fills()).toEqual([]);
    await apps.memoryFolder(shown, "Memory");
    await waitFor(() => expect(fills()).toEqual([["fill", "Memory"]]), { timeout: 4000 });
    // Another page changed: no fill.
    await writeFile(join(root, "Elsewhere.md"), "# Elsewhere\n");
    platform.emit({ paths: [join(root, "Elsewhere.md")] });
    await new Promise((r) => setTimeout(r, 2600));
    expect(fills()).toHaveLength(1);
    // A memory changed: a fill a little later.
    await writeFile(join(root, "Memory/type.md"), "Body type is Source Serif.\n");
    platform.emit({ paths: [join(root, "Memory/type.md")] });
    await waitFor(() => expect(fills()).toHaveLength(2), { timeout: 5000 });
  }, 20_000);
});
