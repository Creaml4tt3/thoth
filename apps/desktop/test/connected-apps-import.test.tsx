// @vitest-environment jsdom
/**
 * Bringing the memories Claude Code and Codex keep into Thoth (spec 2026-11-25 §2): the card counts them by name (the
 * host's count), Import writes Thoth's own skill into the Space and copies the line to paste, and Set up adds Thoth's
 * skills and links the Space's skills.
 */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, openApp, openSettingsAt, screen, waitFor, within, type Harness } from "./support/render.tsx";
import { createNodePlatform, tempDirs } from "./support/node-platform.ts";
import { FakeConnectedApps } from "./support/connected-apps.ts";
import { THOTH_SKILLS } from "../src/features/connected-apps/thoth-skills.ts";
import { SKILLS_OFFERED_PREFIX } from "../src/features/connected-apps/skills-offered.ts";

const dirs = tempDirs();
let root: string;
let apps: FakeConnectedApps;
let writeText: ReturnType<typeof vi.fn>;
const SKILL = "Skills/thoth-import-memories/SKILL.md";

beforeEach(async () => {
  localStorage.clear();
  root = await dirs.dir();
  apps = new FakeConnectedApps();
  await writeFile(join(root, "Plan.md"), "# Plan\n");
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await dirs.cleanup();
});

/** The root as the window shows it. */
const shownRoot = async () => resolve(root);

