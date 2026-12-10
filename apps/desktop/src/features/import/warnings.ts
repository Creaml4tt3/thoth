/** Human-readable explanations for the warning codes the importers and pipeline emit (text in `src/strings`). */
import { en, type DesktopStrings } from "../../strings/index.ts";

export interface WarningInfo {
  title: string;
  explanation: string;
}

export function describeWarning(code: string, t: DesktopStrings["wizard"] = en.wizard): WarningInfo {
  const known: Record<string, WarningInfo> = t.warnings;
  return Object.hasOwn(known, code) ? known[code]! : { title: code.replace(/_/g, " "), explanation: t.unknownWarning };
}

export const SEVERITY_ORDER: Record<string, number> = { error: 0, warning: 1, info: 2 };

/** The scan's three kinds (spec 6.4): what won't come in, what comes in differently, and what is good to know. */
export type WarningKind = "skip" | "change" | "info";
export const WARNING_KINDS: readonly WarningKind[] = ["skip", "change", "info"];

const SKIP = new Set(["skipped_metadata", "hidden_skipped", "obsidian_config_skipped", "reserved_path", "destination_exists", "file_folder_conflict", "unsafe_path", "symlink_entry", "special_entry", "duplicate_entry", "entry_too_large", "encrypted_entry", "nested_archive"]);
const INFO = new Set(["unresolved_link", "ambiguous_link", "renamed_on_collision", "database_view_csv"]);

/** Which kind a warning is; a code this build does not know goes by its severity. */
export function warningKind(code: string, severity: string): WarningKind {
  if (SKIP.has(code)) return "skip";
  if (INFO.has(code)) return "info";
  return severity === "error" ? "skip" : severity === "info" ? "info" : "change";
}
