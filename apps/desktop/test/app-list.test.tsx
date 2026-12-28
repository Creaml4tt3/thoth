// @vitest-environment jsdom
/**
 * The one list of AI apps (spec 2026-12-26), as Settings → Connected apps shows it: one press sets an app up, every
 * file is named before anything is written, and what cannot be done says why.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, openApp, openSettingsAt, pastGuard, screen, waitFor, within, type Harness } from "./support/render.tsx";
import { createNodePlatform, tempDirs } from "./support/node-platform.ts";
import { FakeConnectedApps, INSTRUCTIONS, SIDECAR, SOCKET } from "./support/connected-apps.ts";
import { SKILLS_OFFERED_PREFIX } from "../src/features/connected-apps/skills-offered.ts";
import { THOTH_SKILLS } from "../src/features/connected-apps/thoth-skills.ts";
import type { SetupApp } from "@thoth/platform";

const dirs = tempDirs();
let root: string;
let apps: FakeConnectedApps;
let writeText: ReturnType<typeof vi.fn>;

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

async function open(): Promise<{ app: Harness; shown: string; row: (name: string) => HTMLElement }> {
  const app = await openApp(root, {}, createNodePlatform({ vault: root, connectedApps: apps }));
  await screen.findByRole("tree");
  writeText = vi.fn(async (_text: string) => undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  await openSettingsAt(app, /^Connected apps$/);
  const list = await screen.findByTestId("ai-apps");
  return { app, shown: app.platform.connections[0]!.root, row: (name) => within(list).getByRole("listitem", { name }) };
}
/** The window's Space is shared and Connected apps is on, as after a first Set up. */
const sharing = () => Object.assign(apps.state, { enabled: true, listening: true, spaces: [root] });
const did = (...names: string[]) => apps.calls.map((c) => c[0]).filter((c) => names.includes(String(c)));
const button = (row: HTMLElement, name: string) => within(row).getByRole("button", { name });
const answered = (name: string, allowed: boolean) => ({ name, allowed, decidedAt: "2026-12-26T09:00:00Z", propose: null });

