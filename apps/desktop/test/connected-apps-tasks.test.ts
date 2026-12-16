// list_tasks (0.18.0, spec 5.5): a window answers from its open Vault's index, open tasks only, without Templates and
// the memory folder the host recorded, grouped by the window's local day.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Vault } from "@thoth/local-store";
import type { McpRequest } from "@thoth/platform";
import { answerRequest } from "../src/features/connected-apps/answer.ts";
import { createNodePlatform, tempDirs } from "./support/node-platform.ts";

const dirs = tempDirs();
let root: string;
let vault: Vault;
const NOW = new Date(2026, 11, 16, 10, 0, 0);

const FILES: Record<string, string> = {
  "Plan.md": "# Plan\n## Next\n- [ ] Ship it 📅 2026-12-20\n- [ ] Call the bank 📅 2026-12-16\n- [x] Done already\n",
  "Old.md": "- [ ] Late 📅 2026-12-01\n- [ ] Someday\n",
  "Templates/Daily.md": "- [ ] From a template\n",
  "AI/Memory/Note.md": "- [ ] From the memory folder\n",
  "Projects/a_b/x.md": "- [ ] In a_b\n",
  "Projects/aXb/y.md": "- [ ] In aXb\n",
  "Projects/Plan.md": "- [ ] In Projects\n",
};

beforeEach(async () => {
  root = await dirs.dir();
  for (const [path, text] of Object.entries(FILES)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  const connection = await createNodePlatform({ vault: root }).openVault(root);
  vault = (await Vault.open({ fs: connection.fs, sql: connection.sql })).vault;
});
afterEach(() => dirs.cleanup());

type Tasks = { tasks: { text: string; due: string | null; repeats: boolean; page: { id: string; path: string; title: string }; line: number; heading: string | null }[]; total: number };
async function ask(args: Partial<{ due: string; folder: string; limit: number; memoryFolder: string | null }>): Promise<Tasks> {
  const request = { id: "r1", owner: "main", root, space: "Notes", tool: "list_tasks", args: { due: "all", folder: "", limit: 100, memoryFolder: null, ...args } } as McpRequest;
  const answer = await answerRequest(vault, request, { now: () => NOW });
  if (!("result" in answer)) throw new Error(JSON.stringify(answer));
  return answer.result as Tasks;
}
const texts = (r: Tasks) => r.tasks.map((t) => t.text);

describe("list_tasks", () => {
  it("answers from the open Space, leaving out Templates and the recorded memory folder", async () => {
    const all = await ask({ memoryFolder: "AI/Memory" });
    // By date, then path (as the index sorts it, code point order) and line; undated last.
    expect(texts(all)).toEqual(["Late", "Call the bank", "Ship it", "Someday", "In Projects", "In aXb", "In a_b"]);
    expect(texts(all)).not.toContain("From a template");
    expect(texts(all)).not.toContain("From the memory folder");
    expect(texts(all)).not.toContain("Done already");
    expect(all.total).toBe(7);
    const bank = all.tasks.find((t) => t.text === "Call the bank")!;
    expect(bank).toEqual({ text: "Call the bank", due: "2026-12-16", repeats: false, page: { id: expect.any(String), path: "Plan.md", title: "Plan" }, line: 4, heading: "Next" });
    // Nothing recorded: the memory folder's tasks are listed like any other.
    expect(texts(await ask({ memoryFolder: null }))).toContain("From the memory folder");
  });

  it("due filters use the local day", async () => {
    expect(texts(await ask({ due: "today" }))).toEqual(["Call the bank"]);
    expect(texts(await ask({ due: "overdue" }))).toEqual(["Late"]);
    expect(texts(await ask({ due: "upcoming" }))).toEqual(["Ship it"]);
    expect((await ask({ due: "none" })).tasks.every((t) => t.due === null)).toBe(true);
  });

  it("limit cuts the list, total counts them all", async () => {
    const two = await ask({ limit: 2 });
    expect(two.tasks).toHaveLength(2);
    expect(two.total).toBe(8);
  });

  it("folder matches whole segments only (Review Focus 4)", async () => {
    expect(texts(await ask({ folder: "Projects/a_b" }))).toEqual(["In a_b"]);
    expect(texts(await ask({ folder: "Proj" }))).toEqual([]);
    expect(texts(await ask({ folder: "Projects" }))).toEqual(["In Projects", "In aXb", "In a_b"]);
  });
});
