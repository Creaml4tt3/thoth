// @vitest-environment jsdom
/** "Connect your AI apps" (spec 2026-12-26): shown once, after the very first Private Space is chosen, and never in the way. */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PageSummary } from "@thoth/domain";
import { App, DEFAULT_OPTIONS } from "../src/app/App.tsx";
import { tryPage } from "../src/features/onboarding/try-question.ts";
import { setLangPreference } from "../src/strings/index.ts";
import { cleanup, openApp, pastGuard, screen, TEST_OPTIONS, waitFor, within } from "./support/render.tsx";
import { createNodePlatform, tempDirs } from "./support/node-platform.ts";
import { FakeConnectedApps } from "./support/connected-apps.ts";

const dirs = tempDirs();
let root: string;
let apps: FakeConnectedApps;
beforeEach(async () => {
  localStorage.clear();
  root = await dirs.dir();
  apps = new FakeConnectedApps();
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  setLangPreference("system");
  localStorage.clear();
  await dirs.cleanup();
});

const note = (path: string, text = "# A page\n") => mkdir(join(root, path, ".."), { recursive: true }).then(() => writeFile(join(root, path), text));
const open = (recent: string[] = []) => openApp(root, {}, createNodePlatform({ vault: root, connectedApps: apps, recent }), { connect: true });
const title = () => screen.findByRole("heading", { level: 1, name: "Connect your AI apps" });
const shown = () => screen.queryByRole("heading", { level: 1, name: "Connect your AI apps" });
const press = (name: string) => screen.findByRole("button", { name });

describe("when it shows", () => {
  it("at once for a folder with notes, and Not now goes on to them", async () => {
    await note("Plan.md");
    const app = await open();
    const heading = await title();
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(screen.queryByRole("tree")).toBeNull();
    await app.user.click(await press("Not now"));
    expect(await screen.findByRole("tree")).toBeTruthy();
    expect(shown()).toBeNull();
    expect(apps.calls.filter((c) => c[0] === "configure" || c[0] === "install")).toEqual([]);
  });

  it("after the welcome step for an empty folder, and the tour waits for it", async () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(10, 10, 120, 24));
    const app = await open();
    await app.user.click(await press("Start writing"));
    await title();
    expect(document.querySelector(".tour")).toBeNull();
    expect(await screen.findByText('In Thoth, find my page "Welcome to Thoth" and sum it up.')).toBeTruthy();
    await app.user.click(await press("Not now"));
    await waitFor(() => expect(document.querySelector(".tour")).not.toBeNull(), { timeout: 5000 });
  });

  it("not when Thoth knew a Private Space before", async () => {
    await note("Plan.md");
    await open(["/Users/someone/Old"]);
    expect(await screen.findByRole("tree")).toBeTruthy();
    expect(shown()).toBeNull();
  });

  it("not in a window that opens by itself on a Private Space, nor in another window", async () => {
    await note("Plan.md");
    render(<App platform={createNodePlatform({ vault: root, connectedApps: apps })} options={{ ...DEFAULT_OPTIONS, ...TEST_OPTIONS }} launch={{ id: "main", root, tabs: null }} />);
    expect(await screen.findByRole("tree")).toBeTruthy();
    expect(shown()).toBeNull();
    cleanup();
    const user = (await import("@testing-library/user-event")).userEvent.setup();
    render(<App platform={createNodePlatform({ vault: root, connectedApps: apps })} options={{ ...DEFAULT_OPTIONS, ...TEST_OPTIONS }} launch={{ id: "w2", root: null, tabs: null }} />);
    await user.click(await screen.findByRole("button", { name: "Start a new Private Space" }));
    expect(await screen.findByRole("tree")).toBeTruthy();
    expect(shown()).toBeNull();
  });

  it("not where apps cannot connect: it goes on by itself", async () => {
    await note("Plan.md");
    apps.state = { ...apps.state, available: false, setup: null };
    await open();
    expect(await screen.findByRole("tree")).toBeTruthy();
    expect(shown()).toBeNull();
  });
});

