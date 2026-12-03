// Starter templates (spec 2026-12-03 §2, §3; ADR-0060 rules 7–9): the shipped texts match the spec, and a starter is
// written only by an exclusive create into the Templates folder as it is on disk; a file already there, under either
// language's name and in any case or Unicode form, is used as it is and never replaced.
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseFrontmatter } from "@thoth/content";
import { openNodeVault } from "@thoth/local-store/node";
import type { Vault } from "@thoth/local-store";
import { isTemplatePath } from "@thoth/app-ui/templates/folder.ts";
import { ensureStarter, STARTERS, type Starter } from "../src/features/templates/starters.ts";
import { AmbiguousTemplateError, TemplatesNotFolderError } from "../src/features/templates/folder.ts";

const SPEC = new URL("../../../docs/superpowers/specs/2026-12-03-page-templates-design.md", import.meta.url);
const byId = (id: Starter["id"]) => STARTERS.find((s) => s.id === id)!;
const headings = (text: string) => text.split("\n").filter((l) => /^#{1,6} /.test(l)).length;

describe("the starter texts", () => {
  it("are the seven of the spec, without Decision, each English text exactly the spec's block", async () => {
    const spec = await readFile(SPEC, "utf8");
    const blocks = new Map([...spec.matchAll(/\*\*[^*]+\*\* \(`([^`]+)\.md`\)\n\n```markdown\n([\s\S]*?)```\n/g)].map((m) => [m[1]!, m[2]!]));
    expect(STARTERS.map((s) => s.id)).toEqual(["meeting", "daily", "project", "weekly", "person", "reading", "todo"]);
    expect(blocks.size).toBe(7);
    for (const s of STARTERS) expect(s.text.en).toBe(blocks.get(s.file.en));
  });

  it("parse as frontmatter before filling, carry no thoth_id, and match between English and Thai", () => {
    for (const s of STARTERS) {
      for (const lang of ["en", "th"] as const) {
        const parsed = parseFrontmatter(s.text[lang]);
        expect(parsed.error, `${s.id} ${lang}`).toBeUndefined();
        expect(parsed.data["thoth_id"]).toBeUndefined();
      }
      expect(headings(s.text.th), s.id).toBe(headings(s.text.en));
      expect(parseFrontmatter(s.text.th).data["tags"]).toEqual(parseFrontmatter(s.text.en).data["tags"]);
      expect(s.name.th).not.toBe(s.name.en);
    }
    expect(byId("daily").file).toEqual({ en: "Daily", th: "Daily" });
  });
});

describe("the template folder", () => {
  it("is the top-level Templates folder in any case", () => {
    expect(["Templates/a.md", "templates/x/b.md", "TEMPLATES/c.canvas"].map(isTemplatePath)).toEqual([true, true, true]);
    expect(["Templates.md", "TemplatesX/a.md", "Work/Templates/a.md", "Templates"].map(isTemplatePath)).toEqual([false, false, false, false]);
  });
});

describe("ensureStarter", () => {
  let root: string;
  let vault: Vault;
  const put = async (path: string, text: string) => {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  };
  const read = (path: string) => readFile(join(root, path), "utf8");
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "thoth-starters-"));
  });
  afterEach(async () => {
    await vault.close();
    await rm(root, { recursive: true, force: true });
  });
  const open = async () => (vault = (await openNodeVault(root)).vault);

  it("writes a missing starter in the app's language, making the folder", async () => {
    await open();
    expect(await ensureStarter(vault, byId("meeting"), "en")).toEqual({ path: "Templates/Meeting notes.md", added: true });
    expect(await read("Templates/Meeting notes.md")).toBe(byId("meeting").text.en);
    expect(await ensureStarter(vault, byId("project"), "th")).toEqual({ path: "Templates/สรุปโครงการ.md", added: true });
    expect(await ensureStarter(vault, byId("daily"), "th")).toEqual({ path: "Templates/Daily.md", added: true });
  });

  it("writes into the folder as it is spelled on disk", async () => {
    await put("templates/Other.md", "# Other\n");
    await open();
    expect(await ensureStarter(vault, byId("todo"), "en")).toEqual({ path: "templates/To-do list.md", added: true });
  });

  it("uses a file of the person's own with the starter's name, in any case or language, and never changes it", async () => {
    const mine = "---\nx: 1\n---\n# my meeting notes\n";
    await put("templates/meeting notes.md", mine);
    await put("templates/บันทึกการอ่าน.md", "# อ่าน\n");
    await open();
    expect(await ensureStarter(vault, byId("meeting"), "en")).toEqual({ path: "templates/meeting notes.md", added: false });
    expect(await ensureStarter(vault, byId("meeting"), "th")).toEqual({ path: "templates/meeting notes.md", added: false });
    expect(await ensureStarter(vault, byId("reading"), "en")).toEqual({ path: "templates/บันทึกการอ่าน.md", added: false });
    expect(await read("templates/meeting notes.md")).toBe(mine);
  });

  it("finds a template whose name is in another Unicode form on disk", async () => {
    // A Latin letter with a combining accent beside Thai: NFC and NFD really differ (Thai alone does not change).
    const nfc = "Café ประชุม".normalize("NFC");
    const nfd = nfc.normalize("NFD");
    expect(nfd).not.toBe(nfc);
    await put(`Templates/${nfd}.md`, "# x\n");
    await open();
    const { templateFile } = await import("../src/features/templates/apply.ts");
    const found = await templateFile(vault, `page:Templates/${nfc}.md`, "th");
    expect(found.path.normalize("NFC")).toBe(`Templates/${nfc}.md`);
    expect(found.added).toBe(false);
  });

  it("uses the file another window wrote between the look and the create", async () => {
    await open();
    const theirs = "# theirs\n";
    const raced: Vault = Object.create(vault, {
      writePage: {
        value: async (path: string, source: string, options: { expectedHash: string | null }) => {
          await put(path, theirs);
          return vault.writePage(path, source, options);
        },
      },
    });
    expect(await ensureStarter(raced, byId("weekly"), "en")).toEqual({ path: "Templates/Weekly review.md", added: false });
    expect(await read("Templates/Weekly review.md")).toBe(theirs);
  });

  it("writes nothing when a plain file is called Templates", async () => {
    await put("Templates", "not a folder");
    await open();
    await expect(ensureStarter(vault, byId("meeting"), "en")).rejects.toBeInstanceOf(TemplatesNotFolderError);
    expect(await read("Templates")).toBe("not a folder");
  });

  it("reports two files with the starter's name instead of picking one", async () => {
    await put("Templates/Person.md", "# a\n");
    await put("Templates/บุคคล.md", "# b\n");
    await open();
    await expect(ensureStarter(vault, byId("person"), "en")).rejects.toBeInstanceOf(AmbiguousTemplateError);
  });
});

describe("a template of the person's own, picked", () => {
  it("is checked again against the folded names on disk: two spellings of one name are reported, not guessed", async () => {
    const { templateFile } = await import("../src/features/templates/apply.ts");
    const root = await mkdtemp(join(tmpdir(), "thoth-own-template-"));
    await mkdir(join(root, "Templates"), { recursive: true });
    await writeFile(join(root, "Templates/Retro.md"), "# Retro\n");
    const vault = (await openNodeVault(root)).vault;
    try {
      expect(await templateFile(vault, "page:Templates/Retro.md", "en")).toMatchObject({ path: "Templates/Retro.md", added: false });
      // A case-sensitive disk with both spellings.
      const both: Vault = Object.create(vault, { scanFiles: { value: async () => ({ files: ["Templates/Retro.md", "Templates/retro.md"], skipped: [] }) } });
      await expect(templateFile(both, "page:Templates/Retro.md", "en")).rejects.toBeInstanceOf(AmbiguousTemplateError);
      const gone: Vault = Object.create(vault, { scanFiles: { value: async () => ({ files: [], skipped: [] }) } });
      await expect(templateFile(gone, "page:Templates/Retro.md", "en")).rejects.toThrow(/no longer/);
    } finally {
      await vault.close();
      await rm(root, { recursive: true, force: true });
    }
  });
});
