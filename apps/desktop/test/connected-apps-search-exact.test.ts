// search for connected apps (0.19.0): a hit whose title is exactly the query carries `exact: true`, so the host puts it first.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { Vault } from "@thoth/local-store";
import type { McpRequest } from "@thoth/platform";
import { answerRequest } from "../src/features/connected-apps/answer.ts";
import { createNodePlatform, tempDirs } from "./support/node-platform.ts";

const dirs = tempDirs();
let root: string;
let vault: Vault;

beforeEach(async () => {
  root = await dirs.dir();
  for (const [path, text] of Object.entries({ "Page 1.md": "# Page 1\n\nalpha\n", "Page 10.md": "# Page 10\n\nalpha\n" })) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  const connection = await createNodePlatform({ vault: root }).openVault(root);
  vault = (await Vault.open({ fs: connection.fs, sql: connection.sql })).vault;
});
afterEach(() => dirs.cleanup());

it("passes `exact: true` on for an exact title only", async () => {
  const request = { id: "r1", owner: "main", root, space: "Notes", tool: "search", args: { query: "page 1", limit: 10 } } as McpRequest;
  const answer = await answerRequest(vault, request);
  if (!("result" in answer)) throw new Error(JSON.stringify(answer));
  const hits = (answer.result as { hits: { title: string; exact?: true }[] }).hits;
  expect(hits.find((h) => h.title === "Page 1")?.exact).toBe(true);
  expect("exact" in hits.find((h) => h.title === "Page 10")!).toBe(false);
});
