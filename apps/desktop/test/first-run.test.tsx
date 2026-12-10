// @vitest-environment jsdom
// First run (ADR-0032): a new, empty Private Space starts on the Welcome pages, in the UI language.
import { readFile } from "node:fs/promises";
import { fireEvent } from "@testing-library/react";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLangPreference } from "../src/strings/index.ts";
import { WELCOME, WELCOME_RECORD } from "../src/features/onboarding/welcome.ts";
import { cleanup, editorBox, openApp, pastGuard, screen, waitFor, within, type Harness, openSettingsAt } from "./support/render.tsx";
import { TOUR_KEY } from "../src/features/tour/store.ts";
import { TOUR_STEPS, anchorOf, availableSteps } from "../src/features/tour/steps.ts";
import { createNodePlatform, tempDirs } from "./support/node-platform.ts";
import { FAKE_CLAUDE_DIR } from "../../../tests/helpers/agent.ts";
import { seed } from "./support/fixtures.ts";
import { FakeServers, type FakeServerConfig } from "../../../tests/helpers/fake-servers.ts";
import { STARTER_SERVER } from "@thoth/app-ui/workspace/starter.ts";
import type { AppOptions } from "../src/app/context.ts";
import { axeViolations } from "../../../tests/helpers/axe.ts";
import { displayPath } from "../src/features/settings/path.ts";

const dirs = tempDirs();
let root: string;

beforeEach(async () => {
  localStorage.clear();
  root = await dirs.dir();
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  setLangPreference("system");
  localStorage.clear();
  await dirs.cleanup();
});

/** jsdom has no layout: every element gets a size inside the window, so the tour finds its controls on screen. */
function laidOut() {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(10, 10, 120, 24));
}

async function skipTourIfShown(app: Harness) {
  const tour = document.querySelector<HTMLElement>(".tour");
  if (tour) await app.user.click(within(tour).getByRole("button", { name: "Skip tour" }));
}

const tourDialog = () => document.querySelector<HTMLElement>(".tour");
const tourTitle = () => tourDialog()?.querySelector("h2")?.textContent ?? null;

const tree = () => screen.findByRole("tree", { name: /Pages in this Private Space|หน้าใน Private Space นี้/ });
const rowNames = async () => within(await tree()).getAllByRole("treeitem").map((r) => r.getAttribute("aria-label") ?? r.textContent);

describe("the Welcome pages", () => {
  it("a new, empty Private Space: Start writing writes them, shows them in the tree, and opens the Welcome page", async () => {
    const app = await openApp(root);
    // The intro still offers the import.
    expect(await screen.findByRole("button", { name: "Import from Notion or Obsidian" })).toBeTruthy();
    await app.user.click(screen.getByRole("button", { name: /start writing/i }));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Welcome to Thoth" })).toBeTruthy());
    expect(await editorBox()).toBeTruthy();
    await waitFor(async () => expect(await rowNames()).toEqual(expect.arrayContaining(["Getting started", "Linking pages", "Welcome to Thoth"])));
    expect(await app.read("Welcome to Thoth.md")).toBe(WELCOME.en.files[0]!.text);
    expect(JSON.parse(await app.read(WELCOME_RECORD))).toMatchObject({ version: 1, lang: "en" });
  });

  it("in Thai when the app shows Thai", async () => {
    setLangPreference("th");
    const app = await openApp(root);
    await app.user.click(await screen.findByRole("button", { name: "เริ่มเขียน" }));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "ยินดีต้อนรับสู่ Thoth" })).toBeTruthy());
    await waitFor(async () => expect(await rowNames()).toEqual(expect.arrayContaining(["เริ่มต้นใช้งาน", "การลิงก์หน้า", "ยินดีต้อนรับสู่ Thoth"])));
    expect(await readFile(join(root, "ยินดีต้อนรับสู่ Thoth.md"), "utf8")).toBe(WELCOME.th.files[0]!.text);
  });

  it("a page link on the Welcome page is a link the tree knows", async () => {
    const app = await openApp(root);
    await app.user.click(await screen.findByRole("button", { name: /start writing/i }));
    const box = await editorBox();
    await waitFor(() => expect(box.querySelector('[data-target="Linking pages.md"]')).not.toBeNull());
    await skipTourIfShown(app);
  });

  it("not again: a Private Space that had them and is empty now starts empty", async () => {
    await seed(root, { [WELCOME_RECORD]: '{ "version": 1 }\n' });
    const app = await openApp(root);
    await app.user.click(await screen.findByRole("button", { name: /start writing/i }));
    expect(await screen.findByText("No pages yet.")).toBeTruthy();
  });
});