describe("Set up", () => {
  it("does everything in one press, in order, and leaves allowing the app to the person", async () => {
    const { app, shown, row } = await open();
    await app.user.click(button(row("Claude Code"), "Set up Claude Code"));
    expect(await within(row("Claude Code")).findByText("Added · open the app to finish")).toBeTruthy();
    expect(within(row("Claude Code")).getByText(/^Start a new Claude Code session/)).toBeTruthy();
    expect(did("configure", "install", "instruct")).toEqual(["configure", "install", "instruct"]);
    expect(apps.calls).toContainEqual(["configure", { enabled: true, share: shown }]);
    expect(apps.calls).toContainEqual(["skillLinks", shown, true]);
    expect(await readFile(join(root, "Skills/thoth-import-memories/SKILL.md"), "utf8")).toBe(THOTH_SKILLS[0]!.text);
    expect(did("decide")).toEqual([]);
    expect(screen.getByTestId("ai-apps-said").textContent).toBe("Added Thoth to Claude Code.");
    // Nothing went wrong, so nothing says the person changed a skill page.
    expect(within(row("Claude Code")).queryByText(/You changed/)).toBeNull();
  });

  it("shares and switches on only what is not yet, and gives Cursor its entry only", async () => {
    const { app, row, shown } = await open();
    sharing();
    apps.state.spaces = [shown];
    await app.user.click(button(row("Cursor"), "Set up Cursor"));
    expect(await within(row("Cursor")).findByText("Added · open the app to finish")).toBeTruthy();
    expect(did("configure", "install", "instruct")).toEqual(["install"]);
    expect(apps.calls).not.toContainEqual(["skillLinks", shown, true]);
  });

  it("keeps focus in the row", async () => {
    const { app, row } = await open();
    button(row("Cursor"), "Set up Cursor").focus();
    await app.user.keyboard("{Enter}");
    await within(row("Cursor")).findByText("Added · open the app to finish");
    expect(row("Cursor").contains(document.activeElement)).toBe(true);
  });

  it("stops at the first failure and says why; Try again does the whole press again", async () => {
    const { app, row } = await open();
    const instruct = vi.spyOn(apps, "instruct").mockRejectedValueOnce(new Error("No room on the disk"));
    await app.user.click(button(row("Codex and ChatGPT"), "Set up Codex and ChatGPT"));
    expect((await within(row("Codex and ChatGPT")).findByRole("alert")).textContent).toContain("No room on the disk");
    expect(did("skillLinks").length).toBe(0);
    await app.user.click(button(row("Codex and ChatGPT"), "Try again Codex and ChatGPT"));
    expect(await within(row("Codex and ChatGPT")).findByText("Added · open the app to finish")).toBeTruthy();
    expect(did("install")).toEqual(["install", "install"]);
    expect(instruct).toHaveBeenCalledTimes(2);
  });

  it("without the claude command says so, and gives the command to copy", async () => {
    const { app, row } = await open();
    vi.spyOn(apps, "install").mockRejectedValue(Object.assign(new Error("no claude"), { code: "UNAVAILABLE" }));
    await app.user.click(button(row("Claude Code"), "Set up Claude Code"));
    expect((await within(row("Claude Code")).findByRole("alert")).textContent).toContain("Could not find the claude command");
    await app.user.click(button(row("Claude Code"), "Copy the command"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`claude mcp add --scope user thoth -- ${SIDECAR} --socket '${SOCKET}'`));
  });

  it("when the claude command fails says so, and gives the command to copy", async () => {
    const { app, row } = await open();
    vi.spyOn(apps, "install").mockRejectedValue(Object.assign(new Error("Claude Code could not add Thoth: copy the command and run it yourself"), { code: "INTERNAL" }));
    await app.user.click(button(row("Claude Code"), "Set up Claude Code"));
    expect((await within(row("Claude Code")).findByRole("alert")).textContent).toContain("Claude Code could not add Thoth");
    await app.user.click(button(row("Claude Code"), "Copy the command"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`claude mcp add --scope user thoth -- ${SIDECAR} --socket '${SOCKET}'`));
  });

  it("goes on when only the instructions were changed by hand, and offers to show that file", async () => {
    apps.setup.codex.instructions = "edited";
    vi.spyOn(apps, "instruct").mockRejectedValue(Object.assign(new Error("edited"), { code: "EEXIST" }));
    const { app, row } = await open();
    await app.user.click(button(row("Codex and ChatGPT"), "Set up Codex and ChatGPT"));
    expect(await within(row("Codex and ChatGPT")).findByText("Added · open the app to finish")).toBeTruthy();
    expect(within(row("Codex and ChatGPT")).getByText(/You changed Thoth's instructions by hand/)).toBeTruthy();
    await app.user.click(button(row("Codex and ChatGPT"), "View file Codex and ChatGPT"));
    expect(apps.calls).toContainEqual(["revealSetup", "codex", "instructions"]);
  });

  it("does not bring back a skill the person deleted", async () => {
    localStorage.setItem(`${SKILLS_OFFERED_PREFIX}${root}`, JSON.stringify(["thoth-import-memories"]));
    const { app, row } = await open();
    await app.user.click(button(row("Claude Code"), "Set up Claude Code"));
    await waitFor(async () => expect(await readFile(join(root, "Skills/thoth-build-wiki/SKILL.md"), "utf8")).toBe(THOTH_SKILLS[1]!.text));
    await waitFor(() => expect(apps.calls.some((c) => c[0] === "skillLinks" && c[2] === true)).toBe(true));
    await expect(readFile(join(root, "Skills/thoth-import-memories/SKILL.md"), "utf8")).rejects.toThrow();
  });

  it("says when a skill page the person edited was kept", async () => {
    await mkdir(join(root, "Skills/thoth-import-memories"), { recursive: true });
    await writeFile(join(root, "Skills/thoth-import-memories/SKILL.md"), "Mine\n");
    const { app, row } = await open();
    await app.user.click(button(row("Claude Code"), "Set up Claude Code"));
    expect(await within(row("Claude Code")).findByText("You changed thoth-import-memories, so Thoth left it as it is.")).toBeTruthy();
    expect(await readFile(join(root, "Skills/thoth-import-memories/SKILL.md"), "utf8")).toBe("Mine\n");
  });
});

describe("What changes", () => {
  it("names every file and the skill pages before anything is written, and the backup only where there is one", async () => {
    const { row } = await open();
    const changes = within(row("Claude Code")).getByText("What changes").closest("details")!;
    const line = (path: string) => [...changes.querySelectorAll("li")].find((li) => li.textContent!.includes(path))!.textContent!;
    expect(line("~/.claude.json")).not.toContain("backs up");
    expect(line("~/.claude/CLAUDE.md")).toContain("Thoth backs up this file first");
    expect(line("~/.claude/skills")).toContain("~/.agents/skills");
    expect(line("Skills/thoth-import-memories/SKILL.md")).toContain("SKILL.md, Skills/thoth-build-wiki/SKILL.md");
    expect(changes.textContent).toContain("Lets the apps you allow read");
    expect(changes.textContent).not.toContain("/Users/someone");
    expect(apps.calls.filter((c) => !["skillLinks", "terminal"].includes(String(c[0])))).toEqual([]);
  });
});

describe("The states", () => {
  const set = (app: SetupApp, server: "this" | "other" | "edited" | "unknown") => (apps.setup[app].server = server);

  it("older: Update puts this Thoth in its place", async () => {
    set("cursor", "other");
    const { app, row } = await open();
    await app.user.click(button(row("Cursor"), "Update Cursor"));
    expect(await within(row("Cursor")).findByText("Added · open the app to finish")).toBeTruthy();
    expect(apps.calls).toContainEqual(["install", "cursor", true]);
  });

  it("edited: never changed, only shown", async () => {
    set("codex", "edited");
    const { app, row } = await open();
    expect(within(row("Codex and ChatGPT")).getByText("You changed this by hand")).toBeTruthy();
    expect(within(row("Codex and ChatGPT")).queryByRole("button", { name: /^(Set up|Update|Disconnect)/ })).toBeNull();
    await app.user.click(button(row("Codex and ChatGPT"), "View file Codex and ChatGPT"));
    expect(apps.calls).toContainEqual(["revealSetup", "codex", "server"]);
  });

  it("an entry that appeared since the list was read is not replaced: the row says which it is", async () => {
    const { app, row } = await open();
    apps.taken.add("cursor");
    set("cursor", "other");
    await app.user.click(button(row("Cursor"), "Set up Cursor"));
    expect(await within(row("Cursor")).findByRole("button", { name: "Update Cursor" })).toBeTruthy();
    expect(within(row("Cursor")).queryByRole("alert")).toBeNull();
    expect(apps.calls).not.toContainEqual(["install", "cursor", true]);
  });

  it("request: Allow and Don't allow in the row, not at once under a resting pointer", async () => {
    set("claude-code", "this");
    const { app, row } = await open();
    apps.connect("claude-code");
    const allow = await within(row("Claude Code")).findByRole("button", { name: "Allow" });
    await app.user.click(allow);
    expect(did("decide")).toEqual([]);
    await pastGuard();
    await app.user.click(allow);
    await waitFor(() => expect(apps.calls).toContainEqual(["decide", "claude-code", true]));
    await waitFor(() => expect(within(row("Claude Code")).queryByRole("button", { name: "Allow" })).toBeNull());
  });

  it("denied: Allow answers it again; connected: when it was last used", async () => {
    const { app, row, shown } = await open();
    sharing();
    apps.state.spaces = [shown];
    set("claude-code", "this");
    apps.setup["claude-code"].lastUsed = new Date().toISOString();
    apps.state.apps = [answered("claude-code", false)];
    apps.emitPending();
    expect(await within(row("Claude Code")).findByText("Access denied")).toBeTruthy();
    await app.user.click(button(row("Claude Code"), "Allow Claude Code"));
    expect(await within(row("Claude Code")).findByText("Last used just now")).toBeTruthy();
    expect(within(row("Claude Code")).getByRole("button", { name: "Disconnect Claude Code" })).toBeTruthy();
  });

  it("off: Turn on shares this Private Space again", async () => {
    set("cursor", "this");
    const { app, row, shown } = await open();
    expect(within(row("Cursor")).getByText("Sharing off")).toBeTruthy();
    await app.user.click(button(row("Cursor"), "Turn on Cursor"));
    expect(await within(row("Cursor")).findByText("Added · open the app to finish")).toBeTruthy();
    expect(apps.state).toMatchObject({ enabled: true, spaces: [shown] });
  });

  it("a settings file that cannot be read is not an alarm: Try again reads it again", async () => {
    set("cursor", "unknown");
    const { app, row } = await open();
    expect(within(row("Cursor")).getByText("Could not read its settings.")).toBeTruthy();
    expect(within(row("Cursor")).queryByRole("alert")).toBeNull();
    apps.setup.cursor.server = "none";
    await app.user.click(button(row("Cursor"), "Try again Cursor"));
    expect(await within(row("Cursor")).findByRole("button", { name: "Set up Cursor" })).toBeTruthy();
    expect(did("install")).toEqual([]);
  });

  it("set up before without the instructions: they can be added on their own; the others copy them", async () => {
    set("claude-code", "this");
    set("cursor", "this");
    const { app, row } = await open();
    await app.user.click(button(row("Claude Code"), "Add the instructions Claude Code"));
    await waitFor(() => expect(within(row("Claude Code")).queryByRole("button", { name: /^Add the instructions/ })).toBeNull());
    expect(did("install", "instruct")).toEqual(["instruct"]);
    await app.user.click(button(row("Cursor"), "Copy the instructions Cursor"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(INSTRUCTIONS));
  });
});

describe("Undo and Disconnect", () => {
  it("take Thoth out again, and Set up brings it back", async () => {
    apps.setup.cursor.server = "this";
    const { app, row, shown } = await open();
    sharing();
    apps.state.spaces = [shown];
    apps.emitPending();
    await app.user.click(await within(row("Cursor")).findByRole("button", { name: "Undo Cursor" }));
    expect(await within(row("Cursor")).findByRole("button", { name: "Set up Cursor" })).toBeTruthy();
    expect(apps.calls).toContainEqual(["disconnect", "cursor"]);
    expect(screen.getByTestId("ai-apps-said").textContent).toBe("Disconnected Cursor.");
  });

  it("on Codex and ChatGPT says that it is for both", async () => {
    apps.setup.codex.server = "this";
    apps.state.apps = [answered("codex-mcp-client", true)];
    const { row, shown } = await open();
    sharing();
    apps.state.spaces = [shown];
    apps.emitPending();
    expect(await within(row("Codex and ChatGPT")).findByText(/^Disconnect is for both Codex and ChatGPT\./)).toBeTruthy();
  });

  it("says what is left when a part fails, and Try again finishes it", async () => {
    apps.setup["claude-code"].server = "this";
    const { app, row, shown } = await open();
    sharing();
    apps.state.spaces = [shown];
    apps.emitPending();
    vi.spyOn(apps, "disconnect").mockResolvedValueOnce({ server: { error: { code: "UNAVAILABLE", message: "no claude" } }, instructions: "removed", files: [] });
    await app.user.click(await within(row("Claude Code")).findByRole("button", { name: "Undo Claude Code" }));
    expect((await within(row("Claude Code")).findByRole("alert")).textContent).toContain("Could not find the claude command");
    await app.user.click(button(row("Claude Code"), "Copy the command"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("claude mcp remove --scope user thoth"));
    await app.user.click(button(row("Claude Code"), "Try again Claude Code"));
    expect(await within(row("Claude Code")).findByRole("button", { name: "Set up Claude Code" })).toBeTruthy();
    expect(did("install")).toEqual([]);
  });
});

it("with no app on this computer, says so and looks again", async () => {
  for (const app of Object.values(apps.setup)) app.server = "unavailable";
  const app = await openApp(root, {}, createNodePlatform({ vault: root, connectedApps: apps }));
  await screen.findByRole("tree");
  await openSettingsAt(app, /^Connected apps$/);
  expect(await screen.findByText(/^No AI apps found on this /)).toBeTruthy();
  apps.setup.cursor.server = "none";
  await app.user.click(screen.getByRole("button", { name: "Check again" }));
  expect(await screen.findByRole("button", { name: "Set up Cursor" })).toBeTruthy();
});
