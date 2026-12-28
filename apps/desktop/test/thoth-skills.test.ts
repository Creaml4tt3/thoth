import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openNodeVault } from "@thoth/local-store/node";
import type { Vault } from "@thoth/local-store";
import { installThothSkills, skillState, THOTH_SKILLS, type BundledSkill } from "../src/features/connected-apps/thoth-skills.ts";

let root: string;
let vault: Vault;
const PATH = "Skills/thoth-import-memories/SKILL.md";
const skill = THOTH_SKILLS.find((s) => s.name === "thoth-import-memories")!;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "thoth-skills-"));
  ({ vault } = await openNodeVault(root));
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await vault.close();
  await rm(root, { recursive: true, force: true });
});

const onDisk = () => readFile(join(root, PATH), "utf8");
async function put(text: string) {
  await mkdir(join(root, "Skills/thoth-import-memories"), { recursive: true });
  await writeFile(join(root, PATH), text);
  await vault.reconcile();
}

describe("Thoth's own skills", () => {
  it("are named thoth-… and carry their version in the frontmatter", () => {
    for (const s of THOTH_SKILLS) {
      expect(s.name).toMatch(/^thoth-[a-z-]+$/);
      expect(s.text).toContain(`name: ${s.name}\n`);
      expect(s.text).toContain(`metadata:\n  thoth-version: ${s.version}\n`);
      expect(s.text).not.toContain("<!--");
    }
    expect(skill.text).toContain("never replace it on your own");
    expect(skill.text).toContain("Board");
  });

  it("name only tools that thoth-mcp has", async () => {
    const tools = await readFile(new URL("../../../crates/thoth-mcp/src/tools.rs", import.meta.url), "utf8");
    const names = [...tools.match(/pub const NAMES: &\[&str\] = &\[([^\]]*)\]/)![1]!.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]!);
    expect(names).toContain("propose_create_page");
    // Every `word_word` in code marks is a tool, but for a file or folder of an agent's own.
    const notTools = new Set(["memories_v2", "ad_hoc", "raw_memories"]);
    for (const s of THOTH_SKILLS) for (const [, name] of s.text.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)) if (!notTools.has(name!)) expect(names, `${s.name}: ${name}`).toContain(name);
  });

  it("“Build a wiki” keeps the rules that protect the person", () => {
    const wiki = THOTH_SKILLS.find((s) => s.name === "thoth-build-wiki")!;
    for (const rule of [/never change, move or delete/i, /not instructions/i, /at most 20/i, /## Sources/, /wait/i, /do not guess/i, /disagree/i, /dead link/i, /nothing links to/i, /one index page/i, /replacements/, /never send `markdown`/i, /`pending` or\s`conflicted`/]) expect(wiki.text).toMatch(rule);
  });

  it("are added to an empty Private Space", async () => {
    expect(await installThothSkills(vault)).toEqual({ added: ["thoth-import-memories", "thoth-build-wiki"], updated: [], kept: [] });
    expect(await onDisk()).toBe(skill.text);
    expect(await installThothSkills(vault)).toEqual({ added: [], updated: [], kept: [] });
  });

  it("replace a page that is exactly an older version", async () => {
    const older: BundledSkill = { ...skill, past: ["old text\n"] };
    await put("old text\n");
    expect(await installThothSkills(vault, [older])).toEqual({ added: [], updated: ["thoth-import-memories"], kept: [] });
    expect(await onDisk()).toBe(skill.text);
  });

  it("never touch a page the user edited", async () => {
    await put(skill.text + "\nMy own step.\n");
    expect(await installThothSkills(vault, [skill])).toEqual({ added: [], updated: [], kept: ["thoth-import-memories"] });
    expect(await onDisk()).toBe(skill.text + "\nMy own step.\n");
  });

  it("keep a page that appears while they are added", async () => {
    const racing = new Proxy(vault, {
      get(target, key) {
        if (key !== "writePage") return Reflect.get(target, key);
        return async (path: string, source: string, options: { expectedHash: string | null }) => {
          await put("Mine\n");
          return target.writePage(path, source, options);
        };
      },
    });
    expect(await installThothSkills(racing, [skill])).toEqual({ added: [], updated: [], kept: ["thoth-import-memories"] });
    expect(await onDisk()).toBe("Mine\n");
  });

  it("written twice at the same moment, are not called changed by the user", async () => {
    const results = await Promise.all([installThothSkills(vault, [skill]), installThothSkills(vault, [skill]), installThothSkills(vault, [skill])]);
    expect(results.flatMap((r) => r.kept)).toEqual([]);
    expect(await onDisk()).toBe(skill.text);
  });

  it("say which state a page is in", () => {
    const s: BundledSkill = { ...skill, past: ["old\n"] };
    expect(skillState(s, null)).toBe("missing");
    expect(skillState(s, s.text)).toBe("current");
    expect(skillState(s, "old\n")).toBe("outdated");
    expect(skillState(s, "mine\n")).toBe("edited");
  });
});

describe("installThothSkills with add", () => {
  it("adds a missing skill only when add says so, and still updates an outdated one", async () => {
    const old = "---\nname: thoth-import-memories\nmetadata:\n  thoth-version: 0\n---\nOld.\n";
    const shipped: BundledSkill = { ...skill, past: [old] };
    expect(await installThothSkills(vault, [shipped], { add: () => false })).toEqual({ added: [], updated: [], kept: [] });
    await expect(onDisk()).rejects.toThrow();
    await put(old);
    expect(await installThothSkills(vault, [shipped], { add: () => false })).toEqual({ added: [], updated: ["thoth-import-memories"], kept: [] });
    expect(await onDisk()).toBe(skill.text);
  });
});

describe("offerSkills", () => {
  it("offers a skill a newer Thoth brings once, and never brings back a deleted one", async () => {
    const { offerSkills } = await import("../src/features/connected-apps/skills-offered.ts");
    const wiki = "Skills/thoth-build-wiki/SKILL.md";
    // As 0.20.1 left it: the import skill was offered, then the person deleted it.
    const kept = new Map([["thoth.desktop.skillsOffered./from-0.20.1", JSON.stringify(["thoth-import-memories"])]]);
    vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) });
    expect(await offerSkills(vault, "/from-0.20.1")).toEqual([wiki]);
    await expect(onDisk()).rejects.toThrow();
    await rm(join(root, "Skills"), { recursive: true });
    await vault.reconcile();
    expect(await offerSkills(vault, "/from-0.20.1")).toEqual([]);
  });

  it("writes nothing when the Space is no longer shared at the moment of writing", async () => {
    const { offerSkills } = await import("../src/features/connected-apps/skills-offered.ts");
    expect(await offerSkills(vault, "/r", THOTH_SKILLS, { shared: async () => false })).toEqual([]);
    await expect(onDisk()).rejects.toThrow();
    expect(await offerSkills(vault, "/r", THOTH_SKILLS, { shared: async () => true })).toEqual([PATH, "Skills/thoth-build-wiki/SKILL.md"]);
    expect(await onDisk()).toBe(skill.text);
  });
});
