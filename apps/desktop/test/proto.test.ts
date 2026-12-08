// The browser prototype (`pnpm proto`, docs/dev/prototype.md): its flag, and its seed Private Spaces are well formed
// (every link resolves, every Board parses and pins pages that exist).
import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { LinkResolver, parsePage } from "@thoth/content";
import { parseCanvas } from "@thoth/app-ui/board/canvas.ts";
import { isProto } from "../src/platform/proto.ts";

const SEEDS = join(import.meta.dirname, "..", "..", "..", "scripts", "proto", "seeds");

describe("isProto", () => {
  it("is true only when the prototype's page script set the flag", () => {
    expect(isProto({ __THOTH_PROTO__: true } as Window)).toBe(true);
    expect(isProto({} as Window)).toBe(false);
  });
});

describe.each(["full", "empty"])("the %s seed", (seed) => {
  const root = join(SEEDS, seed);
  const files = async () => (await readdir(root, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => relative(root, join(e.parentPath, e.name)).split(sep).join("/"));

  it("has links that all resolve and Boards that parse", async () => {
    const all = await files();
    const pages = await Promise.all(all.filter((p) => p.endsWith(".md")).map(async (p) => parsePage(p, await readFile(join(root, p), "utf8"))));
    const resolver = new LinkResolver(all, pages.map((p) => ({ path: p.path, aliases: p.aliases })));
    const broken = pages.flatMap((p) => p.references.filter((r) => resolver.resolve(p.path, r).state !== "resolved" && !r.external).map((r) => `${p.path} → ${r.target}`));
    expect(broken).toEqual([]);
    for (const board of all.filter((p) => p.endsWith(".canvas"))) {
      const pinned = parseCanvas(await readFile(join(root, board), "utf8")).nodes.flatMap((n) => (n.file ? [n.file] : []));
      expect(pinned.filter((f) => !all.includes(f)), board).toEqual([]);
    }
  });
});
