import type { ConnectedAppsSettings, SetupApp, SetupState } from "@thoth/platform";

/** The apps Thoth can set up, in the order of the list. Codex and the ChatGPT app read one settings file: one row. */
export const SETUP_APPS: readonly SetupApp[] = ["claude-code", "codex", "claude-desktop", "cursor"];

export type RowState = "ready" | "added" | "request" | "connected" | "denied" | "off" | "older" | "edited" | "failed";

export interface AppRow {
  app: SetupApp;
  state: RowState;
  files: SetupState["files"];
  /** Its last successful call in the 30-day log, or null. */
  lastUsed: string | null;
  /** `failed`: what went wrong. Absent when its settings could not be read. */
  reason?: string;
  /** The names it uses that wait for an answer now, and the ones the person denied. */
  asking: string[];
  denied: string[];
  instructions?: SetupState["instructions"];
}

export type AppStatus = Record<SetupApp, SetupState>;

/** One row per app on this computer. `root`: this window's Private Space; `failed`: why the last action on an app failed. */
export function rows(status: AppStatus, settings: ConnectedAppsSettings, root: string, failed: Partial<Record<SetupApp, string>>): AppRow[] {
  const sharing = settings.enabled && settings.listening && settings.spaces.includes(root);
  return SETUP_APPS.filter((app) => status[app].server !== "unavailable").map((app) => {
    const { server, files, names, lastUsed, instructions } = status[app];
    const answers = settings.apps.filter((a) => names.includes(a.name));
    const asking = settings.pending.filter((name) => names.includes(name));
    const denied = answers.filter((a) => !a.allowed).map((a) => a.name);
    const allowed = answers.some((a) => a.allowed);
    const reason = failed[app];
    const state = (): RowState => {
      if (asking.length > 0) return "request";
      if (reason !== undefined || server === "unknown") return "failed";
      if (server === "edited") return "edited";
      if (server === "other") return "older";
      if (server === "none") return "ready";
      if (denied.length > 0 && !allowed) return "denied";
      if (!sharing) return "off";
      return allowed ? "connected" : "added";
    };
    return { app, state: state(), files, lastUsed, asking, denied, ...(reason === undefined ? {} : { reason }), ...(instructions ? { instructions } : {}) };
  });
}

/** Apps asking now that no row shows: a name nobody knows yet, or one of an app Thoth does not find here. */
export function unmatched(status: AppStatus, settings: ConnectedAppsSettings): string[] {
  const known = SETUP_APPS.filter((app) => status[app].server !== "unavailable").flatMap((app) => status[app].names);
  return settings.pending.filter((name) => !known.includes(name));
}
