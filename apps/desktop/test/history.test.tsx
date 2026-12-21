// @vitest-environment jsdom
// History of a Private Space page (ADR-0059): opened from the page's clock, the command palette, Alt+Shift+V, the
// tree's and the tab's menus; the versions with who wrote them; Restore as an ordinary save, and its Undo.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { act, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { caretAtEnd, cleanup, editorBox, openApp, paragraph, screen, waitFor, within, type Harness } from "./support/render.tsx";
import { createNodePlatform, tempDirs } from "./support/node-platform.ts";
import { ALPHA, BETA, seed } from "./support/fixtures.ts";
import { FakeHistory } from "./support/history.ts";
import { installResizeObserver, uninstallResizeObserver } from "../../../tests/helpers/resize-observer.ts";

const dirs = tempDirs();
let root: string;
let history: FakeHistory;
const EARLIER = ALPHA.replace("# Alpha", "# Alpha, an early draft");

beforeEach(async () => {
  localStorage.clear();
  root = await dirs.dir();
  await seed(root, { "Alpha.md": ALPHA, "Beta.md": BETA });
  history = new FakeHistory();
  history.record("Alpha.md", EARLIER, { kind: "first" });
  history.record("Alpha.md", EARLIER + "\nOutside.\n", { kind: "outside", closed: false });
  history.record("Alpha.md", ALPHA, { kind: "app", app: "Codex", via: "proposal" });
});
afterEach(async () => {
  uninstallResizeObserver();
  cleanup();
  localStorage.clear();
  await dirs.cleanup();
});

async function start(): Promise<Harness> {
  const app = await openApp(root, {}, createNodePlatform({ vault: root, history }));
  await editorBox();
  return app;
}

const dialog = () => screen.findByRole("dialog", { name: "History of Alpha" });
const labels = async () => within(await dialog()).getAllByRole("option").map((o) => o.querySelector(".history-who")?.textContent);
const disk = () => readFile(join(root, "Alpha.md"), "utf8");

describe("History of a Private Space page", () => {
  it("opens from the page's clock and lists who wrote each version", async () => {
    const app = await start();
    await app.user.click(await screen.findByRole("button", { name: "History" }));
    expect(await labels()).toEqual(["Codex (proposal you applied)", "Changed outside Thoth", "First version Thoth saw"]);
  });

  it("is the clock in a wide header and an item of the \"…\" menu in a narrow one, never both, and opens the dialog from either", async () => {
    const setWidth = installResizeObserver(1000);
    const app = await start();
    const clock = () => screen.queryByRole("button", { name: "History" });
    const more = () => screen.queryByRole("button", { name: "More actions" });
    await screen.findByRole("button", { name: "History" });
    // Wide: the "…" holds the export items only; History is the clock.
    await app.user.click(more()!);
    const wide = within(await screen.findByRole("menu", { name: "More actions" }));
    expect(wide.getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Export as PDF…", "Share as image…"]);
    await app.user.keyboard("{Escape}");
    await app.user.click(clock()!);
    await dialog();
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    act(() => setWidth(400));
    await screen.findByRole("button", { name: "More actions" });
    expect(clock()).toBeNull();
    await app.user.click(more()!);
    const item = within(await screen.findByRole("menu", { name: "More actions" })).getByRole("menuitem", { name: "History" });
    expect(item.querySelector("kbd")?.textContent).toBeTruthy(); // the shortcut, as in the other menus
    await app.user.click(item);
    await dialog();
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // The shortcut is the same in both.
    await app.user.keyboard("{Alt>}{Shift>}V{/Shift}{/Alt}");
    await dialog();
    await app.user.keyboard("{Escape}");

    act(() => setWidth(1000));
    await screen.findByRole("button", { name: "History" });
  });

  it("opens with Alt+Shift+V and from the command palette", async () => {
    const app = await start();
    await app.user.keyboard("{Alt>}{Shift>}V{/Shift}{/Alt}");
    await dialog();
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await app.user.keyboard("{Control>}k{/Control}");
    const search = await screen.findByRole("dialog", { name: "Search" });
    await app.user.keyboard("> Page history");
    await within(search).findByRole("option", { name: /^Page history/ });
    await app.user.keyboard("{Enter}");
    await dialog();
  });

  it("has History… in the tree's and the tab's menus", async () => {
    const app = await start();
    const tree = await screen.findByRole("tree", { name: "Pages in this Private Space" });
    fireEvent.contextMenu(within(tree).getByRole("treeitem", { name: "Beta" }));
    await app.user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: "History…" }));
    // Beta has no versions yet.
    expect(await screen.findByText("No earlier versions yet. Thoth keeps one each time the page is saved.")).toBeTruthy();
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const tab = screen.getAllByRole("tab").find((t) => (t.getAttribute("aria-label") ?? t.textContent)?.includes("Beta"))!;
    fireEvent.contextMenu(tab);
    expect(within(await screen.findByRole("menu")).getByRole("menuitem", { name: "History…" })).toBeTruthy();
  });

  it("restores an earlier version as a save by restore, and Undo puts the page back", async () => {
    const app = await start();
    await app.user.click(await screen.findByRole("button", { name: "History" }));
    const box = await dialog();
    await app.user.click(within(box).getAllByRole("option")[2]!);
    await app.user.click(within(box).getByRole("button", { name: "Restore this version" }));
    await waitFor(async () => expect(await disk()).toBe(EARLIER));
    expect(history.versions.at(-1)?.by).toEqual({ kind: "restore", from: 1, at: history.versions[0]!.saved });
    // The dialog lists the versions again after the write: wait for that list, not the one from before.
    await waitFor(async () => expect((await labels())[0]).toMatch(/^You restored the version of /));
    await app.user.click(within(await dialog()).getByRole("button", { name: "Undo" }));
    await waitFor(async () => expect(await disk()).toBe(ALPHA));
    // The Undo says it is one, so the host keeps edits made since as "You, before Undo".
    expect(history.versions.at(-1)?.by).toMatchObject({ kind: "restore", undo: true });
  });

  it("going back saves the current text as a version first, and says what it will do before the click", async () => {
    const app = await start();
    const box = await editorBox();
    box.focus();
    caretAtEnd(paragraph(box, ALPHA.split("\n\n")[1]!.trim()));
    await app.user.keyboard(" Not saved yet.");
    await app.user.click(await screen.findByRole("button", { name: "History" }));
    const shown = await dialog();
    await app.user.click(within(shown).getAllByRole("option")[2]!);
    await within(shown).findByText(/^The page gets the text from .+\. The text it has now is saved as a version first\.$/);
    await app.user.click(within(shown).getByRole("button", { name: "Restore this version" }));
    await waitFor(async () => expect(await disk()).toBe(EARLIER));
    const [before, restored] = history.versions.slice(-2);
    expect(before).toMatchObject({ by: { kind: "you" } });
    expect(before!.text).toContain("Not saved yet.");
    expect(restored).toMatchObject({ by: { kind: "restore", from: 1 } });
  });

  it("labels the edits an Undo kept \"You, before Undo\"", async () => {
    history.record("Alpha.md", ALPHA + "\nTyped after a Go back.\n", { kind: "beforeUndo" });
    const app = await start();
    await app.user.click(await screen.findByRole("button", { name: "History" }));
    expect((await labels())[0]).toBe("You, before Undo");
  });
});
