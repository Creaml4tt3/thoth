// Text from a template (spec 2026-12-03 §1 rule 3), shared by Today and page templates: links still reach the same
// pages from the new page's place, placeholders filled, the template's title replaced, and its `thoth_id` never copied.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { LinkResolver, parseFrontmatter, parsePage } from "@thoth/content";
import { openNodeVault } from "@thoth/local-store/node";
import type { Vault } from "@thoth/local-store";
import { textFromTemplate } from "../src/features/shell/from-template.ts";

let root: string;
let vault: Vault;
const put = async (path: string, text: string) => {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), text);
};
const NOV_4 = new Date(2026, 10, 4, 9, 5);
const TEMPLATE = [
  "---",
  "thoth_id: 01TEMPLATEID0000000000000",
  "tags: [meeting]",
  'date: "{{date}}"',
  "---",
  "# Meeting",
  "",
  "For {{title}} on {{date:dddd}} at {{time}}. {{x}} `{{date}}`",
  "",
  "See [[Plan]] and [x](../Docs/a.md).",
  "",
].join("\n");

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "thoth-from-template-"));
  await put("Plan.md", "# Plan\n");
  await put("Docs/a.md", "# A\n");
  await put("Templates/Meeting.md", TEMPLATE);
  vault = (await openNodeVault(root)).vault;
});
afterEach(async () => {
  await vault.close();
  await rm(root, { recursive: true, force: true });
});

const make = (thothId?: string) =>
  textFromTemplate(vault, { path: "Templates/Meeting.md", source: TEMPLATE }, "Work/New.md", { title: "New", now: NOV_4, ...(thothId ? { thothId } : {}) });

it("fills placeholders, retitles, and keeps tags; code and unknown placeholders stay", async () => {
  const text = await make();
  expect(text).toContain("# New\n");
  expect(text).toContain("For New on Wednesday at 09:05. {{x}} `{{date}}`");
  const front = parseFrontmatter(text).data;
  expect(front["tags"]).toEqual(["meeting"]);
  expect(front["date"]).toBe("2026-11-04");
});

it("removes the template's thoth_id, or sets the one given", async () => {
  expect(parseFrontmatter(await make()).data["thoth_id"]).toBeUndefined();
  expect(parseFrontmatter(await make("01PAGEID000000000000000000")).data["thoth_id"]).toBe("01PAGEID000000000000000000");
});

it("rewrites links so they reach the same pages from the new page's folder", async () => {
  const text = await make();
  const pages = (await vault.listPages()).map((p) => ({ path: p.path, aliases: p.aliases }));
  const files = [...(await vault.scanFiles()).files, "Work/New.md"];
  const resolver = new LinkResolver(files, [...pages, { path: "Work/New.md", aliases: [] }]);
  const reached = parsePage("Work/New.md", text).references.map((ref) => resolver.resolve("Work/New.md", ref));
  expect(reached.map((r) => (r.state === "resolved" ? r.path : r.state))).toEqual(["Plan.md", "Docs/a.md"]);
});

it("adds no frontmatter to a template that has none", async () => {
  const text = await textFromTemplate(vault, { path: "Templates/Plain.md", source: "# Plain\n\n- [ ] {{title}}\n" }, "New.md", { title: "New", now: NOV_4 });
  expect(text).toBe("# New\n\n- [ ] New\n");
});

it("rewrites links against the new page's own aliases, which it takes from the template", async () => {
  // [[Recurring]] reaches the template by its alias; the new page takes that alias too, so the bare name would be ambiguous.
  const source = "---\naliases: [Recurring]\n---\n# Standup\n\nSee [[Recurring]].\n";
  await put("Templates/Standup.md", source);
  await vault.reconcile();
  const text = await textFromTemplate(vault, { path: "Templates/Standup.md", source }, "Work/Monday.md", { title: "Monday", now: NOV_4 });
  const pages = (await vault.listPages()).map((p) => ({ path: p.path, aliases: p.aliases }));
  const files = [...(await vault.scanFiles()).files, "Work/Monday.md"];
  const resolver = new LinkResolver(files, [...pages, { path: "Work/Monday.md", aliases: ["Recurring"] }]);
  const [reference] = parsePage("Work/Monday.md", text).references;
  expect(resolver.resolve("Work/Monday.md", reference!)).toEqual({ state: "resolved", path: "Templates/Standup.md" });
});
