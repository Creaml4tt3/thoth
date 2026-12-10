/**
 * Using a template (spec 2026-12-03 §4.2, ADR-0060 rule 5): the starter written first if it is one, the template's
 * text made for this page, and written through the page session only while the page is still exactly the empty text
 * the picker saw. Undo is the same, on the applied text.
 */
import { parseFrontmatter } from "@thoth/content";
import { basename, collisionKey, isStableId, newStableId, stripExtension } from "@thoth/domain";
import { readDailySettings, type Vault } from "@thoth/local-store";
import type { PageSession } from "@thoth/app-ui/editor/page-session.ts";
import { isEmptyPage } from "@thoth/app-ui/templates/empty-page.ts";
import type { DesktopStrings } from "../../strings/en.ts";
import { textFromTemplate } from "../shell/from-template.ts";
import { AmbiguousTemplateError, TemplatesNotFolderError } from "./folder.ts";
import { ensureStarter, STARTERS, type Lang } from "./starters.ts";

/** What the picker hands over: `page:<path>` or `starter:<id>`. */
export type TemplateId = string;

/** The template's file, the starter written first when needed. `added`: this call wrote it. */
export async function templateFile(vault: Vault, id: TemplateId, lang: Lang): Promise<{ path: string; name: string; added: boolean; daily: boolean }> {
  if (id.startsWith("page:")) {
    const wanted = id.slice("page:".length);
    // As the disk has it now, names folded as the vault folds them: two spellings of it (a case-sensitive disk) are
    // the person's to tell apart, and a file gone since the list was made is said so.
    const found = (await vault.scanFiles()).files.filter((f) => collisionKey(f) === collisionKey(wanted));
    if (found.length > 1) throw new AmbiguousTemplateError(basename(wanted));
    if (found.length === 0) throw new Error(`${wanted} is no longer there`);
    const path = found[0]!;
    return { path, name: stripExtension(basename(path)), added: false, daily: false };
  }
  const starter = STARTERS.find((s) => `starter:${s.id}` === id);
  if (!starter) throw new Error(`No template ${id}`);
  const { path, added } = await ensureStarter(vault, starter, lang);
  return { path, name: starter.name[lang], added, daily: starter.id === "daily" };
}

export type Applied = { kind: "applied"; name: string; text: string; replaced: string; notes: string[] } | { kind: "refused"; message: string; notes: string[] };

/** The person's words for a failure. */
export function failureText(error: unknown, t: DesktopStrings["templates"]): string {
  if (error instanceof TemplatesNotFolderError) return t.notFolder;
  if (error instanceof AmbiguousTemplateError) return t.ambiguous(error.file);
  return t.failed(error instanceof Error ? error.message : String(error));
}

/**
 * Applies template `id` to the open page at `path`, whose text the picker saw as `seen`. Nothing is written over a page
 * that changed since (typing, another window, an agent, the disk) or that is not empty.
 */
export async function applyTemplate(input: { vault: Vault; session: PageSession; path: string; id: TemplateId; seen: string; lang: Lang; now: Date; t: DesktopStrings["templates"] }): Promise<Applied> {
  const { vault, session, path, seen, t } = input;
  if (!isEmptyPage(seen)) return { kind: "refused", message: t.changed, notes: [] };
  let file;
  try {
    file = await templateFile(vault, input.id, input.lang);
  } catch (error) {
    return { kind: "refused", message: failureText(error, t), notes: [] };
  }
  const notes: string[] = [];
  if (file.added) {
    notes.push(t.added(file.path));
    // Today reads this file only when its template setting names it (ADR-0050 rule 13).
    const daily = file.daily ? (await readDailySettings(vault).catch(() => null))?.settings.template : null;
    if (daily && collisionKey(daily) === collisionKey(file.path)) notes.push(t.today);
  }
  const refused = (message: string): Applied => (file.added ? { kind: "refused", message: t.savedNotUsed(file.path, message), notes: [] } : { kind: "refused", message, notes });
  try {
    const template = await vault.readPage(file.path);
    if (!template.editable) return refused(t.failed(file.path));
    const own = parseFrontmatter(seen).data["thoth_id"];
    const thothId = typeof own === "string" && isStableId(own) ? own : newStableId();
    const title = stripExtension(basename(path));
    const text = await textFromTemplate(vault, { path: file.path, source: template.source }, path, { title, now: input.now, thothId });
    const outcome = await session.restore(text, { kind: "you" }, { expected: seen });
    if (outcome === "conflict") return refused(t.changed);
    if (outcome === "error") return refused(t.failed(session.getState().error ?? ""));
    return { kind: "applied", name: file.name, text, replaced: outcome.replaced, notes };
  } catch (error) {
    return refused(failureText(error, t));
  }
}

/**
 * Undo from the toast after the page left the screen (its session is gone): the text from before, written to this page
 * only while its file is still exactly the applied text; a page renamed, changed or gone since is left alone.
 */
export async function undoTemplateOnDisk(vault: Vault, path: string, applied: { text: string; replaced: string }, t: DesktopStrings["templates"]): Promise<string> {
  try {
    const page = await vault.readPage(path);
    if (!page.editable || page.source !== applied.text) return t.undoChanged;
    await vault.writePage(path, applied.replaced, { expectedHash: page.hash });
    return t.undone;
  } catch {
    return t.undoChanged;
  }
}

/** Undo: the text from before, only while the page is still exactly the applied text. */
export async function undoTemplate(session: PageSession, applied: { text: string; replaced: string }, t: DesktopStrings["templates"]): Promise<string> {
  const outcome = await session.restore(applied.replaced, { kind: "you" }, { expected: applied.text });
  return outcome === "conflict" || outcome === "error" ? t.undoChanged : t.undone;
}