const STEPS = ["Your pages", "New pages and folders", "Search and commands", "Write in blocks", "Tabs", "Home, Timeline and Board"];

describe("the first-run tour", () => {
  beforeEach(() => laidOut());

  async function firstRun() {
    const app = await openApp(root);
    await app.user.click(await screen.findByRole("button", { name: /start writing/i }));
    await waitFor(() => expect(tourTitle()).toBe("Your pages"), { timeout: 5000 });
    return app;
  }

  it("starts once the Welcome page is open, points at each control in turn, and goes by keyboard to Done", async () => {
    const app = await firstRun();
    const dialog = screen.getByRole("dialog", { name: "Your pages" });
    expect(dialog.textContent).toContain("1 of 6");
    // Focus is in the popover, on Next; the tree it points at is described by the step's text and ringed.
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Next" }));
    const body = dialog.querySelector(".tour-body")!;
    const anchor = document.querySelector(".sidebar .tree-wrap")!;
    expect(anchor.getAttribute("aria-describedby")?.split(" ")).toContain(body.id);
    expect(anchor.hasAttribute("data-tour-anchor")).toBe(true);
    expect(within(dialog).queryByRole("button", { name: "Back" })).toBeNull();

    const seen = [tourTitle()];
    for (let i = 1; i < STEPS.length; i++) {
      await app.user.keyboard("{Enter}");
      await waitFor(() => expect(tourTitle()).not.toBe(seen.at(-1)));
      seen.push(tourTitle());
      expect(tourDialog()!.textContent).toContain(`${i + 1} of 6`);
      expect(document.activeElement?.textContent).toBe(i === STEPS.length - 1 ? "Done" : "Next");
    }
    expect(seen).toEqual(STEPS);
    // The step before is no longer described or ringed.
    expect(anchor.getAttribute("aria-describedby") ?? "").not.toContain(body.id);
    expect(anchor.hasAttribute("data-tour-anchor")).toBe(false);
    // Back goes back a step and says where it is.
    await pastGuard();
    await app.user.click(within(tourDialog()!).getByRole("button", { name: "Back" }));
    expect(tourTitle()).toBe("Tabs");
    expect(tourDialog()!.querySelector("[aria-live]")!.textContent).toContain("5 of 6. Tabs.");
    await app.user.keyboard("{Enter}");
    await app.user.keyboard("{Enter}");
    await waitFor(() => expect(tourDialog()).toBeNull());
    expect(localStorage.getItem(TOUR_KEY)).toBe("finished");
  });

  it("Escape skips it, and it is remembered: the next new Private Space opens without it", async () => {
    const app = await firstRun();
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(tourDialog()).toBeNull());
    expect(localStorage.getItem(TOUR_KEY)).toBe("skipped");
    cleanup();

    root = await dirs.dir();
    const again = await openApp(root);
    await again.user.click(await screen.findByRole("button", { name: /start writing/i }));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Welcome to Thoth" })).toBeTruthy());
    await new Promise((r) => setTimeout(r, 300));
    expect(tourDialog()).toBeNull();
  });

  it("Skip tour is a button too", async () => {
    const app = await firstRun();
    await pastGuard();
    await app.user.click(within(tourDialog()!).getByRole("button", { name: "Skip tour" }));
    expect(tourDialog()).toBeNull();
    expect(localStorage.getItem(TOUR_KEY)).toBe("skipped");
  });

  it("comes back from Settings and from the palette; a control not on screen (the sidebar hidden) is left out", async () => {
    localStorage.setItem(TOUR_KEY, "finished");
    await seed(root, { "Notes.md": "# Notes\n\nText.\n" });
    const app = await openApp(root);
    await screen.findByRole("heading", { level: 1, name: "Notes" });
    await openSettingsAt(app, "Help and feedback");
    await app.user.click(await screen.findByRole("button", { name: "Show the tour again" }));
    await waitFor(() => expect(tourTitle()).toBe("Your pages"));
    // On Settings there is no page, so no editor step: 5 steps.
    expect(tourDialog()!.textContent).toContain("1 of 5");
    await app.user.keyboard("{Escape}");

    await app.user.click(within(document.querySelector<HTMLElement>(".tablist")!).getByRole("tab", { name: "Settings" }));
    await app.user.keyboard("{Control>}w{/Control}");
    await screen.findByRole("heading", { level: 1, name: "Notes" });
    await app.user.keyboard("{Control>}\\{/Control}"); // hide the sidebar
    await waitFor(() => expect(document.querySelector(".sidebar")!.hasAttribute("inert")).toBe(true));
    await app.user.keyboard("{Control>}k{/Control}");
    const search = await screen.findByRole("dialog", { name: "Search" });
    await app.user.keyboard("> tour");
    await app.user.click(within(search).getByRole("option", { name: /^Show the tour/ }));
    await waitFor(() => expect(tourTitle()).toBe("Write in blocks"));
    // The editor and the tabs: the Home switch went with the sidebar (the tab bar has no house since spec 5.2).
    expect(tourDialog()!.textContent).toContain("1 of 2");
  });

  it("has a step for the assistant only where the assistant is on screen", () => {
    // The footer's slot counts once it holds the Assistant's button; the mascot out on the page is not a stand-in.
    document.body.innerHTML = '<aside class="sidebar"><nav class="tree-wrap"></nav></aside><div class="mascot-layer"><button class="mascot"></button></div>';
    expect(availableSteps(TOUR_STEPS).map((s) => s.id)).toEqual(["tree"]);
    document.body.innerHTML = '<aside class="sidebar"><div class="side-actions"><span data-assistant-slot=""></span></div></aside>';
    expect(availableSteps(TOUR_STEPS)).toEqual([]);
    document.body.innerHTML = '<aside class="sidebar"><div class="side-actions"><span data-assistant-slot=""><button>Assistant</button></span></div></aside><div class="mascot-layer"><button class="mascot"></button></div>';
    expect(anchorOf(TOUR_STEPS.find((s) => s.id === "assistant")!)).toBe(document.querySelector("[data-assistant-slot]"));
    document.body.innerHTML = '<aside class="sidebar" inert><nav class="tree-wrap"></nav></aside>';
    expect(availableSteps(TOUR_STEPS)).toEqual([]);
    document.body.innerHTML = "";
  });

  it("each step finds its control in the frame: a step whose selector matches nothing fails here", async () => {
    localStorage.setItem(TOUR_KEY, "finished");
    await seed(root, { "Notes.md": "# Notes\n\nText.\n" });
    // Where agents can run, the footer's slot holds the Assistant's button (spec 5.11).
    await openApp(root, {}, createNodePlatform({ vault: root, agents: { dataDir: await dirs.dir("thoth-ui-tour-data-"), searchDirs: [FAKE_CLAUDE_DIR] } }));
    await screen.findByRole("heading", { level: 1, name: "Notes" });
    expect(document.querySelector("[data-assistant-slot] [data-assistant-button]")).not.toBeNull();
    const missing = TOUR_STEPS.filter((step) => !document.querySelector(step.anchors[0]!)).map((step) => step.id);
    expect(missing).toEqual([]);
    for (const step of TOUR_STEPS) {
      const found = anchorOf(step);
      expect(found, step.id).toBe(document.querySelector(step.anchors[0]!));
      if (step.placeAt) expect(found!.querySelector(step.placeAt), step.id).not.toBeNull();
    }
    expect(availableSteps().map((s) => s.id)).toEqual(["tree", "create", "search", "editor", "tabs", "home", "assistant"]);
  });

  it("its popover, the picker and the first screen take colours from the tokens, and no cursor: pointer", async () => {
    for (const file of ["../src/features/tour/tour.css", "../src/features/onboarding/onboarding.css", "../../../packages/app-ui/src/templates/templates.css"]) {
      const source = await readFile(new URL(file, import.meta.url), "utf8");
      expect(source.match(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|cursor:\s*pointer/gi) ?? [], file).toEqual([]);
    }
  });

  it("in Thai", async () => {
    setLangPreference("th");
    const app = await openApp(root);
    await app.user.click(await screen.findByRole("button", { name: "เริ่มเขียน" }));
    await waitFor(() => expect(tourTitle()).toBe("หน้าของคุณ"), { timeout: 5000 });
    expect(tourDialog()!.textContent).toContain("1 จาก 6");
    expect(within(tourDialog()!).getByRole("button", { name: "ข้ามทัวร์" })).toBeTruthy();
    await app.user.keyboard("{Escape}");
  });
});

