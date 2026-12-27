import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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

  it("are added to an empty Private Space", async () => {
    expect(await installThothSkills(vault)).toEqual({ added: ["thoth-import-memories"], updated: [], kept: [] });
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
    expect(await installThothSkills(vault)).toEqual({ added: [], updated: [], kept: ["thoth-import-memories"] });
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
    expect(await installThothSkills(racing)).toEqual({ added: [], updated: [], kept: ["thoth-import-memories"] });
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
  it("writes nothing when the Space is no longer shared at the moment of writing", async () => {
    const { offerSkills } = await import("../src/features/connected-apps/skills-offered.ts");
    expect(await offerSkills(vault, "/r", THOTH_SKILLS, { shared: async () => false })).toEqual([]);
    await expect(onDisk()).rejects.toThrow();
    expect(await offerSkills(vault, "/r", THOTH_SKILLS, { shared: async () => true })).toEqual([PATH]);
    expect(await onDisk()).toBe(skill.text);
  });
});
