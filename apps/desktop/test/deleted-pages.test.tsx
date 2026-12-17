// @vitest-environment jsdom
// Deleted pages (ADR-0059, spec 6.3): Private Space pages deleted or moved away that still have versions. Bring back
// writes the chosen version as a new file in its folder, or at the top when the folder is gone, as `<name> (restored).md`
// when the name is taken, and says which before the click. Its Undo puts the page back in the list and keeps edits made
// since as "You, before Undo".
import { access, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { caretAtEnd, cleanup, editorBox, openApp, paragraph, screen, waitFor, within, type Harness } from "./support/render.tsx";
import { createNodePlatform, tempDirs } from "./support/node-platform.ts";
import { placeOf, plannedPath, type Taken } from "../src/features/history/DeletedPages.tsx";
import { GUARD_MS } from "@thoth/app-ui/ui/guards.ts";
import { ALPHA, seed } from "./support/fixtures.ts";
import { FakeHistory } from "./support/history.ts";

const dirs = tempDirs();
let root: string;
let history: FakeHistory;
const GONE = "---\nthoth_id: 01J0000000000000000000GONE\n---\n# Gone\n\nKept in history.\n";

beforeEach(async () => {
  localStorage.clear();
  root = await dirs.dir();
  await seed(root, { "Alpha.md": ALPHA, "Taken.md": "# Someone else\n", "Notes/Keep.md": "# Keep\n" });
  history = new FakeHistory();
  const gone = history.record("Old/Gone.md", GONE, { kind: "you" });
  const taken = history.record("Taken.md", "# Taken, the deleted one\n", { kind: "you" });
  const other = history.record("Notes/Other.md", "# Other\n", { kind: "you" });
  history.deletedPages = [
    { page: 1, path: "Old/Gone.md", deletedAt: gone.saved + 60_000, deletedBy: { kind: "outside", closed: false }, versions: 1, newest: gone.saved },
    { page: 2, path: "Taken.md", deletedAt: taken.saved + 60_000, deletedBy: { kind: "you" }, versions: 1, newest: taken.saved },
    { page: 3, path: "Notes/Other.md", deletedAt: other.saved + 60_000, deletedBy: { kind: "you" }, versions: 1, newest: other.saved },
  ];
});
afterEach(async () => {
  cleanup();
  localStorage.clear();
  await dirs.cleanup();
});

async function start(): Promise<Harness> {
  const app = await openApp(root, {}, createNodePlatform({ vault: root, history }));
  await editorBox();
  return app;
}

async function openDeleted(app: Harness) {
  await app.user.keyboard("{Control>}k{/Control}");
  const search = await screen.findByRole("dialog", { name: "Search" });
  await app.user.keyboard("> Deleted pages");
  await within(search).findByRole("option", { name: /^Deleted pages/ });
  await app.user.keyboard("{Enter}");
  return screen.findByRole("dialog", { name: "Deleted pages" });
}

const options = (dialog: HTMLElement) => within(dialog).getAllByRole("option");
const bringBackButton = (dialog: HTMLElement) => within(dialog).getByRole("button", { name: "Bring back this version" }) as HTMLButtonElement;
const exists = (path: string) => access(join(root, path)).then(() => true, () => false);

describe("Deleted pages", () => {
  it("lists deleted pages newest first, says which went outside Thoth, and filters", async () => {
    const app = await start();
    const dialog = await openDeleted(app);
    await waitFor(() => expect(options(dialog)).toHaveLength(3));
    expect(options(dialog)[0]!.textContent).toContain("Old/Gone.md");
    expect(options(dialog)[0]!.textContent).toContain("outside Thoth");
    expect(options(dialog)[1]!.textContent).not.toContain("outside Thoth");
    expect(within(dialog).getByText("It may also be in the system Trash.")).toBeTruthy();
    await app.user.type(within(dialog).getByRole("searchbox", { name: "Find a deleted page" }), "notes");
    await waitFor(() => expect(options(dialog).map((o) => o.querySelector(".history-who")?.textContent)).toEqual(["Notes/Other.md"]));
  });

  it("with nothing deleted, focus stays in the dialog when the list goes, and Escape closes it", async () => {
    history.deletedPages = [];
    const app = await start();
    const dialog = await openDeleted(app);
    await within(dialog).findByText("No deleted pages have history on this computer.");
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Deleted pages" })).toBeNull());
  });

  it("brings a page whose folder is gone back at the top, says so before the click, and opens it", async () => {
    const app = await start();
    const dialog = await openDeleted(app);
    await within(dialog).findByRole("region", { name: "The text of this version" });
    await within(dialog).findByText("Its folder Old is gone, so it comes back at the top of " + root.split("/").pop() + ".");
    await app.user.click(bringBackButton(dialog));
    await waitFor(async () => expect(await readFile(join(root, "Gone.md"), "utf8")).toBe(GONE));
    expect(await exists("Old")).toBe(false);
    expect(history.versions.at(-1)).toMatchObject({ path: "Gone.md", by: { kind: "restore", from: 1 } });
    await waitFor(() => expect(within(dialog).getByRole("status").textContent).toContain("Brought back “Gone”"));
    await app.user.click(within(dialog).getByRole("button", { name: "Open “Gone”" }));
    await waitFor(() => expect(screen.getAllByRole("tab").some((t) => (t.getAttribute("aria-label") ?? t.textContent)?.includes("Gone"))).toBe(true));
  });

  it("brings a page back to its folder when the folder is there", async () => {
    const app = await start();
    const dialog = await openDeleted(app);
    await waitFor(() => expect(options(dialog)).toHaveLength(3));
    await app.user.click(options(dialog)[2]!);
    await within(dialog).findByText("It comes back to Notes.");
    await waitFor(() => expect(bringBackButton(dialog).disabled).toBe(false));
    await app.user.click(bringBackButton(dialog));
    await waitFor(async () => expect(await readFile(join(root, "Notes/Other.md"), "utf8")).toBe("# Other\n"));
  });

  it("never writes over a file: a taken name comes back as <name> (restored), and the line says so first", async () => {
    const app = await start();
    const dialog = await openDeleted(app);
    await waitFor(() => expect(options(dialog)).toHaveLength(3));
    await app.user.click(options(dialog)[1]!);
    await waitFor(() => expect(within(dialog).getByRole("region", { name: "The text of this version" }).textContent).toContain("the deleted one"));
    await within(dialog).findByText(/A page called “Taken” is already there, so this one comes back as “Taken \(restored\)”\. Nothing is overwritten\./);
    await app.user.click(bringBackButton(dialog));
    await waitFor(async () => expect(await readFile(join(root, "Taken (restored).md"), "utf8")).toBe("# Taken, the deleted one\n"));
    expect(await readFile(join(root, "Taken.md"), "utf8")).toBe("# Someone else\n");
  });

  it("focuses Undo after Bring back; Undo sends the page to the Trash, lists it again and focuses its row", async () => {
    const app = await start();
    const dialog = await openDeleted(app);
    await within(dialog).findByRole("region", { name: "The text of this version" });
    await app.user.click(bringBackButton(dialog));
    const undo = await within(dialog).findByRole("button", { name: "Undo" });
    await waitFor(() => expect(document.activeElement).toBe(undo));
    await waitFor(() => expect(options(dialog)).toHaveLength(2));
    // A second Enter right after the one that brought it back does not take it back; a later one does.
    await app.user.keyboard("{Enter}");
    expect(await exists("Gone.md")).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, GUARD_MS + 50));
    await app.user.keyboard("{Enter}");
    await waitFor(async () => expect(await exists("Gone.md")).toBe(false));
    expect(app.platform.trashed).toEqual(["Gone.md"]);
    await within(dialog).findByText("“Gone” is back in Deleted pages. Edits made since are kept as a version.");
    const list = within(dialog).getByRole("listbox", { name: "Deleted pages" });
    await waitFor(() => expect(document.activeElement).toBe(list));
    const row = document.getElementById(list.getAttribute("aria-activedescendant")!)!;
    expect(row.textContent).toContain("Gone.md");
    expect(row.getAttribute("aria-selected")).toBe("true");
  });

  it("Bring back, edit, Undo from the toast: the page goes and the edit is a \"You, before Undo\" version", async () => {
    const app = await start();
    const dialog = await openDeleted(app);
    await within(dialog).findByRole("region", { name: "The text of this version" });
    await app.user.click(bringBackButton(dialog));
    await app.user.click(await within(dialog).findByRole("button", { name: "Open “Gone”" }));
    // The dialog closed: its Undo goes on in a toast, which does not take focus.
    const toastUndo = await waitFor(() => within(document.querySelector<HTMLElement>(".toast-viewport")!).getByRole("button", { name: "Undo" }));
    expect(document.activeElement).not.toBe(toastUndo);
    const box = await waitFor(async () => {
      const found = await editorBox();
      paragraph(found, "Kept in history.");
      return found;
    });
    box.focus();
    caretAtEnd(paragraph(box, "Kept in history."));
    await app.user.keyboard(" An edit since.");
    await waitFor(() => expect(box.textContent).toContain("An edit since."));
    await app.user.click(toastUndo);
    await waitFor(async () => expect(await exists("Gone.md")).toBe(false));
    const kept = history.versions.filter((v) => v.path === "Gone.md");
    // The whole sequence, so a failure shows whether the edit was saved late or twice (seen once on CI, 2026-12-16).
    expect(kept.map((v) => v.by.kind)).toEqual(["restore", "beforeUndo"]);
    expect(kept.at(-1)!.text).toContain("Kept in history. An edit since.");
    expect(history.deletedPages[0]).toMatchObject({ path: "Gone.md", deletedBy: { kind: "restore", undo: true } });
  });

  it("names a second taken copy <name> (restored 2), Thai names too", () => {
    const restoredName = (name: string, n: number) => (n === 1 ? `${name} (restored)` : `${name} (restored ${n})`);
    const taken: Taken = { files: new Set(["บันทึก.md", "บันทึก (restored).md", "old/a.md"]), folders: new Map([["old", "Old"]]) };
    const thai = placeOf("บันทึก.md", taken, restoredName);
    expect([thai.folderGone, plannedPath(thai.candidates, taken)]).toEqual([false, "บันทึก (restored 2).md"]);
    // The folder as it is on disk, matched without case; a file taken under another case is taken.
    const a = placeOf("OLD/A.md", taken, restoredName);
    expect([a.folderGone, plannedPath(a.candidates, taken)]).toEqual([false, "Old/A (restored).md"]);
    expect(placeOf("Gone/B.md", taken, restoredName).folderGone).toBe(true);
    expect(plannedPath(placeOf("Gone/B.md", taken, restoredName).candidates, taken)).toBe("B.md");
  });

  it("offers Bring back only once the chosen page's own version text has loaded, and brings back that text", async () => {
    const read = history.read.bind(history);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    // The version of Taken.md (id 2) is slow to read, as a big page on a slow disk would be.
    history.read = async (version) => {
      if (version === 2) await held;
      return read(version);
    };
    const app = await start();
    const dialog = await openDeleted(app);
    await within(dialog).findByRole("region", { name: "The text of this version" });
    const bringBack = () => bringBackButton(dialog);
    expect(bringBack().disabled).toBe(false);
    await app.user.click(options(dialog)[1]!);
    // Gone.md's text must neither show nor be written under Taken.md's name while Taken.md's version loads.
    await waitFor(() => expect(within(dialog).getAllByRole("radio")).toHaveLength(1));
    expect(bringBack().disabled).toBe(true);
    expect(within(dialog).queryByRole("region", { name: "The text of this version" })).toBeNull();
    release();
    await waitFor(() => expect(within(dialog).getByRole("region", { name: "The text of this version" }).textContent).toContain("the deleted one"));
    await waitFor(() => expect(bringBack().disabled).toBe(false));
    await app.user.click(bringBack());
    await waitFor(async () => expect(await readFile(join(root, "Taken (restored).md"), "utf8")).toBe("# Taken, the deleted one\n"));
  });

  it("offers Bring back only after the chosen version's own read worked, not with text read for it before", async () => {
    history.record("Old/Gone.md", "# Gone\n\nA later version.\n", { kind: "you" }); // version 4, newest
    const read = history.read.bind(history);
    let gate: Promise<void> = Promise.resolve();
    let fail = false;
    history.read = async (version) => {
      await gate;
      if (fail) throw Object.assign(new Error("disk"), { code: "EIO" });
      return read(version);
    };
    const app = await start();
    const dialog = await openDeleted(app);
    const bringBack = () => bringBackButton(dialog);
    await waitFor(() => expect(within(dialog).getAllByRole("radio")).toHaveLength(2));
    await app.user.click(within(dialog).getAllByRole("radio")[1]!);
    await waitFor(() => expect(within(dialog).getByRole("region", { name: "The text of this version" }).textContent).toContain("Kept in history."));
    // The newest again, then the first again: this time its read waits, then fails.
    let release: () => void = () => undefined;
    gate = new Promise((r) => (release = r));
    await app.user.click(within(dialog).getAllByRole("radio")[0]!);
    fail = true;
    await app.user.click(within(dialog).getAllByRole("radio")[1]!);
    expect(bringBack().disabled).toBe(true);
    release();
    await waitFor(() => expect(within(dialog).queryByRole("region", { name: "The text of this version" })).toBeNull());
    expect(bringBack().disabled).toBe(true);
  });
});

it("does not trash an unrelated page created at the restored page's former path", async () => {
  const app = await start();
  const dialog = await openDeleted(app);
  await within(dialog).findByRole("region", { name: "The text of this version" });
  await app.user.click(bringBackButton(dialog));
  await within(dialog).findByRole("button", { name: "Open “Gone”" });
  await app.user.keyboard("{Escape}");
  const toastUndo = await waitFor(() => within(document.querySelector<HTMLElement>(".toast-viewport")!).getByRole("button", { name: "Undo" }));
  await rename(join(root, "Gone.md"), join(root, "Moved.md"));
  await writeFile(join(root, "Gone.md"), "# Entirely unrelated page\n");
  await app.user.click(toastUndo);
  await screen.findByText("It was moved or replaced, so nothing was undone.");
  expect(await readFile(join(root, "Gone.md"), "utf8")).toBe("# Entirely unrelated page\n");
  expect(await readFile(join(root, "Moved.md"), "utf8")).toBe(GONE);
});