async function launch(platform: ReturnType<typeof createNodePlatform>, options: Partial<AppOptions> = {}) {
  const { App } = await import("../src/app/App.tsx");
  const { render } = await import("@testing-library/react");
  const { userEvent } = await import("@testing-library/user-event");
  render(<App platform={platform} options={{ reopenLast: false, starterServer: null, ...options }} />);
  return { platform, user: userEvent.setup() };
}

/** A launch with no Private Space open and none listed: the first screen. */
async function firstScreen(platform = createNodePlatform({ vault: root })) {
  const app = await launch(platform);
  await screen.findByRole("button", { name: "Start a new Private Space" });
  return app;
}

/** A launch with recent Private Spaces and none open: Where to next?. */
async function whereNext(platform: ReturnType<typeof createNodePlatform>, options: Partial<AppOptions> = {}) {
  const app = await launch(platform, options);
  await screen.findByRole("heading", { level: 1, name: "Where to next?" });
  return app;
}

describe("the first screen and the Ready screen (0.15.0)", () => {

  it("is one page on the ground: the two ways in are one button each, named by their title and described by their note", async () => {
    const platform = createNodePlatform({ vault: root });
    await firstScreen(platform);
    // A first run: the welcome, not Where to next?.
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Your notes. Your files.");
    expect(document.querySelector(".onboarding .onboarding-panel")).not.toBeNull();
    const main = screen.getByRole("button", { name: "Start a new Private Space" });
    expect(main.closest(".first-choice-main")).not.toBeNull();
    // The name is the words on the button (WCAG 2.5.3); the note is outside it.
    expect(main.textContent).toBe("Start a new Private Space");
    expect(document.getElementById(main.getAttribute("aria-describedby")!)!.textContent).toBe("An empty folder, with a few pages that show you around.");
    const other = screen.getByRole("button", { name: "Open a folder you already use" });
    expect(document.getElementById(other.getAttribute("aria-describedby")!)!.textContent).toContain("Nothing is copied or moved.");
    // The stage is decoration only.
    expect(document.querySelector(".first-stage")!.getAttribute("aria-hidden")).toBe("true");
  });

  it("one pick at a time: a second press while the folder picker is open does nothing", async () => {
    const platform = createNodePlatform({ vault: root });
    let answer: (root: string | null) => void = () => undefined;
    const picks = vi.fn(() => new Promise<string | null>((resolve) => (answer = resolve)));
    platform.pickVaultFolder = picks;
    const { user } = await firstScreen(platform);
    await user.dblClick(screen.getByRole("button", { name: "Start a new Private Space" }));
    await user.click(screen.getByRole("button", { name: "Open a folder you already use" }));
    expect(picks).toHaveBeenCalledTimes(1);
    // Cancelled: the next press picks again.
    answer(null);
    await waitFor(() => expect(screen.getByRole("button", { name: "Start a new Private Space" })).toBeTruthy());
    await user.click(screen.getByRole("button", { name: "Open a folder you already use" }));
    expect(picks).toHaveBeenCalledTimes(2);
  });

  it("one open at a time: a double click on a row of Where to next? opens it once, and a failed open may be tried again", async () => {
    const platform = createNodePlatform({ vault: root });
    platform.recent = [root];
    const opens = vi.fn(async () => {
      throw new Error("The folder could not be found");
    });
    platform.openVault = opens;
    const { user } = await whereNext(platform);
    const row = await screen.findByRole("button", { name: new RegExp(`^${root.split("/").pop()!} `) });
    await user.dblClick(row);
    expect((await screen.findByRole("alert")).textContent).toContain("could not be found");
    expect(opens).toHaveBeenCalledTimes(1);
    await waitFor(() => expect((row as HTMLButtonElement).disabled).toBe(false));
    await user.click(row);
    await waitFor(() => expect(opens).toHaveBeenCalledTimes(2));
  });

  it("the folder note's Open ignores a pointer click as it appears, and until the pointer moves; a key works at once", async () => {
    const platform = createNodePlatform({ vault: root });
    platform.folderContents = { markdown: true, obsidian: false, thoth: false };
    const { user } = await firstScreen(platform);
    // A double click on the choice: the second click lands on Open as the note appears.
    await user.dblClick(screen.getByRole("button", { name: "Start a new Private Space" }));
    const note = await screen.findByRole("dialog", { name: "Open this folder where it is?" });
    await user.click(within(note).getByRole("button", { name: "Open" }));
    expect(screen.getByRole("dialog", { name: "Open this folder where it is?" })).toBeTruthy();
    expect(platform.connections).toHaveLength(0);
    // Enter on it (focus starts there) is taken at once.
    expect(document.activeElement).toBe(within(note).getByRole("button", { name: "Open" }));
    await user.keyboard("{Enter}");
    // The folder is empty, so it opens on Ready.
    await screen.findByRole("heading", { level: 1, name: "Ready" });
    expect(platform.connections.map((c) => c.root)).toEqual([root]);
  });

  it("the folder note's Open takes a pointer click once the pointer has moved and 500 ms have gone by", async () => {
    const platform = createNodePlatform({ vault: root });
    platform.folderContents = { markdown: true, obsidian: false, thoth: false };
    const { user } = await firstScreen(platform);
    await user.click(screen.getByRole("button", { name: "Start a new Private Space" }));
    const note = await screen.findByRole("dialog", { name: "Open this folder where it is?" });
    await pastGuard();
    await user.click(within(note).getByRole("button", { name: "Open" }));
    await screen.findByRole("heading", { level: 1, name: "Ready" });
    expect(platform.connections).toHaveLength(1);
  });

  it("Ready: Start writing writes the Welcome pages once, however often it is pressed, and says it is working", async () => {
    const app = await openApp(root);
    const start = await screen.findByRole("button", { name: /start writing/i });
    expect(document.querySelector(".onboarding-ready .onboarding-panel")).not.toBeNull();
    await app.user.dblClick(start);
    expect(start.getAttribute("aria-busy")).toBe("true");
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Welcome to Thoth" })).toBeTruthy());
    await waitFor(async () => expect((await rowNames()).filter((name) => name === "Welcome to Thoth")).toHaveLength(1));
    expect(JSON.parse(await app.read(WELCOME_RECORD))).toMatchObject({ version: 1 });
    await skipTourIfShown(app);
  });
});

