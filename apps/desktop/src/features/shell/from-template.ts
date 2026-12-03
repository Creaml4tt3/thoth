/**
 * Text from a template (spec 2026-12-03 §1 rule 3), shared by Today and page templates: the template's links rewritten
 * so they reach the same pages from `target`, its placeholders filled (ADR-0051 rule 10), its title replaced by the
 * page's, and its own `thoth_id` never copied.
 */
import { fillPlaceholders, LinkResolver, parsePage, updateFrontmatter } from "@thoth/content";
import { basename, stripExtension } from "@thoth/domain";
import type { Vault } from "@thoth/local-store";
import { applyRewrites } from "@thoth/transfer";
import { relinked } from "./duplicate.ts";
import { retitle } from "./rename.ts";

/** `thothId`: the page's own; absent, the template's is removed and `Vault.createPage` gives the new page one. */
export async function textFromTemplate(vault: Vault, template: { path: string; source: string }, target: string, options: { title: string; now: Date; thothId?: string }): Promise<string> {
  const [scan, pages, folders] = await Promise.all([vault.scanFiles(), vault.listPages(), vault.listFolders()]);
  const resolvable = pages.map((p) => ({ path: p.path, aliases: p.aliases }));
  const before = new LinkResolver(scan.files, resolvable, folders);
  // The new page keeps the template's aliases (filled): links must not become ambiguous with them.
  const aliases = parsePage(target, fillPlaceholders(template.source, { now: options.now, title: options.title })).aliases;
  const after = new LinkResolver([...scan.files, target], [...resolvable.filter((p) => p.path !== target), { path: target, aliases }], folders);
  let text = applyRewrites(template.source, relinked(template.path, target, template.source, before, after, (p) => p), { labelBareWikilinks: true });
  text = fillPlaceholders(text, { now: options.now, title: options.title });
  text = retitle(target, text, stripExtension(basename(template.path)), options.title);
  return updateFrontmatter(text, { thoth_id: options.thothId });
}