async function open(recent: string[] = []): Promise<{ app: Harness; shown: string; card: (name: string) => ReturnType<typeof within> }> {
  const platform = createNodePlatform({ vault: root, connectedApps: apps, recent });
  const app = await openApp(root, {}, platform);
  await screen.findByRole("tree");
  // After the app opens: user-event puts its own clipboard in place when it is set up.
  writeText = vi.fn(async (_text: string) => undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  const shown = app.platform.connections[0]!.root;
  await openSettingsAt(app, /^Connected apps$/);
  const section = within(await screen.findByTestId("connected-apps-settings"));
  return { app, shown, card: (name: string) => within(section.getByRole("listitem", { name })) };
}

const memories = (card: ReturnType<typeof within>, app: string) => within(card.getByTestId(`mcp-memories-${app}`));
/** The window's root as `connection.root` names it is the one the offered list is kept by. */
const offeredBefore = (shown: string) => localStorage.setItem(`${SKILLS_OFFERED_PREFIX}${shown}`, JSON.stringify(THOTH_SKILLS.map((s) => s.name)));

describe("Your old memories", () => {
  it("says how many Claude Code keeps; Import writes Thoth's skill and copies the line to paste", async () => {
    apps.setup["claude-code"].memories = 14;
    apps.state.spaces = [await shownRoot()];
    // Offered before and deleted since: opening the window does not write it, so only Import can.
    offeredBefore(await shownRoot());
    const { app, card } = await open();
    const claude = card("Claude Code");
    const row = memories(claude, "claude-code");
    expect(await row.findByText("14 found")).toBeTruthy();
    await expect(readFile(join(root, SKILL), "utf8")).rejects.toThrow();
    await app.user.click(row.getByRole("button", { name: "Import" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Import my memories into Thoth"));
    expect(await claude.findByText(/^Copied\. Paste it into Claude Code\. It asks before it reads anything, and never deletes your old memories\.$/)).toBeTruthy();
    expect(await readFile(join(root, SKILL), "utf8")).toBe(THOTH_SKILLS[0]!.text);
  });

  it("with no count, or one it could not take, offers a quieter Import memories", async () => {
    apps.setup["claude-code"].memories = "unknown";
    apps.setup.codex.memories = null;
    apps.state.spaces = [await shownRoot()];
    const { card } = await open();
    expect(await memories(card("Claude Code"), "claude-code").findByRole("button", { name: "Import memories" })).toBeTruthy();
    expect(memories(card("Claude Code"), "claude-code").queryByText(/found/)).toBeNull();
    expect(memories(card("Codex and the ChatGPT app"), "codex").queryByText(/found/)).toBeNull();
    // Claude Desktop and Cursor keep no memory files: no row.
    expect(card("Cursor").queryByTestId("mcp-memories-cursor")).toBeNull();
  });

  it("names the Private Space when more than one is shared", async () => {
    apps.setup.codex.memories = 3;
    const shown = await shownRoot();
    apps.state.spaces = ["/Users/someone/Other", shown];
    apps.labels[shown] = "Notes (2)";
    const { app, card } = await open();
    await app.user.click(await memories(card("Codex and the ChatGPT app"), "codex").findByRole("button", { name: "Import" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Import my memories into Thoth, into the Private Space Notes (2)"));
  });

  it("never shares the Private Space itself: it says the import needs it shared and offers that as its own step", async () => {
    apps.setup["claude-code"].memories = 5;
    apps.state.spaces = ["/Users/someone/Other"];
    const { app, shown, card } = await open();
    const row = memories(card("Claude Code"), "claude-code");
    expect(await row.findByText("To import, share this Private Space with connected apps first.")).toBeTruthy();
    expect(row.queryByRole("button", { name: /^Import/ })).toBeNull();
    expect(apps.calls.filter((c) => c[0] === "configure")).toEqual([]);
    expect(writeText).not.toHaveBeenCalled();
    await app.user.click(row.getByRole("button", { name: "Share this Private Space" }));
    await waitFor(() => expect(apps.calls).toContainEqual(["configure", { share: shown }]));
    expect(apps.state.spaces).toEqual(["/Users/someone/Other", shown]);
    // Sharing is all that button does; Import is the next step, pressed by the person.
    expect(writeText).not.toHaveBeenCalled();
    const importButton = (await row.findByRole("button", { name: "Import" })) as HTMLButtonElement;
    // Sharing from here also writes Thoth's skills; the card's buttons wait for that.
    await waitFor(() => expect(importButton.disabled).toBe(false));
    await app.user.click(importButton);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/^Import my memories into Thoth/)));
  });

  it("checks the sharing again before it imports: unshared in another window, nothing is written or copied", async () => {
    apps.setup["claude-code"].memories = 3;
    apps.state.spaces = [await shownRoot()];
    offeredBefore(await shownRoot());
    const { app, card } = await open();
    const row = memories(card("Claude Code"), "claude-code");
    const importButton = await row.findByRole("button", { name: "Import" });
    // Another window stops sharing; this one still shows it shared.
    apps.state.spaces = [];
    await app.user.click(importButton);
    // Said as the answer, and the card now offers sharing as its own step.
    expect(await card("Claude Code").findByRole("alert")).toBeTruthy();
    expect(card("Claude Code").getByRole("alert").textContent).toBe("To import, share this Private Space with connected apps first.");
    expect(await row.findByRole("button", { name: "Share this Private Space" })).toBeTruthy();
    expect(writeText).not.toHaveBeenCalled();
    await expect(readFile(join(root, SKILL), "utf8")).rejects.toThrow();
  });

  it("says it may take more than a day above 100", async () => {
    apps.setup["claude-code"].memories = 250;
    apps.state.spaces = [await shownRoot()];
    const { app, card } = await open();
    const claude = card("Claude Code");
    await app.user.click(await memories(claude, "claude-code").findByRole("button", { name: "Import" }));
    expect(await claude.findByText(/This may take more than one day: agents save at most 100 memories a day\./)).toBeTruthy();
  });

  it("offers the slash command only when the skill is linked where Claude Code looks", async () => {
    apps.setup["claude-code"].memories = 2;
    const shown = await shownRoot();
    apps.state.spaces = [shown];
    apps.state.skillLinks = [shown];
    apps.linkReport = { linked: ["thoth-import-memories"], skipped: [], folders: ["/Users/someone/.agents/skills", "/Users/someone/.claude/skills"] };
    const { app, card } = await open();
    const claude = card("Claude Code");
    await app.user.click(await memories(claude, "claude-code").findByRole("button", { name: "Import" }));
    expect(await claude.findByText(/Or type \/thoth-import-memories\.$/)).toBeTruthy();
  });

  it("counts what was imported from Thoth's own memory folder", async () => {
    await mkdir(join(root, "Memory"), { recursive: true });
    for (const n of [1, 2, 3]) await writeFile(join(root, `Memory/m${n}.md`), `---\nkind: preference\ntags: [imported, from-claude-code]\n---\nFact ${n}\n`);
    await writeFile(join(root, "Memory/c.md"), "---\nkind: note\ntags: [from-codex]\n---\nOne\n");
    const { card } = await open();
    expect(await card("Claude Code").findByText("✓ 3 memories from Claude Code")).toBeTruthy();
    expect(await card("Codex and the ChatGPT app").findByText("✓ 1 memory from Codex and the ChatGPT app")).toBeTruthy();
  });
});

describe("Set up adds Thoth's skills", () => {
  it("writes them into the Space, links the Space's skills and says what it did", async () => {
    await mkdir(join(root, "Skills/weekly-update"), { recursive: true });
    await writeFile(join(root, "Skills/weekly-update/SKILL.md"), "---\nname: weekly-update\ndescription: x\n---\n");
    const { app, shown, card } = await open();
    apps.linkReport = { linked: ["thoth-import-memories", "weekly-update"], skipped: ["taken"], folders: [] };
    const claude = card("Claude Code");
    expect(await claude.findByText("Also adds Thoth's skills and links your 1 skill into Claude Code and Codex.")).toBeTruthy();
    await app.user.click(claude.getByRole("button", { name: /^Set up/ }));
    expect(await claude.findByText(/^Added Thoth to Claude Code\. .*Added 1 skill: thoth-import-memories\. Linked 2 skills\. Not linked, because something with the same name is already there: taken\.$/)).toBeTruthy();
    expect(apps.calls).toContainEqual(["skillLinks", shown, true]);
    expect(await readFile(join(root, SKILL), "utf8")).toBe(THOTH_SKILLS[0]!.text);
    // Claude Desktop and Cursor: no skills.
    await app.user.click(card("Cursor").getByRole("button", { name: /^Set up/ }));
    expect(await card("Cursor").findByText("Added Thoth to Cursor.")).toBeTruthy();
  });

  it("never changes a skill page the user edited", async () => {
    await mkdir(join(root, "Skills/thoth-import-memories"), { recursive: true });
    await writeFile(join(root, SKILL), "My own version\n");
    const { app, card } = await open();
    const claude = card("Claude Code");
    await app.user.click(await claude.findByRole("button", { name: /^Set up/ }));
    expect(await claude.findByText(/You changed thoth-import-memories, so Thoth left it as it is\./)).toBeTruthy();
    expect(await readFile(join(root, SKILL), "utf8")).toBe("My own version\n");
  });
});

describe("Thoth's skills when a Private Space is shared", () => {
  const skillThere = () => readFile(join(root, SKILL), "utf8").then(() => true, () => false);

  it("switching this Space's share on writes the import skill, with no other button", async () => {
    const { app } = await open();
    expect(await skillThere()).toBe(false);
    const section = within(await screen.findByTestId("connected-apps-settings"));
    await app.user.click(section.getByRole("checkbox", { name: new RegExp(root.split("/").pop()!) }));
    await waitFor(async () => expect(await readFile(join(root, SKILL), "utf8")).toBe(THOTH_SKILLS[0]!.text));
  });

  it("sharing another Space from this window writes nothing here, and a Space not shared gets nothing", async () => {
    const { app } = await open(["/Users/someone/Other"]);
    const section = within(await screen.findByTestId("connected-apps-settings"));
    await app.user.click(section.getByRole("checkbox", { name: /Other/ }));
    await waitFor(() => expect(apps.calls).toContainEqual(["configure", { share: "/Users/someone/Other" }]));
    await new Promise((r) => setTimeout(r, 300));
    expect(await skillThere()).toBe(false);
  });

  it("a window opened on a Space already shared writes it once; deleted on purpose, it does not come back", async () => {
    apps.state.spaces = [await shownRoot()];
    await open();
    await waitFor(async () => expect(await skillThere()).toBe(true));
    // The name is remembered just after the write: closing the window before that would offer it again.
    await waitFor(async () => expect(localStorage.getItem(`${SKILLS_OFFERED_PREFIX}${await shownRoot()}`)).toContain("thoth-import-memories"));
    cleanup();
    await rm(join(root, "Skills"), { recursive: true, force: true });
    apps.setup["claude-code"].memories = 1;
    const { app, card } = await open();
    await new Promise((r) => setTimeout(r, 300));
    expect(await skillThere()).toBe(false);
    // Import still writes it: the person asked.
    await app.user.click(await memories(card("Claude Code"), "claude-code").findByRole("button", { name: "Import" }));
    await waitFor(async () => expect(await skillThere()).toBe(true));
  });

  it("never changes a skill the person edited", async () => {
    await mkdir(join(root, "Skills/thoth-import-memories"), { recursive: true });
    await writeFile(join(root, SKILL), "Mine\n");
    apps.state.spaces = [await shownRoot()];
    await open();
    await new Promise((r) => setTimeout(r, 300));
    expect(await readFile(join(root, SKILL), "utf8")).toBe("Mine\n");
  });
});

describe("Settings → Import notes", () => {
  async function openImport(lang?: "th") {
    if (lang) localStorage.setItem("thoth.desktop.lang", lang);
    const platform = createNodePlatform({ vault: root, connectedApps: apps });
    const app = await openApp(root, {}, platform);
    await screen.findByRole("tree");
    await openSettingsAt(app, lang ? "นำเข้าโน้ต" : "Import notes", lang ? "การตั้งค่า" : "Settings");
    return app;
  }

  it("leads to importing memories: the Set up an app heading of Connected apps gets focus, the cards follow", async () => {
    const app = await openImport();
    await app.user.click(await screen.findByRole("button", { name: "Import memories from Claude Code or Codex" }));
    const heading = await screen.findByRole("heading", { level: 3, name: "Set up an app" });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    await app.user.tab();
    expect(document.activeElement?.closest("li")?.getAttribute("aria-labelledby")).toBe("mcp-card-claude-code");
  });

  it("goes to the Connected apps heading when they cannot run on this computer", async () => {
    apps.state.available = false;
    const app = await openImport();
    await app.user.click(await screen.findByRole("button", { name: "Import memories from Claude Code or Codex" }));
    const heading = await screen.findByRole("heading", { level: 2, name: "Connected apps" });
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it("speaks Thai", async () => {
    await openImport("th");
    expect(await screen.findByRole("button", { name: "นำเข้าความจำจาก Claude Code หรือ Codex" })).toBeTruthy();
    localStorage.removeItem("thoth.desktop.lang");
  });
});
