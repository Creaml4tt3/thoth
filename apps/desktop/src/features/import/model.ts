import type { ImportSourceKind } from "@thoth/domain";
import { normalizeVaultPath, isReservedPath } from "@thoth/domain";

export type System = "notion" | "obsidian";
export type Format = "zip" | "folder";
/** The five steps (DECISIONS.md, Import): Source, Scan, Where, Import, Done. */
export type Step = "source" | "scan" | "where" | "run" | "done";
export const STEPS: readonly Step[] = ["source", "scan", "where", "run", "done"];

export function sourceKindFor(system: System, format: Format): ImportSourceKind {
  if (system === "notion") return format === "zip" ? "notion-zip" : "notion-folder";
  return format === "zip" ? "obsidian-zip" : "obsidian-vault";
}

/**
 * Validates the new folder the user typed. The reason is a key of the wizard's Where text. The top level is never new,
 * so an empty name is not a place to import into.
 */
export function checkDestination(input: string): { ok: true; root: string } | { ok: false; reason: "needName" | "reserved" | "invalid" } {
  const trimmed = input.trim().replace(/^\/+|\/+$/g, "");
  if (trimmed === "") return { ok: false, reason: "needName" };
  try {
    const root = normalizeVaultPath(trimmed);
    if (isReservedPath(root)) return { ok: false, reason: "reserved" };
    return { ok: true, root };
  } catch {
    return { ok: false, reason: "invalid" };
  }
}
