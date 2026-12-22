/**
 * Export as PDF (0.19.0). The window that asks (the opener) reads the page through the export service, turns every
 * image the view will show into a data URL (object URLs belong to one document) and asks the shell for a window
 * (`export_open`, which refuses during a Quit). That window says it is ready (to the opener only), the opener sends it
 * the page (to that window only), and the window shows the export view in light as the print preview, waits for the
 * fonts and images, prints (`export_print`: the shell's native print on macOS, `window.print()` elsewhere), says how it
 * went and closes itself. Each side gives up after `HANDSHAKE_MS`; the window then closes, the opener shows the problem.
 * The person may close the preview at any time (or quit): the shell closes it without asking and tells the opener it is
 * done, and the opener stops waiting.
 */
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { ExportView, imageSources, type ExportPage } from "./ExportView.tsx";
import type { ExportService, ExportTarget } from "./export-service.ts";
import { whenReady } from "./ready.ts";

export const EXPORT_READY_EVENT = "thoth:export-ready";
export const EXPORT_PAGE_EVENT = "thoth:export-page";
export const EXPORT_DONE_EVENT = "thoth:export-done";
/** The whole export's cap: its text and its images as data URLs, a third bigger than their files (so about 37 MB of images, as `export.tooBig` says). */
export const MAX_EXPORT_BYTES = 50 * 1024 * 1024;
export const HANDSHAKE_MS = 15_000;
/** The view's width on screen; the print layout sets its own (export.css). */
const SCREEN_WIDTH = 720;

/** What crosses to the export window: plain data, each image the view asks for already a data URL (or null). */
export interface ExportPayload {
  title: string;
  markdown: string;
  media: Record<string, string | null>;
}

/** The page with its images inlined; past `MAX_EXPORT_BYTES` it refuses with `tooBig`. */
export async function exportPayload(page: ExportPage, tooBig: string): Promise<ExportPayload> {
  // Lengths, not bytes: data URLs are ASCII, so only non-Latin text is undercounted, and the images dwarf it.
  let size = page.title.length + page.markdown.length;
  if (size > MAX_EXPORT_BYTES) throw new Error(tooBig);
  const media = new Map<string, string | null>();
  for (const src of imageSources(page.markdown)) {
    const url = await page.media(src);
    size += src.length + (url?.length ?? 0);
    if (size > MAX_EXPORT_BYTES) throw new Error(tooBig);
    media.set(src, url);
  }
  return { title: page.title, markdown: page.markdown, media: Object.fromEntries(media) };
}

/** The opener's side of the shell (Tauri's invoke, listen and emitTo; `load-tauri.ts`). */
export interface OpenerApi {
  invoke(command: string, args: Record<string, unknown>): Promise<unknown>;
  listen<T>(event: string, handler: (payload: T) => void): Promise<() => void>;
  emitTo(label: string, event: string, payload: unknown): Promise<void>;
  /** The shell's event when a window has gone (`thoth:window-closed`, its label). */
  closedEvent: string;
}

export function createPrintPage(deps: { service: ExportService; api: OpenerApi; strings: { tooBig: string; printFailed: string }; timeoutMs?: number }) {
  const { api, strings } = deps;
  return async function printPage(target: ExportTarget): Promise<void> {
    const payload = await exportPayload(await deps.service.open(target, { inline: true }), strings.tooBig);
    // Heard from before the window exists: it may be ready before `export_open` has answered.
    const ready = new Set<string>();
    const done = new Map<string, string | null>();
    const closed = new Set<string>();
    let wake = () => {};
    const offs = await Promise.all([
      api.listen<{ window?: unknown } | null>(EXPORT_READY_EVENT, (p) => {
        if (typeof p?.window === "string") ready.add(p.window);
        wake();
      }),
      api.listen<{ window?: unknown; error?: unknown } | null>(EXPORT_DONE_EVENT, (p) => {
        // The first word counts: the shell also says done (no error) when the window goes after the page reported.
        if (typeof p?.window === "string" && !done.has(p.window)) done.set(p.window, typeof p.error === "string" ? p.error : null);
        wake();
      }),
      api.listen<unknown>(api.closedEvent, (label) => {
        if (typeof label === "string") closed.add(label);
        wake();
      }),
    ]);
    const until = (check: () => boolean, ms?: number) =>
      new Promise<boolean>((resolve) => {
        const timer = ms === undefined ? undefined : setTimeout(() => resolve(false), ms);
        wake = () => {
          if (!check()) return;
          clearTimeout(timer);
          resolve(true);
        };
        wake();
      });
    try {
      const label = await api.invoke("export_open", { args: { title: payload.title } });
      if (typeof label !== "string") throw new Error(strings.printFailed);
      const ended = () => done.has(label) || closed.has(label);
      if (!(await until(() => ready.has(label) || ended(), deps.timeoutMs ?? HANDSHAKE_MS))) throw new Error(strings.printFailed);
      // Closed before it was ready: the person stopped it, nothing to send.
      if (ended() && !ready.has(label)) {
        if (done.has(label) && done.get(label) === null) return;
        throw new Error(done.get(label) ?? strings.printFailed);
      }
      await api.emitTo(label, EXPORT_PAGE_EVENT, { window: label, page: payload });
      // No time limit: the person may take a while in the print dialog. The window reports (also when the person closes
      // it), or goes without a word (shown as a failure).
      await until(() => done.has(label) || closed.has(label));
      const error = done.has(label) ? done.get(label) : strings.printFailed;
      if (error) throw new Error(error);
    } finally {
      for (const off of offs) off();
    }
  };
}

/** The export window's side of the shell. The e2e test puts its own as `window.__THOTH_EXPORT__`. */
export interface ExportWindowHooks {
  /** Tells the opener this window listens; the page it sends (rejects after `HANDSHAKE_MS`). */
  receive(): Promise<ExportPayload>;
  /** `export_print`: "native" once the shell has printed, "web" when the page prints itself. */
  print(): Promise<"native" | "web">;
  /** Tells the opener how it went: null, or what went wrong. */
  done(error: string | null): Promise<void>;
  close(): Promise<void>;
}

/** Renders the page sent, waits until fonts and images are ready, prints, reports and closes, whatever happened. */
export async function runExportWindow(hooks: ExportWindowHooks, container: HTMLElement): Promise<void> {
  let error: string | null = null;
  try {
    const payload = await hooks.receive();
    const images = payload.media;
    const page: ExportPage = { title: payload.title, markdown: payload.markdown, media: async (src) => (Object.hasOwn(images, src) ? (images[src] ?? null) : null) };
    // The print dialog offers the document's title as the file's name.
    document.title = payload.title;
    flushSync(() => createRoot(container).render(createElement(ExportView, { page, theme: "light", width: SCREEN_WIDTH })));
    await whenReady(container);
    if ((await hooks.print()) === "web") window.print();
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  await hooks.done(error).catch(() => undefined);
  await hooks.close();
}
