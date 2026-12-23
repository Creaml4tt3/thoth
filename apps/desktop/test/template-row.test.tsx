// @vitest-environment jsdom
// The row on a page just made (spec 2026-12-03 §4.2, §4.5; ADR-0060 rules 4–6): shown on a page New page made while it
// is empty, through the first rename; a template fills it through the page session, Undo puts it back, and nothing is
// written over text that changed meanwhile.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Vault } from "@thoth/local-store";
import { parseFrontmatter } from "@thoth/content";
import { axeViolations } from "../../../tests/helpers/axe.ts";
import { caretAtEnd, cleanup, editorBox, openApp, screen, waitFor, within, type Harness } from "./support/render.tsx";
import { tempDirs } from "./support/node-platform.ts";
import { ALPHA, seed } from "./support/fixtures.ts";
import { STARTERS } from "../src/features/templates/starters.ts";

const dirs = tempDirs();
let root: string;

beforeEach(async () => {
  localStorage.clear();
  root = await dirs.dir();
  await seed(root, { "Alpha.md": ALPHA, "Empty.md": "---\nthoth_id: 01J0000000000000000000000A\n---\n# Empty\n" });
});
afterEach(async () => {
  vi.restoreAllMocks();
  cleanup();
  localStorage.clear();
  await dirs.cleanup();
});

const row = () => screen.queryByRole("group", { name: "Start from a template" });
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** New page, then the name typed into the rename field. */
async function newPage(app: Harness, name?: string) {
  await app.user.click(screen.getByRole("button", { name: "New page" }));
  await screen.findByRole("textbox", { name: "Rename Untitled" });
  await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Untitled" })).toBeTruthy());
  if (name) await app.user.keyboard(`{Control>}a{/Control}${name}{Enter}`);
  else await app.user.keyboard("{Escape}");
  // The tab follows the renamed file: the page under it is the renamed one before anything is clicked on it.
  const title = name ?? "Untitled";
  await waitFor(() => expect(screen.queryByRole("textbox", { name: /^Rename/ })).toBeNull());
  await waitFor(() => expect(screen.getByRole("tab", { selected: true }).textContent).toBe(title));
  await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: title })).toBeTruthy());
}

/** Holds the next `method` of the vault that `when` matches until `go()`. */
function hold(method: "reconcile" | "move" | "readPage", when: (path: unknown) => boolean = () => true) {
  let go!: () => void;
  let reach!: () => void;
  const gate = new Promise<void>((r) => (go = r));
  const reached = new Promise<void>((r) => (reach = r));
  const real = Vault.prototype[method] as (...args: unknown[]) => Promise<unknown>;
  let used = false;
  vi.spyOn(Vault.prototype, method).mockImplementation(async function (this: Vault, ...args: unknown[]) {
    if (!used && when(args[0])) {
      used = true;
      reach();
      await gate;
    }
    return real.apply(this, args);
  } as never);
  return { go, reached };
}
const inPage = () => document.activeElement?.matches(".prose") ?? false;
/** New page, its name typed, not yet entered. */
async function naming(app: Harness, name: string) {
  await app.user.click(screen.getByRole("button", { name: "New page" }));
  await screen.findByRole("textbox", { name: "Rename Untitled" });
  await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Untitled" })).toBeTruthy());
  await app.user.keyboard(`{Control>}a{/Control}${name}`);
}

describe("the caret on a page just named", () => {
  it("goes in before the tree is read again", async () => {
    const app = await openApp(root);
    await screen.findByRole("tree");
    await naming(app, "Soon");
    const tree = hold("reconcile");
    await app.user.keyboard("{Enter}");
    await tree.reached;
    await waitFor(() => expect(inPage()).toBe(true));
    tree.go();
    await waitFor(() => expect(screen.queryByRole("textbox", { name: /^Rename/ })).toBeNull());
    expect(inPage()).toBe(true);
  });

  it("does not go in once another row's rename has started, even while that one is saving", async () => {
    const app = await openApp(root);
    const tree = await screen.findByRole("tree");
    await naming(app, "First");
    // The read of the page's editor, not the rename's own, which comes before the tab has the name.
    const page = hold("readPage", (path) => path === "First.md" && screen.getByRole("tab", { selected: true }).textContent === "First");
    const alpha = within(tree).getByRole("treeitem", { name: "Alpha" });
    await app.user.keyboard("{Enter}");
    await page.reached;
    alpha.focus();
    await app.user.keyboard("{F2}");
    const field = await screen.findByRole("textbox", { name: "Rename Alpha" });
    const move = hold("move");
    await app.user.keyboard("{Control>}a{/Control}Second{Enter}");
    await move.reached;
    expect(document.activeElement === field || document.activeElement === document.body).toBe(true);
    page.go();
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "First" })).toBeTruthy());
    await new Promise((r) => setTimeout(r, 100));
    expect(inPage()).toBe(false);
    move.go();
    await within(tree).findByRole("treeitem", { name: "Second" });
  });
});

