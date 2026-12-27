// @vitest-environment jsdom
/** The one card about AI apps on Home (spec 2026-12-26): Almost there, a new app found, or Use your notes; never two. */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SetupApp } from "@thoth/platform";
import { setLangPreference } from "../src/strings/index.ts";
import { cleanup, openApp, screen, waitFor, within } from "./support/render.tsx";
import { createNodePlatform, tempDirs } from "./support/node-platform.ts";
import { FakeConnectedApps } from "./support/connected-apps.ts";

const dirs = tempDirs();
let root: string;
let apps: FakeConnectedApps;
beforeEach(async () => {
  localStorage.clear();
  root = await dirs.dir();
  await writeFile(join(root, "Plan.md"), "# Plan\n");
  apps = new FakeConnectedApps();
  for (const app of Object.values(apps.setup)) app.server = "unavailable";
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  setLangPreference("system");
  localStorage.clear();
  await dirs.cleanup();
});

/** Opens a Private Space known before, on Home, and waits until the apps were read. */
async function open() {
  const read = vi.spyOn(apps, "setupStatus");
  const before = read.mock.calls.length;
  const app = await openApp(root, {}, createNodePlatform({ vault: root, connectedApps: apps, recent: [root] }));
  // It opens on its first page.
  await screen.findByRole("tab", { name: "Plan" });
  await app.user.click(within(screen.getByRole("group", { name: "Views" })).getByRole("button", { name: "Home" }));
  await screen.findByTestId("home");
  await waitFor(() => expect(read.mock.calls.length).toBeGreaterThan(before));
  await settle();
  return app;
}
/** The app opened again later: only what the cards remember is kept. */
async function reopen() {
  cleanup();
  for (const key of Object.keys(localStorage)) if (!/connectDismissed|appsSeen/.test(key)) localStorage.removeItem(key);
  later();
  return open();
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));
const card = () => screen.queryByTestId("home-connect");
const title = () => (card() ? within(card()!).getByRole("heading", { level: 2 }).textContent : null);
const back = async () => {
  window.dispatchEvent(new Event("focus"));
  await settle();
};
/** Later than the minute an answer is good for. */
const later = () => vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61_000);
const has = (app: SetupApp, server: "none" | "this" = "none") => void (apps.setup[app].server = server);
const share = () => {
  apps.state = { ...apps.state, enabled: true, listening: true, spaces: [root] };
};

describe("which card", () => {
  it("nothing set up: Use your notes in your AI apps, and Connect opens the list", async () => {
    has("cursor");
    const app = await open();
    expect(title()).toBe("Use your notes in your AI apps");
    await app.user.click(within(card()!).getByRole("button", { name: "Connect" }));
    expect(await screen.findByTestId("ai-apps")).toBeTruthy();
  });

  it("none where no app is on this computer, where apps cannot connect, or when they cannot be read", async () => {
    await open();
    expect(card()).toBeNull();
    has("cursor");
    apps.state = { ...apps.state, available: false, setup: null };
    await reopen();
    expect(card()).toBeNull();
    apps = new FakeConnectedApps();
    vi.spyOn(apps, "setupStatus").mockRejectedValue(new Error("no"));
    await reopen();
    expect(card()).toBeNull();
  });

  it("an app is set up and works: no card", async () => {
    has("claude-code", "this");
    share();
    apps.state.apps = [{ name: "claude-code", allowed: true } as (typeof apps.state.apps)[number]];
    await open();
    expect(card()).toBeNull();
  });

  it("another app was answered here before, set up by hand: no card", async () => {
    has("cursor");
    share();
    apps.state.apps = [{ name: "Some App", allowed: true } as (typeof apps.state.apps)[number]];
    await open();
    expect(card()).toBeNull();
  });

  it("added but not used yet: Almost there, with a question to copy that names a real page", async () => {
    has("claude-code", "this");
    has("cursor");
    share();
    const app = await open();
    await waitFor(() => expect(title()).toBe("Almost there"));
    expect(card()!.textContent).toContain("Open Claude Code and ask about a page. Then allow it here.");
    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    await app.user.click(await within(card()!).findByRole("button", { name: "Copy" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('In Thoth, find my page "Plan" and sum it up.'));
  });

  it("an app whose own name is not known yet never says Almost there: Thoth could not see it finish", async () => {
    has("claude-desktop", "this");
    share();
    await open();
    expect(card()).toBeNull();
  });
});

describe("a new app on this computer", () => {
  it("is found when the person comes back, not among the first ones, and Review opens the list", async () => {
    has("claude-code", "this");
    share();
    apps.state.apps = [{ name: "claude-code", allowed: true } as (typeof apps.state.apps)[number]];
    has("codex");
    const app = await open();
    expect(card()).toBeNull();
    has("cursor");
    later();
    await back();
    expect(title()).toMatch(/^Found Cursor on this (Mac|computer)$/);
    await app.user.click(within(card()!).getByRole("button", { name: "Review" }));
    expect(await screen.findByTestId("ai-apps")).toBeTruthy();
    await reopen();
    expect(card()).toBeNull();
  });

  it("is not new again after it was set up and disconnected", async () => {
    has("claude-code", "this");
    share();
    apps.state.apps = [{ name: "claude-code", allowed: true } as (typeof apps.state.apps)[number]];
    await open();
    has("cursor", "this");
    later();
    await back();
    has("cursor");
    await reopen();
    expect(card()).toBeNull();
  });
});

describe("dismissing", () => {
  it("is remembered, for each app and for Use your notes", async () => {
    has("claude-code", "this");
    has("codex", "this");
    share();
    const app = await open();
    expect(card()!.textContent).toContain("Open Claude Code and Codex and ChatGPT");
    await app.user.click(within(card()!).getByRole("button", { name: "Dismiss" }));
    expect(card()).toBeNull();
    await reopen();
    expect(card()).toBeNull();
    apps.setup["claude-code"].server = "none";
    apps.setup.codex.server = "none";
    const again = await reopen();
    expect(title()).toBe("Use your notes in your AI apps");
    await again.user.click(within(card()!).getByRole("button", { name: "Dismiss" }));
    await reopen();
    expect(card()).toBeNull();
  });
});

it("reads the apps on launch and on coming back, at most once a minute", async () => {
  has("cursor");
  const read = vi.spyOn(apps, "setupStatus");
  await open();
  expect(read).toHaveBeenCalledTimes(1);
  await back();
  expect(read).toHaveBeenCalledTimes(1);
  later();
  await back();
  expect(read).toHaveBeenCalledTimes(2);
});