const TEAM: FakeServerConfig = { url: "http://127.0.0.1:8080", name: "Team server", tokens: ["thoth_pat_good"], account: { id: "usr_me", displayName: "Ada" } };
const STUDIO: FakeServerConfig = { url: "http://127.0.0.1:8081", name: "Studio", providers: [{ id: "google", name: "Google" }], tokens: ["thoth_pat_studio"] };
const places = () => screen.getByRole("heading", { level: 1, name: "Where to next?" }).closest("main")!;
const here = () => screen.getByRole("region", { name: /^On this (Mac|computer)$/ });

describe("Where to next? (0.15.0)", () => {
  it("leaving a Private Space shows it, the space just left first and focused, then this computer's others", async () => {
    await seed(root, { "Notes.md": "# Notes\n" });
    localStorage.setItem(TOUR_KEY, "finished");
    const app = await openApp(root, {}, createNodePlatform({ vault: root, recent: ["/elsewhere/Other", root] }));
    await screen.findByRole("heading", { level: 1, name: "Notes" });
    await app.user.keyboard("{Alt>}{Shift>}H{/Shift}{/Alt}");
    await screen.findByRole("heading", { level: 1, name: "Where to next?" });
    const rows = within(here()).getAllByRole("button");
    const name = root.split("/").pop()!;
    // The folder's name over its path, the full path as a tooltip; the visible words are the name (WCAG 2.5.3).
    expect(rows.map((r) => r.querySelector("b")!.textContent)).toEqual([name, "Other"]);
    expect(rows[0]!.getAttribute("title")).toBe(root);
    expect(screen.getByRole("button", { name: `${name} ${displayPath(root, 64)} Just left` })).toBe(rows[0]);
    expect(screen.getByRole("button", { name: `Other ${displayPath("/elsewhere/Other", 64)}` })).toBe(rows[1]);
    await waitFor(() => expect(document.activeElement).toBe(rows[0]));
    // The walking ibis is decoration; New Private Space, Open a folder and Connect to a server come last.
    expect(places().querySelector(".first-stage")!.getAttribute("aria-hidden")).toBe("true");
    expect(places().querySelector(".next-actions")!.textContent).toBe("New Private SpaceOpen a folderConnect to a server");
    expect(await axeViolations(places())).toEqual([]);
  });

  it("lists each server the host knows with its state and its workspaces, from the host, not made up", async () => {
    const servers = new FakeServers();
    const team = servers.connect(TEAM);
    servers.addWorkspace(team, { name: "Design", members: [{ userId: "usr_me", displayName: "Ada", role: "owner" }, { userId: "usr_bo", displayName: "Bo", role: "editor" }] });
    servers.addWorkspace(team, { name: "Research" });
    servers.connect(STUDIO, { signedIn: false });
    await whereNext(createNodePlatform({ vault: root, servers, recent: [root] }));
    const teamGroup = await screen.findByRole("region", { name: "Team server, Connected" });
    expect(within(teamGroup).getAllByRole("button").map((r) => r.textContent)).toEqual(["Design Workspace · 2 people", "Research Workspace · 1 person"]);
    expect(teamGroup.querySelector(".next-dot[data-live]")).not.toBeNull();
    // Signed out: its state, no workspaces, and a way to sign in.
    const studio = screen.getByRole("region", { name: "Studio, Signed out" });
    expect(within(studio).getAllByRole("button").map((b) => b.textContent)).toEqual(["Sign in to Studio"]);
    expect(studio.querySelector(".next-dot[data-live]")).toBeNull();
    expect(await axeViolations(places())).toEqual([]);
  });

  it("choosing a workspace opens the Private Space listed first and shows the workspace in its sidebar, focus on its row", async () => {
    await seed(root, { "Notes.md": "# Notes\n" });
    localStorage.setItem(TOUR_KEY, "finished");
    const servers = new FakeServers();
    const ws = servers.addWorkspace(servers.connect(TEAM), { name: "Design" });
    servers.writeAsOther(ws, { title: "Plan", markdown: "# Plan\n" });
    const opens = vi.fn();
    const platform = createNodePlatform({ vault: root, servers, recent: [root] });
    const openVault = platform.openVault.bind(platform);
    platform.openVault = async (picked) => (opens(picked), openVault(picked));
    const { user } = await whereNext(platform);
    await user.dblClick(await screen.findByRole("button", { name: "Design Workspace · 1 person" }));
    const row = await within(await screen.findByRole("tree", { name: "Workspaces on Team server" })).findByRole("treeitem", { name: /^Design/ });
    await waitFor(() => expect(document.activeElement).toBe(row));
    await waitFor(() => expect(row.getAttribute("aria-expanded")).toBe("true"));
    expect(await screen.findByRole("treeitem", { name: "Plan" })).toBeTruthy();
    // One open for the double click.
    expect(opens.mock.calls).toEqual([[root]]);
  });

  it("Connect to a server takes Settings › Servers' steps: the address is added, then the server's own sign-in", async () => {
    const servers = new FakeServers();
    servers.define(STUDIO);
    const { user } = await whereNext(createNodePlatform({ vault: root, servers, recent: [root] }));
    await user.click(screen.getByRole("button", { name: "Connect to a server" }));
    const dialog = await screen.findByRole("dialog", { name: "Connect to a server" });
    expect(document.activeElement).toBe(within(dialog).getByRole("textbox", { name: "Server address" }));
    // A double click opens it once: the second press lands on the backdrop (a press with detail 2), which keeps it.
    fireEvent.mouseDown(dialog.parentElement!, { detail: 2 });
    expect(screen.getByRole("dialog", { name: "Connect to a server" })).toBe(dialog);
    await pastGuard();
    await user.click(within(dialog).getByRole("button", { name: "Connect" }));
    expect(within(dialog).getByRole("alert").textContent).toMatch(/Enter the server's address/);
    await user.type(within(dialog).getByRole("textbox", { name: "Server address" }), STUDIO.url);
    await user.keyboard("{Enter}");
    // Added, signed out: the server card's sign-in, the same as in Settings.
    await within(dialog).findByRole("button", { name: "Sign in with Google" });
    expect(await screen.findByRole("region", { name: "Studio, Signed out" })).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Sign in with Google" }));
    // Signed in, it closes, and the server's state says so.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByRole("region", { name: "Studio, Connected" })).toBeTruthy();
  });

  it("offers the free demo server until it is added", async () => {
    const servers = new FakeServers();
    servers.define({ url: STARTER_SERVER.url, name: STARTER_SERVER.name, providers: [{ id: "google", name: "Google" }] });
    const { user } = await whereNext(createNodePlatform({ vault: root, servers, recent: [root] }), { starterServer: STARTER_SERVER });
    await user.click(screen.getByRole("button", { name: "Connect to a server" }));
    const dialog = await screen.findByRole("dialog", { name: "Connect to a server" });
    await pastGuard();
    await user.click(within(dialog).getByRole("button", { name: "Or try the free demo server" }));
    // Its caution, as in Settings › Servers.
    expect(await within(dialog).findByText(/free demo for trying Thoth/)).toBeTruthy();
    expect(await screen.findByRole("region", { name: /^Thoth demo server, / })).toBeTruthy();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Connect to a server" }));
    expect(within(await screen.findByRole("dialog", { name: "Connect to a server" })).queryByRole("button", { name: "Or try the free demo server" })).toBeNull();
  });

  it("the keyboard: arrow keys and Tab go through the rows in order, Home and End to the ends, Enter opens", async () => {
    const other = await dirs.dir();
    const servers = new FakeServers();
    servers.addWorkspace(servers.connect(TEAM), { name: "Design" });
    const platform = createNodePlatform({ vault: root, servers, recent: [root, other] });
    const { user } = await whereNext(platform);
    await screen.findByRole("button", { name: /^Design / });
    const order = [root.split("/").pop(), other.split("/").pop(), "Design", "New Private Space", "Open a folder", "Connect to a server"];
    const label = (el: Element | null) => el!.querySelector("b")?.textContent ?? el!.textContent;
    within(here()).getAllByRole("button")[0]!.focus();
    const seen = [label(document.activeElement)];
    for (let i = 1; i < order.length; i++) {
      await user.keyboard("{ArrowDown}");
      seen.push(label(document.activeElement));
    }
    expect(seen).toEqual(order);
    await user.keyboard("{ArrowDown}");
    expect(label(document.activeElement)).toBe("Connect to a server");
    await user.keyboard("{Home}");
    expect(label(document.activeElement)).toBe(order[0]);
    await user.keyboard("{End}");
    expect(label(document.activeElement)).toBe("Connect to a server");
    await user.keyboard("{ArrowUp}");
    expect(label(document.activeElement)).toBe("Open a folder");
    // Tab goes the same way.
    within(here()).getAllByRole("button")[0]!.focus();
    const tabbed = [label(document.activeElement)];
    for (let i = 1; i < order.length; i++) {
      await user.tab();
      tabbed.push(label(document.activeElement));
    }
    expect(tabbed).toEqual(order);
    // Enter on a row opens it.
    within(here()).getAllByRole("button")[0]!.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(platform.connections.map((c) => c.root)).toEqual([root]));
  });

  it("in Thai: its own words and the switcher's", async () => {
    setLangPreference("th");
    await launch(createNodePlatform({ vault: root, recent: [root] }));
    expect(await screen.findByRole("heading", { level: 1, name: "ไปที่ไหนต่อ" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Private Space ใหม่" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "เปิดโฟลเดอร์" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "ในคอมพิวเตอร์เครื่องนี้" })).toBeTruthy();
  });
});

describe("the tour's mistake-proofing (0.15.0)", () => {
  beforeEach(() => laidOut());

  async function firstRun() {
    const app = await openApp(root);
    await app.user.click(await screen.findByRole("button", { name: /start writing/i }));
    await waitFor(() => expect(tourTitle()).toBe("Your pages"), { timeout: 5000 });
    return app;
  }
  const progress = () => tourDialog()!.querySelector(".tour-progress")!.textContent;
  const button = (name: string) => within(tourDialog()!).getByRole("button", { name });

  it("a pointer click as the tour appears is the tail of the click that started it: Next, Back and Skip tour ignore it", async () => {
    const app = await firstRun();
    await app.user.click(button("Next"));
    await app.user.click(button("Skip tour"));
    expect(progress()).toMatch(/^1 of /);
    expect(localStorage.getItem(TOUR_KEY)).toBeNull();
    await pastGuard();
    await app.user.click(button("Next"));
    expect(progress()).toMatch(/^2 of /);
    await app.user.keyboard("{Escape}");
  });

  it("Next and Back ignore the second click of a double click; keys always act", async () => {
    const app = await firstRun();
    // Keys at once, even as the tour appears.
    await app.user.keyboard("{Enter}");
    expect(progress()).toMatch(/^2 of /);
    await pastGuard();
    await app.user.dblClick(button("Next"));
    expect(progress()).toMatch(/^3 of /);
    await app.user.dblClick(button("Back"));
    expect(progress()).toMatch(/^2 of /);
    await app.user.keyboard("{Enter}");
    expect(progress()).toMatch(/^3 of /);
    // The moon fills as the tour goes on.
    expect(tourDialog()!.querySelector(".tour-progress svg[aria-hidden='true'] path")).not.toBeNull();
    await app.user.keyboard("{Escape}");
    expect(tourDialog()).toBeNull();
    expect(localStorage.getItem(TOUR_KEY)).toBe("skipped");
  });
});
