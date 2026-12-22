/**
 * "Export this page" from anywhere (the page's "…" menu, the trees' menus, the palette): the shell is the one
 * listener, so it can show a refusal where it shows other errors. Tasks 4 and 6 hang the PDF and the image on it.
 */
import type { ExportTarget } from "./export-service.ts";

export type ExportKind = "pdf" | "image";
type Listener = (kind: ExportKind, target: ExportTarget) => void;

const listeners = new Set<Listener>();

export function requestExport(kind: ExportKind, target: ExportTarget): void {
  for (const listener of [...listeners]) listener(kind, target);
}

export function onExportRequest(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