describe("the template row", () => {
  it("shows on a page just made, through the rename, with three templates and More", async () => {
    const app = await openApp(root);
    await screen.findByRole("tree");
    await newPage(app, "Design sync");
    const group = await screen.findByRole("group", { name: "Start from a template" });
    expect(within(group).getAllByRole("button").map((b) => b.textContent)).toEqual(["Meeting notes", "Daily note", "Project brief", "More templates…"]);
    expect(within(group).getByRole("button", { name: "More templates…" }).getAttribute("aria-haspopup")).toBe("dialog");
    expect(await axeViolations(group)).toEqual([]);
    await waitFor(async () => expect(await app.read("Design sync.md")).toMatch(/# Design sync\n$/));
    await waitFor(() => expect(row()).not.toBeNull());
  });

  it("fills the page from Meeting notes, writing the starter first, keeps the page's thoth_id, and Undo puts the blank page back", async () => {
    const app = await openApp(root);
    await screen.findByRole("tree");
    await newPage(app, "Design sync");
    await waitFor(async () => expect(await app.read("Design sync.md")).toMatch(/# Design sync\n$/));
    const before = await app.read("Design sync.md");
    const id = parseFrontmatter(before).data["thoth_id"];
    await app.user.click(within(await screen.findByRole("group", { name: "Start from a template" })).getByRole("button", { name: "Meeting notes" }));
    await screen.findByText(/Started from Meeting notes\. Added Templates\/Meeting notes\.md\. Change it like any page\./);
    const text = await app.read("Design sync.md");
    expect(text).toContain("## Agenda");
    expect(text).toContain(`**When:** ${today()}`);
    expect(text).toContain("# Design sync\n");
    expect(parseFrontmatter(text).data["thoth_id"]).toBe(id);
    expect(parseFrontmatter(text).data["date"]).toBe(today());
    expect(await app.read("Templates/Meeting notes.md")).toBe(STARTERS[0]!.text.en);
    expect(row()).toBeNull();
    await app.user.click(screen.getByRole("button", { name: "Undo" }));
    await screen.findByText("The page is back as it was.");
    expect(await app.read("Design sync.md")).toBe(before);
  });

  it("hiding the starters in the picker hides them from the row on the same page too", async () => {
    const app = await openApp(root);
    await screen.findByRole("tree");
    await newPage(app);
    const group = await screen.findByRole("group", { name: "Start from a template" });
    await app.user.click(within(group).getByRole("button", { name: "More templates…" }));
    const dialog = await screen.findByRole("dialog", { name: "Choose a template" });
    await app.user.click(within(dialog).getByRole("button", { name: "Hide starter templates" }));
    await app.user.keyboard("{Escape}");
    // No template of the person's own either: no row at all.
    await waitFor(() => expect(row()).toBeNull());
  });

  it("goes once the person types, and is not on an empty page that was not just made", async () => {
    const app = await openApp(root);
    await screen.findByRole("tree");
    await app.user.click(within(await screen.findByRole("tree")).getByRole("treeitem", { name: "Empty" }));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Empty" })).toBeTruthy());
    expect(row()).toBeNull();
    await newPage(app);
    await screen.findByRole("group", { name: "Start from a template" });
    const box = await editorBox();
    box.focus();
    caretAtEnd(screen.getByRole("heading", { level: 1, name: "Untitled" }));
    await app.user.keyboard("!");
    await waitFor(() => expect(row()).toBeNull());
  });

  it("writes nothing when the page changed on disk after the picker saw it", async () => {
    const app = await openApp(root);
    await screen.findByRole("tree");
    await newPage(app);
    const group = await screen.findByRole("group", { name: "Start from a template" });
    await writeFile(join(root, "Untitled.md"), "# Untitled\n\nWritten by an agent.\n");
    await app.user.click(within(group).getByRole("button", { name: "Project brief" }));
    await screen.findByText(/^Added Templates\/Project brief\.md, but could not use it on this page: The page changed, so the template was not used\./);
    expect(await app.read("Untitled.md")).toBe("# Untitled\n\nWritten by an agent.\n");
  });

  it("the palette offers Start this page from a template only while the page is empty", async () => {
    const app = await openApp(root);
    await screen.findByRole("tree");
    await app.user.click(within(await screen.findByRole("tree")).getByRole("treeitem", { name: "Empty" }));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Empty" })).toBeTruthy());
    await app.user.keyboard("{Control>}k{/Control}");
    await app.user.keyboard(">start this page");
    await app.user.click(await screen.findByRole("option", { name: "Start this page from a template…" }));
    const dialog = await screen.findByRole("dialog", { name: "Choose a template" });
    await app.user.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Choose a template" })).toBeNull());
    expect(dialog.isConnected).toBe(false);
    await screen.findByText(/^Started from Weekly review\./);
    expect(await app.read("Empty.md")).toContain("## Top three for next week");
    await app.user.click(within(await screen.findByRole("tree")).getByRole("treeitem", { name: "Alpha" }));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Alpha" })).toBeTruthy());
    await app.user.keyboard("{Control>}k{/Control}");
    await app.user.keyboard(">start this page");
    expect(screen.queryByRole("option", { name: "Start this page from a template…" })).toBeNull();
  });
});
