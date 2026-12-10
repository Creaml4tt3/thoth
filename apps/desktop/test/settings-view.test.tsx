// @vitest-environment jsdom
// Settings as one screen (spec 6.1, plan 0.15 Task 14): 13 sections in four groups, in order, with "Find a setting" on top.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ModuleStatus, Modules, UpdateSettings, Updates } from "@thoth/platform";
import { cleanup, openApp, screen, waitFor, within } from "./support/render.tsx";
import { createNodePlatform, tempDirs } from "./support/node-platform.ts";
import { ALPHA, seed } from "./support/fixtures.ts";
import { FakeBackups } from "./support/backups.ts";
import { FakeConnectedApps } from "./support/connected-apps.ts";
import { FakeServers } from "../../../tests/helpers/fake-servers.ts";

const dirs = tempDirs();
let root: string;

beforeEach(async () => {
  localStorage.clear();
  root = await dirs.dir();
  await seed(root, { "Alpha.md": ALPHA });
});
afterEach(async () => {
  cleanup();
  localStorage.clear();
  await dirs.cleanup();
});

/** The update host, never checking (notify off), so the Updates section shows and stays quiet. */
const UPDATE_SETTINGS: UpdateSettings = { available: true, current: "0.16.0", notify: false, install: true, canInstall: false, skipped: null, lastChecked: null };
const updates: Updates = {
  settings: async () => UPDATE_SETTINGS,
  setNotify: async () => UPDATE_SETTINGS,
  setInstall: async () => UPDATE_SETTINGS,
  setInstallOnQuit: async () => UPDATE_SETTINGS,
  skip: async () => UPDATE_SETTINGS,
  check: async () => ({ state: "off" }),
  install: async () => ({ phase: "idle" }),
  cancel: async () => ({ phase: "idle" }),
  status: async () => ({ phase: "idle" }),
  takeReopen: async () => null,
  restart: async () => ({ state: "restarting" }),
  onProgress: async () => () => undefined,
};

/** A modules host with nothing installed. */
const MODULES: ModuleStatus = { available: true, runtime: "1", models: [], autoUpdate: false, job: { state: "idle" } };
const modules: Modules = {
  status: async () => MODULES,
  install: async () => MODULES,
  cancel: async () => MODULES,
  remove: async () => MODULES,
  restore: async () => MODULES,
  setAutoUpdate: async () => MODULES,
  read: async () => ({ model: "fast", pages: [] }),
  cancelRead: async () => undefined,
  onProgress: async () => () => undefined,
  onReadProgress: async () => () => undefined,
};

async function openSettings(servers = new FakeServers()) {
  const data = await dirs.dir();
  const platform = createNodePlatform({ vault: root, servers, updates, modules, backups: new FakeBackups(), connectedApps: new FakeConnectedApps(), agents: { dataDir: data, searchDirs: [] } });
  const app = await openApp(root, {}, platform);
  await screen.findByRole("tree", { name: "Pages in this Private Space" }, { timeout: 15_000 });
  await app.user.click(screen.getAllByRole("button", { name: "Settings" })[0]!);
  const list = await screen.findByRole("tablist", { name: "Settings sections" });
  return { app, list };
}

/** Each tab with the group it is listed under (its description). */
const listed = (list: HTMLElement) => within(list).getAllByRole("tab").map((tab) => `${document.getElementById(tab.getAttribute("aria-describedby") ?? "")?.textContent ?? "?"} / ${tab.textContent}`);

// Four optional hosts and an agent check make this app slow to start on a busy machine.
describe("Settings: one screen", { timeout: 60_000 }, () => {
  it("lists the 13 sections in four groups, in order, with Find a setting on top", async () => {
    const { list } = await openSettings();
    await waitFor(() => expect(within(list).getAllByRole("tab")).toHaveLength(13));
    expect(listed(list)).toEqual([
      "You / Appearance",
      "You / Editor",
      "You / Notifications",
      "This Private Space / Private Space",
      "This Private Space / Backups",
      "This Private Space / Today",
      "This Private Space / Import notes",
      "Connections / Servers",
      "Connections / Thoth assistant",
      "Connections / Connected apps",
      "App / Modules",
      "App / Updates",
      "App / Help and feedback",
    ]);
    // The groups' labels, once each, in the list's order; and the search box comes before the list.
    expect([...list.querySelectorAll(".settings-group")].map((el) => el.textContent)).toEqual(["You", "This Private Space", "Connections", "App"]);
    const find = screen.getByRole("searchbox", { name: "Find a setting" });
    expect(find.getAttribute("placeholder")).toBe("Find a setting");
    expect(find.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The page holds the sections in the same order, so a search lists its matches in it too.
    expect([...document.querySelectorAll(".settings > section > h2")].map((h) => h.id)).toEqual(within(list).getAllByRole("tab").map((tab) => tab.id.replace(/-tab$/, "")));
  });

  it("lists the Private Space’s own settings (its index, backups, daily note) under This Private Space", async () => {
    const { app, list } = await openSettings();
    await app.user.click(await within(list).findByRole("tab", { name: "Private Space" }));
    expect(screen.getByRole("button", { name: "Rebuild index" })).toBeTruthy();
    expect(listed(list).filter((x) => x.startsWith("This Private Space"))).toEqual(["This Private Space / Private Space", "This Private Space / Backups", "This Private Space / Today", "This Private Space / Import notes"]);
  });

  it("“sign out” finds Servers", async () => {
    const servers = new FakeServers();
    servers.connect({ url: "http://127.0.0.1:8080", name: "Team server", tokens: ["thoth_pat_good"], account: { id: "usr_me", displayName: "Ada" } });
    const { app, list } = await openSettings(servers);
    await within(list).findByRole("tab", { name: "Servers" });
    await screen.findByRole("article", { name: "Team server", hidden: true });
    await app.user.type(screen.getByRole("searchbox", { name: "Find a setting" }), "sign out");
    await waitFor(() => expect(within(list).getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Servers"]));
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
  });

  it("shows Modules and Backups only where the build has them", async () => {
    const app = await openApp(root, {}, createNodePlatform({ vault: root }));
    await screen.findByRole("tree", { name: "Pages in this Private Space" }, { timeout: 15_000 });
    await app.user.click(screen.getAllByRole("button", { name: "Settings" })[0]!);
    const list = await screen.findByRole("tablist", { name: "Settings sections" });
    const names = within(list).getAllByRole("tab").map((tab) => tab.textContent);
    expect(names).not.toContain("Modules");
    expect(names).not.toContain("Backups");
    expect(names).toContain("Today");
  });
});