describe("on it", () => {
  beforeEach(() => note("Trips/Koh Kret.md", "# Koh Kret by bike\n"));

  it("Not now becomes Finish later once an app is added, and Done once one is connected", async () => {
    const app = await open();
    await press("Not now");
    await app.user.click(await press("Set up Claude Code"));
    await press("Finish later");
    apps.setup["claude-code"].lastUsed = new Date().toISOString();
    await apps.decide("claude-code", true);
    await app.user.click(await press("Done"));
    expect(await screen.findByRole("tree")).toBeTruthy();
  });

  it("finds an app opened meanwhile when the person comes back to the window", async () => {
    for (const app of Object.values(apps.setup)) app.server = "unavailable";
    await open();
    expect(await screen.findByText(/^No AI apps found on this /)).toBeTruthy();
    apps.setup.codex.server = "none";
    window.dispatchEvent(new Event("focus"));
    expect(await press("Set up Codex and ChatGPT")).toBeTruthy();
  });

  it("never blocks when the apps cannot be read", async () => {
    vi.spyOn(apps, "setupStatus").mockRejectedValue(new Error("no"));
    const app = await open();
    expect(await screen.findByText("Could not look for your AI apps.")).toBeTruthy();
    await app.user.click(await press("Not now"));
    expect(await screen.findByRole("tree")).toBeTruthy();
  });

  it("copies the question, which names a real page", async () => {
    const app = await open();
    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    await screen.findByText('In Thoth, find my page "Koh Kret" and sum it up.');
    await app.user.click(await press("Copy"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('In Thoth, find my page "Koh Kret" and sum it up.'));
  });

  it("“Ask me first” is the choice about memories, and is asked even before an app is set up", async () => {
    const app = await open();
    const ask = (await screen.findByRole("checkbox", { name: "Ask me first" })) as HTMLInputElement;
    expect(ask.checked).toBe(false);
    await app.user.click(ask);
    await waitFor(() => expect(ask.checked).toBe(true));
    expect(apps.calls).toContainEqual(["configure", { memories: false }]);
    expect(screen.getByText("Thoth asks before saving each memory.")).toBeTruthy();
  });

  it("an app nobody knows by name asks here too", async () => {
    await open();
    await title();
    apps.connect("Some App");
    const asking = await screen.findByRole("listitem", { name: "Some App" });
    expect(within(asking).getByText("Let “Some App” read your notes?")).toBeTruthy();
    expect(within(asking).getByRole("button", { name: "Don't allow" })).toBeTruthy();
  });

  it("an answer that could not be saved is said as a problem, and the app can still be answered", async () => {
    const app = await open();
    await title();
    apps.connect("Some App");
    const asking = await screen.findByRole("listitem", { name: "Some App" });
    vi.spyOn(apps, "decide").mockRejectedValueOnce(new Error("disk full"));
    await pastGuard();
    await app.user.click(within(asking).getByRole("button", { name: "Don't allow" }));
    expect((await screen.findByRole("alert")).textContent).toContain("disk full");
    await app.user.click(within(screen.getByRole("listitem", { name: "Some App" })).getByRole("button", { name: "Don't allow" }));
    await waitFor(() => expect(screen.queryByRole("listitem", { name: "Some App" })).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("is in Thai too, and its picture says nothing to a screen reader", async () => {
    setLangPreference("th");
    await open();
    expect(await screen.findByRole("heading", { level: 1, name: "เชื่อมต่อแอป AI ของคุณ" })).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
  });
});

describe("the page to ask about", () => {
  const page = (path: string, mtimeMs: number): PageSummary => ({ id: path, path, title: path, contentHash: "", size: 1, mtimeMs, aliases: [], tags: [] }) as unknown as PageSummary;
  it("the Welcome page just written, else the one changed last, never one agents or templates own", () => {
    const pages = [page("Old.md", 1), page("New.md", 3), page("Memory/About me.md", 9), page("Skills/x/SKILL.md", 8), page("Templates/Daily.md", 7), page("Welcome.md", 2)];
    expect(tryPage(pages, "Welcome.md")?.path).toBe("Welcome.md");
    expect(tryPage(pages, null)?.path).toBe("New.md");
    // Deleted meanwhile: another page.
    expect(tryPage(pages, "Gone.md")?.path).toBe("New.md");
    expect(tryPage(pages.slice(2, 5), null)).toBeNull();
    expect(tryPage([], null)).toBeNull();
  });
});
