/** What each AI app's row says (spec 2026-12-26): one state per app, worked out from the host's answers only. */
import { beforeEach, describe, expect, it } from "vitest";
import type { ConnectedAppsSettings, SetupApp, SetupState } from "@thoth/platform";
import { FakeConnectedApps } from "./support/connected-apps.ts";
import { rows, unmatched, type AppRow } from "../src/features/connected-apps/app-rows.ts";

const ROOT = "/Users/someone/Notes";
let status: Record<SetupApp, SetupState>;
let settings: ConnectedAppsSettings;
const row = (app: SetupApp, failed = {}): AppRow | undefined => rows(status, settings, ROOT, failed).find((r) => r.app === app);
const answered = (name: string, allowed: boolean) => ({ name, allowed, decidedAt: "2026-12-26T09:00:00Z", propose: null });

beforeEach(() => {
  const fake = new FakeConnectedApps();
  status = fake.setup;
  settings = { ...fake.state, enabled: true, listening: true, spaces: [ROOT] };
});

describe("an app's row", () => {
  it("is not there for an app this computer does not have; the others keep their order", () => {
    status["claude-desktop"].server = "unavailable";
    expect(rows(status, settings, ROOT, {}).map((r) => r.app)).toEqual(["claude-code", "codex", "cursor"]);
  });

  it("ready: no Thoth entry", () => {
    expect(row("cursor")!.state).toBe("ready");
    // Allowed or denied once, then taken out by hand: still only Set up.
    settings.apps = [answered("claude-code", false)];
    expect(row("claude-code")!.state).toBe("ready");
  });

  it("added: this Thoth's entry, the app not allowed yet", () => {
    status.codex.server = "this";
    expect(row("codex")!.state).toBe("added");
  });

  it("connected: allowed, with its last call when the log still has one", () => {
    status["claude-code"].server = "this";
    settings.apps = [answered("claude-code", true)];
    // Allowed, but nothing in the 30-day log: not "open the app to finish".
    expect(row("claude-code")).toMatchObject({ state: "connected", lastUsed: null });
    status["claude-code"].lastUsed = "2026-12-26T10:00:00Z";
    expect(row("claude-code")).toMatchObject({ state: "connected", lastUsed: "2026-12-26T10:00:00Z" });
  });

  it("denied: the person said no, whether or not the Space is shared", () => {
    status["claude-code"].server = "this";
    settings.apps = [answered("claude-code", false)];
    settings.spaces = [];
    expect(row("claude-code")).toMatchObject({ state: "denied", denied: ["claude-code"] });
  });

  it("off: set up, but this Private Space is not shared, or Connected apps is off", () => {
    status.cursor.server = "this";
    settings.spaces = ["/Users/someone/Other"];
    expect(row("cursor")!.state).toBe("off");
    settings.spaces = [ROOT];
    settings.enabled = settings.listening = false;
    expect(row("cursor")!.state).toBe("off");
  });

  it("older and edited: another copy's entry, and one changed by hand", () => {
    status.cursor.server = "other";
    status.codex.server = "edited";
    expect(row("cursor")!.state).toBe("older");
    expect(row("codex")!.state).toBe("edited");
  });

  it("failed: the last action's reason, or no reason when its settings cannot be read", () => {
    status.cursor.server = "this";
    expect(row("cursor", { cursor: "No room" })).toMatchObject({ state: "failed", reason: "No room" });
    status.codex.server = "unknown";
    expect(row("codex")!.state).toBe("failed");
    expect(row("codex")!.reason).toBeUndefined();
  });

  it("request: the app is asking now, which beats every other state", () => {
    settings.pending = ["claude-code"];
    settings.spaces = [];
    for (const server of ["none", "this", "other", "edited", "unknown"] as const) {
      status["claude-code"].server = server;
      expect(row("claude-code", { "claude-code": "No room" }), server).toMatchObject({ state: "request", asking: ["claude-code"] });
    }
  });

  it("names nobody knows match no row", () => {
    settings.pending = ["codex-mcp-client", "Some App"];
    expect(unmatched(status, settings)).toEqual(["Some App"]);
    // An app not on this computer has no row to show its request in.
    status.codex.server = "unavailable";
    expect(unmatched(status, settings)).toEqual(["codex-mcp-client", "Some App"]);
  });
});
