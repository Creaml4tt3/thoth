// @vitest-environment jsdom
// Rename in place (F2, the row menu) and New folder in the Private Space tree (ADR-0016 rules 3 and 4, Phase 3b follow-up).
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorView } from "@codemirror/view";
import { ConflictError, Vault } from "@thoth/local-store";
import { setDefaultEditorMode } from "@thoth/app-ui/editor/mode.ts";
import { fireEvent } from "@testing-library/react";
import { cleanup, openApp, screen, waitFor, within, type Harness } from "./support/render.tsx";
import { tempDirs } from "./support/node-platform.ts";
import { seed } from "./support/fixtures.ts";
import { WELCOME_RECORD } from "../src/features/onboarding/welcome.ts";
import { th } from "../src/strings/index.ts";
import { th as sharedTh } from "@thoth/app-ui/strings/index.ts";

const dirs = tempDirs();
let root: string;

// Alpha: a title that is only a heading equal to the file name; links out and a Markdown link into Docs.
const ALPHA = "# Alpha\n\nSee [the beta](Beta.md), [[Gamma]] and [notes](Docs/Notes.md).\n";
// Beta: frontmatter `title:` equal to the file name, another key, a heading, and a link back.
const BETA = "---\ntitle: Beta\nowner: ada\n---\n# Beta\n\nLinks back to [[Alpha]].\n";
// Gamma: a title and a heading that are not the file name: the text must never change.
const GAMMA = "---\ntitle: A custom title\n---\n# Gamma heading\n\nSee [[Beta]].\n";
// Delta: no title at all; the file name is the title.
const DELTA = "Just text, no heading.\n";
const NOTES = "# Notes\n\nBack to [alpha](../Alpha.md).\n";
const ORDER = { version: 1, folders: { "": ["Docs", "Gamma.md", "Alpha.md", "Beta.md", "Delta.md"], Docs: ["Deep", "Notes.md"] } };

beforeEach(async () => {
  localStorage.clear();
  root = await dirs.dir();
  await seed(root, {
    "Alpha.md": ALPHA,
    "Beta.md": BETA,
    "Gamma.md": GAMMA,
    "Delta.md": DELTA,
    "Docs/Notes.md": NOTES,
    "Docs/Deep/Inner.md": "# Inner\n",
    ".thoth/order.json": JSON.stringify(ORDER),
  });
});
afterEach(async () => {
  vi.restoreAllMocks();
  setDefaultEditorMode("blocks");
  localStorage.removeItem("thoth.desktop.lang");
  cleanup();
  await dirs.cleanup();
});

const tabNames = () => screen.queryAllByRole("tab").map((t) => t.textContent);
const current = () => screen.queryAllByRole("tab").find((t) => t.getAttribute("aria-selected") === "true")?.textContent;
const treeEl = (name = "Pages in this Private Space") => screen.findByRole("tree", { name });
const rows = async () => within(await treeEl()).getAllByRole("treeitem").map((r) => r.textContent);
const rowEl = async (name: string) => within(await treeEl()).findByRole("treeitem", { name });
/** The inline rename field, if one is open (the page editor is a textbox too). */
const fieldNow = () => document.querySelector<HTMLInputElement>("input.tree-rename");
const exists = (path: string) => stat(join(root, path)).then(() => true, () => false);
const read = (path: string) => readFile(join(root, path), "utf8");
const order = async () => JSON.parse(await read(".thoth/order.json")) as { folders: Record<string, string[]> };

async function start(options: { rowsReady?: string } = {}): Promise<Harness> {
  const app = await openApp(root);
  await waitFor(() => expect(current()).toBe("Alpha"));
  await within(await treeEl()).findByRole("treeitem", { name: options.rowsReady ?? "Docs" });
  return app;
}

/** F2 on the row, then the field. */
async function rename(app: Harness, row: string, label = row) {
  (await rowEl(row)).focus();
  await app.user.keyboard("{F2}");
  return (await screen.findByRole("textbox", { name: `Rename ${label}` })) as HTMLInputElement;
}

describe("rename a page with F2", () => {
  it("a rename still being saved leaves the next row's field, its text and its focus alone", async () => {
    const app = await start();
    let go!: () => void;
    const wait = new Promise<void>((resolve) => (go = resolve));
    const move = Vault.prototype.move;
    vi.spyOn(Vault.prototype, "move").mockImplementationOnce(async function (this: Vault, ...args) {
      await wait;
      return move.apply(this, args);
    });
    const first = await rename(app, "Beta");
    await app.user.clear(first);
    await app.user.type(first, "Second{Enter}");
    const next = await rename(app, "Delta");
    await app.user.keyboard("Draft");
    go();
    await waitFor(async () => expect(await exists("Second.md")).toBe(true));
    await rowEl("Second");
    await new Promise((r) => setTimeout(r, 100));
    expect(fieldNow()).toBe(next);
    expect(next.value).toBe("Draft");
    expect(document.activeElement).toBe(next);
  });

  it("a page whose rename waits for another one still takes changes, and they move with it", async () => {
    setDefaultEditorMode("plain");
    const app = await start();
    // No links in it: the other rename leaves its text alone.
    await app.user.click(await rowEl("Delta"));
    await waitFor(() => expect(current()).toBe("Delta"));
    const view = await waitFor(() => EditorView.findFromDOM(document.querySelector<HTMLElement>(".cm-editor")!) ?? Promise.reject(new Error("no editor")));
    let go!: () => void;
    const wait = new Promise<void>((resolve) => (go = resolve));
    const move = Vault.prototype.move;
    vi.spyOn(Vault.prototype, "move").mockImplementationOnce(async function (this: Vault, ...args) {
      await wait;
      return move.apply(this, args);
    });
    const first = await rename(app, "Beta");
    await app.user.clear(first);
    await app.user.type(first, "Second{Enter}");
    const second = await rename(app, "Delta");
    await app.user.clear(second);
    await app.user.type(second, "Later{Enter}");
    await new Promise((r) => setTimeout(r, 50));
    view.dispatch({ changes: { from: view.state.doc.length, insert: "typed while waiting" }, userEvent: "input.type" });
    expect(view.state.doc.toString()).toContain("typed while waiting");
    go();
    await waitFor(async () => expect(await exists("Later.md")).toBe(true));
    expect(await readFile(join(root, "Later.md"), "utf8")).toContain("typed while waiting");
  });

  /** Opens the page in Plain and gives its editor. */
  const plain = async (app: Harness, row: string) => {
    await app.user.click(await rowEl(row));
    await waitFor(() => expect(current()).toBe(row));
    return waitFor(() => {
      const view = EditorView.findFromDOM(document.querySelector<HTMLElement>(".cm-editor")!);
      if (!view || view.state.doc.length === 0) throw new Error("no text yet");
      return view;
    });
  };
  /** Holds the next write of a page. */
  const holdWrite = () => {
    let go!: () => void;
    const wait = new Promise<void>((resolve) => (go = resolve));
    const write = Vault.prototype.writePage;
    vi.spyOn(Vault.prototype, "writePage").mockImplementationOnce(async function (this: Vault, ...args) {
      await wait;
      return write.apply(this, args);
    });
    return go;
  };
  const end = (view: EditorView, insert: string) => view.dispatch({ changes: { from: view.state.doc.length, insert }, selection: { anchor: view.state.doc.length + insert.length }, userEvent: "input.type" });

  it("a refused rename never drops what is typed, and its slow save holds up nothing else in the tree", async () => {
    setDefaultEditorMode("plain");
    const app = await start();
    const view = await plain(app, "Delta");
    const go = holdWrite();
    end(view, "one ");
    const field = await rename(app, "Delta");
    await app.user.clear(field);
    await app.user.type(field, "Beta{Enter}");
    await new Promise((r) => setTimeout(r, 50));
    end(view, "two");
    expect(view.state.doc.toString()).toContain("one two");
    await app.user.keyboard("{Control>}{Shift>}n{/Shift}{/Control}");
    await waitFor(async () => expect(await exists("Untitled folder")).toBe(true));
    go();
    await waitFor(async () => expect(await readFile(join(root, "Delta.md"), "utf8")).toContain("one"));
    await app.user.click(await rowEl("Beta"));
    await waitFor(async () => expect(await readFile(join(root, "Delta.md"), "utf8")).toContain("one two"));
    expect(await readFile(join(root, "Beta.md"), "utf8")).toBe(BETA);
  });

  it("typed while a rename or a move gets ready, right before the file moves: it goes with the page", async () => {
    setDefaultEditorMode("plain");
    const app = await start();
    const view = await plain(app, "Delta");
    const move = Vault.prototype.move;
    const typed: string[] = [];
    vi.spyOn(Vault.prototype, "move").mockImplementationOnce(function (this: Vault, from, to, options) {
      const before = () => {
        end(view, "typed late");
        typed.push(view.state.doc.toString());
        options!.before!();
      };
      return move.call(this, from, to, { ...options, before });
    });
    const field = await rename(app, "Delta");
    await app.user.clear(field);
    await app.user.type(field, "Later{Enter}");
    await waitFor(async () => expect(await exists("Later.md")).toBe(true));
    expect(typed).toEqual([expect.stringContaining("typed late")]);
    expect(await read("Later.md")).toContain("typed late");
    await waitFor(() => expect(EditorView.findFromDOM(document.querySelector<HTMLElement>(".cm-editor")!)!.state.doc.toString()).toContain("typed late"));
  });

  it("a page just left, whose last save still runs, is saved before it gets another name", async () => {
    setDefaultEditorMode("plain");
    const app = await start();
    const view = await plain(app, "Delta");
    let go = holdWrite();
    end(view, "one ");
    await app.user.click(await rowEl("Beta"));
    await new Promise((r) => setTimeout(r, 50));
    // Typed while the switch saves the page: the page writes it as it goes.
    end(view, "two");
    const first = go;
    go = holdWrite();
    first();
    await waitFor(() => expect(current()).toBe("Beta"));
    const field = await rename(app, "Delta");
    await app.user.clear(field);
    await app.user.type(field, "Later{Enter}");
    await new Promise((r) => setTimeout(r, 100));
    expect(await exists("Later.md")).toBe(false);
    go();
    await waitFor(async () => expect(await exists("Later.md")).toBe(true));
    expect(await read("Later.md")).toContain("one two");
  });

  it("a page just left that links to the renamed one keeps its last words, and its link follows", async () => {
    setDefaultEditorMode("plain");
    const app = await start();
    const view = await plain(app, "Beta");
    const first = holdWrite();
    end(view, "one ");
    await app.user.click(await rowEl("Alpha"));
    await new Promise((r) => setTimeout(r, 50));
    end(view, "two");
    const last = holdWrite();
    first();
    await waitFor(() => expect(current()).toBe("Alpha"));
    const field = await rename(app, "Alpha");
    await app.user.clear(field);
    await app.user.type(field, "Later{Enter}");
    await new Promise((r) => setTimeout(r, 200));
    last();
    await waitFor(async () => expect(await exists("Later.md")).toBe(true));
    await waitFor(async () => expect(await read("Beta.md")).toContain("[[Later]]"));
    expect(await read("Beta.md")).toContain("one two");
  });

  it("a page just left whose last save never ends is not renamed, and the next rename goes on", async () => {
    setDefaultEditorMode("plain");
    const app = await start();
    const view = await plain(app, "Delta");
    const first = holdWrite();
    end(view, "one ");
    await app.user.click(await rowEl("Beta"));
    await new Promise((r) => setTimeout(r, 50));
    end(view, "two");
    const last = holdWrite();
    first();
    await waitFor(() => expect(current()).toBe("Beta"));
    const stuck = await rename(app, "Delta");
    await app.user.clear(stuck);
    await app.user.type(stuck, "Never{Enter}");
    const field = await rename(app, "Beta");
    await app.user.clear(field);
    await app.user.type(field, "Later{Enter}");
    await waitFor(async () => expect(await exists("Later.md")).toBe(true), { timeout: 9000 });
    expect(await exists("Never.md")).toBe(false);
    last();
    await waitFor(async () => expect(await read("Delta.md")).toContain("one two"));
  });

  it("a page just left whose last save never ends does not hold up another page's rename", async () => {
    setDefaultEditorMode("plain");
    const app = await start();
    const view = await plain(app, "Delta");
    const first = holdWrite();
    end(view, "one ");
    await app.user.click(await rowEl("Beta"));
    await new Promise((r) => setTimeout(r, 50));
    end(view, "two");
    const last = holdWrite();
    first();
    await waitFor(() => expect(current()).toBe("Beta"));
    const field = await rename(app, "Beta");
    await app.user.clear(field);
    await app.user.type(field, "Later{Enter}");
    await waitFor(async () => expect(await exists("Later.md")).toBe(true));
    last();
    await waitFor(async () => expect(await read("Delta.md")).toContain("one two"));
  });

  it.each(["plain", "blocks"] as const)("a new page that takes the name of one that is gone does not take its caret (%s)", async (mode) => {
    setDefaultEditorMode(mode);
    const app = await start();
    await app.user.keyboard("{Control>}");
    await app.user.click(await rowEl("Delta"));
    await app.user.keyboard("{/Control}");
    await waitFor(() => expect(current()).toBe("Delta"));
    const surface = () => document.querySelector<HTMLElement>(mode === "plain" ? ".cm-content" : ".ProseMirror");
    await waitFor(() => expect(surface()?.textContent).toContain("Just text"));
    surface()!.focus();
    await app.user.keyboard("{Control>}w{/Control}");
    await waitFor(() => expect(tabNames()).toEqual(["Alpha"]));
    await app.user.keyboard("{Control>}n{/Control}");
    const field = (await screen.findByRole("textbox", { name: "Rename Untitled" })) as HTMLInputElement;
    await rm(join(root, "Delta.md"));
    app.platform.emit({ paths: ["Delta.md"] });
    await waitFor(async () => expect(await rows()).not.toContain("Delta"));
    await app.user.clear(field);
    let go!: () => void;
    const wait = new Promise<void>((resolve) => (go = resolve));
    const move = Vault.prototype.move;
    const moved = vi.spyOn(Vault.prototype, "move").mockImplementationOnce(async function (this: Vault, ...args) {
      await wait;
      return move.apply(this, args);
    });
    await app.user.type(field, "Delta{Enter}");
    await waitFor(() => expect(moved).toHaveBeenCalled());
    // A browser takes focus from a field that is disabled while it saves; jsdom leaves it there.
    const other = await rowEl("Alpha");
    other.focus();
    other.blur();
    expect(document.activeElement).toBe(document.body);
    go();
    await waitFor(() => expect(current()).toBe("Delta"));
    await waitFor(() => expect(document.activeElement).toBe(surface()));
    // On the empty line under the title.
    if (mode === "plain") {
      const { doc, selection } = EditorView.findFromDOM(document.querySelector<HTMLElement>(".cm-editor")!)!.state;
      expect([doc.lineAt(selection.main.head).text, selection.main.head]).toEqual(["", doc.length]);
    } else {
      const { selection } = (surface() as unknown as { editor: { state: { selection: { $head: { parent: { type: { name: string }; content: { size: number } } } } } } }).editor.state;
      expect([selection.$head.parent.type.name, selection.$head.parent.content.size]).toEqual(["paragraph", 0]);
    }
  });

  it.each(["plain", "blocks"] as const)("a page renamed while it is written in keeps the caret (%s)", async (mode) => {
    setDefaultEditorMode(mode);
    const app = await start();
    await waitFor(() => expect(current()).toBe("Alpha"));
    const surface = await waitFor(() => document.querySelector<HTMLElement>(mode === "plain" ? ".cm-content" : ".ProseMirror") ?? Promise.reject(new Error("no editor")));
    const hold = Vault.prototype.move;
    let go!: () => void;
    const wait = new Promise<void>((resolve) => (go = resolve));
    vi.spyOn(Vault.prototype, "move").mockImplementationOnce(async function (this: Vault, ...args) {
      await wait;
      return hold.apply(this, args);
    });
    const field = await rename(app, "Alpha");
    await app.user.clear(field);
    await app.user.type(field, "A much longer name{Enter}");
    const offset = () => {
      if (mode === "plain") {
        const { state } = EditorView.findFromDOM(document.querySelector<HTMLElement>(".cm-editor")!)!;
        return state.doc.length - state.selection.main.head;
      }
      const { state } = (document.querySelector(".ProseMirror") as unknown as { editor: { state: { doc: { content: { size: number } }; selection: { head: number } } } }).editor;
      return state.doc.content.size - state.selection.head;
    };
    if (mode === "plain") {
      const view = EditorView.findFromDOM(surface)!;
      view.dispatch({ selection: { anchor: view.state.doc.length - 5 } });
      view.focus();
    } else {
      const { editor } = surface as unknown as { editor: { state: { doc: { content: { size: number } } }; commands: { focus(at: number): void } } };
      editor.commands.focus(editor.state.doc.content.size - 5);
      surface.focus();
    }
    const at = offset();
    go();
    await waitFor(() => expect(current()).toBe("A much longer name"));
    await waitFor(() => expect(document.querySelector("[data-editor-mode]")!.contains(document.activeElement)).toBe(true));
    expect(document.contains(surface)).toBe(false);
    expect(offset()).toBe(at);
  });

  it("a caret on a line the rename leaves alone stays there, whatever changed above or below it", async () => {
    setDefaultEditorMode("plain");
    await writeFile(join(root, "Alpha.md"), "Opening words.\n\n# Alpha\n\nMiddle words.\n\nBack to [this](Alpha.md) page.\n");
    const app = await start();
    const view = () => waitFor(() => EditorView.findFromDOM(document.querySelector<HTMLElement>(".cm-editor")!) ?? Promise.reject(new Error("no editor")));
    for (const [i, words] of ["Opening", "Middle", "Back to ", "page"].entries()) {
      const before = await view();
      const at = before.state.doc.toString().indexOf(words) + words.length;
      before.dispatch({ selection: { anchor: at } });
      before.focus();
      const name = i % 2 ? "Alpha" : "A much longer name";
      const old = i % 2 ? "A much longer name" : "Alpha";
      const field = await rename(app, old);
      await app.user.clear(field);
      await app.user.type(field, `${name}{Enter}`);
      await waitFor(() => expect(current()).toBe(name));
      // The new editor has the page, and the rename is over: its field is gone, so F2 starts the next one.
      await waitFor(async () => expect((await view()).state.doc.toString()).toContain(`# ${name}`));
      await waitFor(() => expect(fieldNow()).toBeNull());
      const { state } = await view();
      expect(state.sliceDoc(0, state.selection.main.head).endsWith(words), `${words}: ${state.sliceDoc(0, state.selection.main.head)}`).toBe(true);
    }
  });

  it("Enter and Escape that belong to an input method neither save nor close", async () => {
    const app = await start();
    const field = await rename(app, "Beta");
    fireEvent.change(field, { target: { value: "ชื่อ" } });
    fireEvent.keyDown(field, { key: "Enter", isComposing: true });
    fireEvent.keyDown(field, { key: "Enter", keyCode: 229 });
    fireEvent.keyDown(field, { key: "Escape", isComposing: true });
    expect(fieldNow()).toBe(field);
    expect(field.disabled).toBe(false);
    await app.user.keyboard("{Enter}");
    await waitFor(async () => expect(await exists("ชื่อ.md")).toBe(true));
  });

  it("a folder renamed while its page is still being renamed: the tab ends on the page", async () => {
    const app = await start();
    await app.user.click(await rowEl("Docs"));
    await app.user.click(await rowEl("Notes"));
    await waitFor(() => expect(current()).toBe("Notes"));
    let go!: () => void;
    const wait = new Promise<void>((resolve) => (go = resolve));
    const read = Vault.prototype.readPage;
    // The file has moved, its title is not written yet.
    const held = vi.spyOn(Vault.prototype, "readPage").mockImplementation(async function (this: Vault, path) {
      if (path === "Docs/Words.md") await wait;
      return read.call(this, path);
    });
    const page = await rename(app, "Notes");
    await app.user.clear(page);
    await app.user.type(page, "Words{Enter}");
    await waitFor(async () => expect(await exists("Docs/Words.md")).toBe(true));
    const folder = await rename(app, "Docs");
    await app.user.clear(folder);
    await app.user.type(folder, "Papers{Enter}");
    await new Promise((r) => setTimeout(r, 100));
    go();
    await waitFor(async () => expect(await exists("Papers/Words.md")).toBe(true));
    held.mockRestore();
    await waitFor(() => expect(current()).toBe("Words"));
    await waitFor(() => expect(document.querySelector(".prose")?.textContent).toContain("Back to"));
  });

  it("edits the file name, moves the file, rewrites links, follows the title text, keeps the tab and the order entry", async () => {
    const app = await start();
    const field = await rename(app, "Alpha");
    expect(field.value).toBe("Alpha"); // the file name without .md
    expect(document.activeElement).toBe(field);
    await app.user.clear(field);
    await app.user.type(field, "Omega{Enter}");

    await waitFor(async () => expect(await exists("Omega.md")).toBe(true));
    expect(await exists("Alpha.md")).toBe(false);
    // The heading that said the old name says the new one; nothing else in the page changed.
    await waitFor(async () => expect(await read("Omega.md")).toBe("# Omega\n\nSee [the beta](Beta.md), [[Gamma]] and [notes](Docs/Notes.md).\n"));
    // Links to it follow (a wikilink and a relative Markdown link) in other pages, including a page inside a folder.
    await waitFor(async () => expect(await read("Beta.md")).toContain("[[Omega]]"));
    expect(await read("Docs/Notes.md")).toBe("# Notes\n\nBack to [alpha](../Omega.md).\n");
    // The tab follows, and so does the tree, with the entry in the same place in the order record.
    await waitFor(() => expect(tabNames()).toEqual(["Omega"]));
    await waitFor(async () => expect((await order()).folders[""]).toEqual(["Docs", "Gamma.md", "Omega.md", "Beta.md", "Delta.md"]));
    await waitFor(async () => expect(await rows()).toEqual(["Docs", "A custom title", "Omega", "Beta", "Delta"]));
    const renamed = await rowEl("Omega");
    expect(renamed.getAttribute("aria-current")).toBe("page");
    await waitFor(() => expect(document.activeElement).toBe(renamed));
    expect(fieldNow()).toBeNull();
    expect((await treeEl()).parentElement!.querySelector("[data-tree-said]")!.textContent).toBe("Renamed to Omega");
  });

  it("updates a frontmatter title equal to the old name too, keeping the other keys", async () => {
    const app = await start();
    const field = await rename(app, "Beta");
    await app.user.clear(field);
    await app.user.type(field, "Zeta{Enter}");
    await waitFor(async () => expect(await exists("Zeta.md")).toBe(true));
    await waitFor(async () => expect(await read("Zeta.md")).toBe("---\ntitle: Zeta\nowner: ada\n---\n# Zeta\n\nLinks back to [[Alpha]].\n"));
    expect(await read("Alpha.md")).toContain("[the beta](Zeta.md)");
    await waitFor(async () => expect((await order()).folders[""]).toEqual(["Docs", "Gamma.md", "Alpha.md", "Zeta.md", "Delta.md"]));
  });

  it("leaves a page whose title is not the old name byte for byte as it was, and a page with no title text", async () => {
    const app = await start();
    const gamma = await rename(app, "A custom title", "Gamma");
    expect(gamma.value).toBe("Gamma");
    await app.user.clear(gamma);
    await app.user.type(gamma, "Sigma{Enter}");
    await waitFor(async () => expect(await exists("Sigma.md")).toBe(true));
    expect(await read("Sigma.md")).toBe(GAMMA);
    await waitFor(() => expect(within(screen.getByRole("tree", { name: "Pages in this Private Space" })).queryByRole("textbox")).toBeNull());

    const delta = await rename(app, "Delta");
    await app.user.clear(delta);
    await app.user.type(delta, "Epsilon{Enter}");
    await waitFor(async () => expect(await exists("Epsilon.md")).toBe(true));
    expect(await read("Epsilon.md")).toBe(DELTA);
    // Its title is its file name, so the tree shows the new name.
    await waitFor(async () => expect(await rows()).toContain("Epsilon"));
    expect((await order()).folders[""]).toEqual(["Docs", "Sigma.md", "Alpha.md", "Beta.md", "Epsilon.md"]);
  });

  it("the row menu has Rename, which starts the same field", async () => {
    const app = await start();
    fireEvent.contextMenu(await rowEl("Beta"));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Open in new tabCtrl+Enter", "Add to Favorites", "Board from this page", "RenameF2", "Move up⌥⇧↑", "Move down⌥⇧↓", "Move to…", "DuplicateCtrl+Shift+D", "Duplicate structure only", "Duplicate to…", "Export as PDF…", "Share as image…", "Delete…"]);
    await app.user.click(within(menu).getByRole("menuitem", { name: /^Rename/ }));
    const field = (await screen.findByRole("textbox", { name: "Rename Beta" })) as HTMLInputElement;
    expect(field.value).toBe("Beta");
    await app.user.clear(field);
    await app.user.type(field, "Theta{Enter}");
    await waitFor(async () => expect(await exists("Theta.md")).toBe(true));
  });

  it("Escape cancels: nothing changes and focus returns to the row", async () => {
    const app = await start();
    const field = await rename(app, "Beta");
    await app.user.clear(field);
    await app.user.type(field, "Nope");
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(fieldNow()).toBeNull());
    expect(await read("Beta.md")).toBe(BETA);
    expect(await exists("Nope.md")).toBe(false);
    await waitFor(async () => expect(document.activeElement).toBe(await rowEl("Beta")));
  });

  it("keeps the field open with a message for a name that is not allowed, and changes nothing", async () => {
    const app = await start();
    const field = await rename(app, "Beta");
    const refuse = async (text: string, message: RegExp) => {
      await app.user.clear(field);
      if (text) await app.user.type(field, text.replaceAll("\\", "\\\\"));
      await app.user.keyboard("{Enter}");
      await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(message));
      expect(field.isConnected).toBe(true);
      expect(field.getAttribute("aria-invalid")).toBe("true");
      await waitFor(() => expect(document.activeElement).toBe(field));
    };
    await refuse("", /Give it a name/);
    await refuse("a/b", /cannot contain \//);
    await refuse("a\\b", /cannot contain \//);
    await refuse(".thoth", /reserved/);
    await refuse("a:b", /cannot contain :/);
    await refuse("what?", /cannot contain :/);
    await refuse("CON", /cannot contain :/);
    await refuse("name.", /cannot contain :/);
    await refuse("Gamma", /already there/);
    await refuse("gamma", /already there/); // letter case does not make a different name
    await refuse("DELTA", /already there/);
    await refuse("ก".repeat(100), /too long/); // 300 bytes: no volume takes it, though it is under the field's 200 characters
    // Editing the text clears the message; the page is as it was.
    await app.user.type(field, "!");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(await read("Beta.md")).toBe(BETA);
    expect((await readdir(root)).sort()).toEqual([".thoth", "Alpha.md", "Beta.md", "Delta.md", "Docs", "Gamma.md"]);
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(fieldNow()).toBeNull());
    expect(tabNames()).toEqual(["Alpha"]);
  });

  it("can change only the letter case of a name", async () => {
    const app = await start();
    const field = await rename(app, "Delta");
    await app.user.clear(field);
    await app.user.type(field, "DELTA{Enter}");
    await waitFor(async () => expect((await readdir(root)).includes("DELTA.md")).toBe(true));
    expect((await readdir(root)).includes("Delta.md")).toBe(false);
  });

  it("leaves the title alone and says so when the page changed since it was moved", async () => {
    const app = await start();
    const field = await rename(app, "Beta");
    await app.user.clear(field);
    await app.user.type(field, "Zeta");
    // The title is written with a compare-and-swap on the bytes just read; another program got there first.
    const write = vi.spyOn(Vault.prototype, "writePage").mockRejectedValueOnce(new ConflictError("Zeta.md", "old", "new"));
    await app.user.keyboard("{Enter}");
    expect((await screen.findByRole("alert")).textContent).toBe("Renamed to Zeta. The title inside the page was not updated because the page changed.");
    expect(write).toHaveBeenCalledTimes(1);
    expect(await read("Zeta.md")).toBe(BETA); // renamed, and the text was not written over
    expect(await exists("Beta.md")).toBe(false);
    expect(fieldNow()).toBeNull();
  });
});

describe("rename a folder with F2", () => {
  it("moves the directory, rewrites links to what is in it, and keeps the tabs on its pages and its order", async () => {
    const app = await start();
    // A page in the folder in the current tab, and Beta in a second tab.
    await app.user.click(await rowEl("Docs"));
    await app.user.click(await rowEl("Notes"));
    await waitFor(() => expect(current()).toBe("Notes"));
    await app.user.keyboard("{Control>}");
    await app.user.click(await rowEl("Beta"));
    await app.user.keyboard("{/Control}");
    await waitFor(() => expect(tabNames()).toEqual(["Notes", "Beta"]));

    const field = await rename(app, "Docs");
    expect(field.value).toBe("Docs");
    await app.user.clear(field);
    await app.user.type(field, "Papers{Enter}");

    await waitFor(async () => expect(await exists("Papers/Notes.md")).toBe(true));
    expect(await exists("Docs")).toBe(false);
    expect(await exists("Papers/Deep/Inner.md")).toBe(true);
    await waitFor(async () => expect(await read("Alpha.md")).toBe("# Alpha\n\nSee [the beta](Beta.md), [[Gamma]] and [notes](Papers/Notes.md).\n"));
    // Pages inside keep their relative links; the order of the folder's children moves with it, and its own place stays.
    expect(await read("Papers/Notes.md")).toBe(NOTES);
    await waitFor(async () => expect(await order()).toMatchObject({ folders: { "": ["Papers", "Gamma.md", "Alpha.md", "Beta.md", "Delta.md"], Papers: ["Deep", "Notes.md"] } }));
    expect((await order()).folders["Docs"]).toBeUndefined();
    // The tabs followed the rename (the one in the background was not closed for being "gone").
    await waitFor(() => expect(tabNames()).toEqual(["Notes", "Beta"]));
    expect(current()).toBe("Beta");
    await waitFor(async () => expect((await rowEl("Notes")).getAttribute("title")?.split("\n")[0]).toBe("Papers/Notes.md"));
    await app.user.click(screen.getAllByRole("tab")[0]!);
    await waitFor(() => expect(current()).toBe("Notes"));
    await waitFor(async () => expect((await rowEl("Notes")).getAttribute("aria-current")).toBe("page"));
    // The folder stays open under its new name.
    expect((await rowEl("Papers")).getAttribute("aria-expanded")).toBe("true");
  });

  it("refuses a folder name that is taken, and the names the vault does not scan", async () => {
    await mkdir(join(root, "Archive"));
    const app = await start();
    const field = await rename(app, "Docs");
    for (const [text, message] of [
      [".git", /reserved/],
      [".thoth", /reserved/],
      ["node_modules", /reserved/],
      ["archive", /already there/], // another folder, in a different letter case
    ] as const) {
      await app.user.clear(field);
      await app.user.type(field, text);
      await app.user.keyboard("{Enter}");
      await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(message));
    }
    // Only the letter case of its own name is free to change.
    await app.user.clear(field);
    await app.user.type(field, "docs{Enter}");
    await waitFor(async () => expect((await readdir(root)).includes("docs")).toBe(true));
    expect(await exists("docs/Notes.md")).toBe(true);
  });
});

describe("New folder", () => {
  /** The textbox the new folder is named in. */
  const naming = async (name: string) => (await screen.findByRole("textbox", { name: `Rename ${name}` })) as HTMLInputElement;

  // Cmd/Ctrl+Shift+N: the sidebar has no New folder button since spec 5.2 (the menus and ⌘K have it too).
  it("Cmd/Ctrl+Shift+N creates 'Untitled folder', 'Untitled folder 2'…, shows it and starts the rename", async () => {
    const app = await start();
    await app.user.keyboard("{Control>}{Shift>}N{/Shift}{/Control}");
    const first = await naming("Untitled folder");
    expect(first.value).toBe("Untitled folder");
    // Focus follows the field a frame later on a loaded machine.
    await waitFor(() => expect(document.activeElement).toBe(first));
    expect((await stat(join(root, "Untitled folder"))).isDirectory()).toBe(true);
    // Escape keeps the folder with its default name.
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(fieldNow()).toBeNull());
    expect(await rows()).toContain("Untitled folder");
    expect((await rowEl("Untitled folder")).getAttribute("title")).toBe("Folder · Empty");

    // The shortcut would now go into the focused folder; the Pages header's menu makes one at the top level.
    fireEvent.contextMenu(document.querySelector(".side-section[data-section='private'] > .sec")!);
    await app.user.click(within(await screen.findByRole("menu", { name: /^Section:/ })).getByRole("menuitem", { name: "New folder" }));
    const second = await naming("Untitled folder 2");
    expect((await stat(join(root, "Untitled folder 2"))).isDirectory()).toBe(true);
    await app.user.clear(second);
    await app.user.type(second, "Ideas{Enter}");
    await waitFor(async () => expect(await exists("Ideas")).toBe(true));
    expect(await exists("Untitled folder 2")).toBe(false);
    await waitFor(async () => expect(await rows()).toEqual(expect.arrayContaining(["Ideas", "Untitled folder"])));
    // Folders hold no content, so renaming one touches no page and records no order.
    expect((await order()).folders[""]).toEqual(["Docs", "Gamma.md", "Alpha.md", "Beta.md", "Delta.md"]);
  });

  it("'New folder inside' in a folder's menu creates it in that folder, opens the folder and starts the rename", async () => {
    const app = await start();
    fireEvent.contextMenu(await rowEl("Docs"));
    const menu = await screen.findByRole("menu", { name: "Actions for Docs" });
    expect(within(menu).getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Add to Favorites", "RenameF2", "New page inside", "New page from template…", "New folder inside", "Color…", "Move up⌥⇧↑", "Move down⌥⇧↓", "Move to…", "DuplicateCtrl+Shift+D", "Duplicate structure only", "Duplicate to…", "Delete…"]);
    await app.user.click(within(menu).getByRole("menuitem", { name: "New folder inside" }));
    const field = await naming("Untitled folder");
    expect((await stat(join(root, "Docs/Untitled folder"))).isDirectory()).toBe(true);
    expect((await rowEl("Docs")).getAttribute("aria-expanded")).toBe("true");
    expect((await rowEl("Untitled folder")).getAttribute("aria-level")).toBe("2");
    await app.user.clear(field);
    await app.user.type(field, "Drafts{Enter}");
    await waitFor(async () => expect(await exists("Docs/Drafts")).toBe(true));
    // Nested: a folder inside the new one (once the field has closed and the row is a row again).
    await waitFor(() => expect(fieldNow()).toBeNull());
    fireEvent.contextMenu(await rowEl("Drafts"));
    await app.user.click(await screen.findByRole("menuitem", { name: "New folder inside" }));
    await naming("Untitled folder");
    expect(await exists("Docs/Drafts/Untitled folder")).toBe(true);
  });

  it("the menu of the empty area creates one at the top level", async () => {
    const app = await start();
    const area = (await treeEl()).parentElement!;
    expect(area.className).toContain("private-tree");
    fireEvent.contextMenu(area);
    const menu = await screen.findByRole("menu", { name: "Pages in this Private Space" });
    expect(within(menu).getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["New page", "New page from template…", "New folder"]);
    await app.user.click(within(menu).getByRole("menuitem", { name: "New folder" }));
    await naming("Untitled folder");
    expect(await exists("Untitled folder")).toBe(true);
  });

  it("Ctrl/Cmd+Shift+N creates it in the folder the tree has focus in (the page's folder for a page), else in the folder last clicked, else at the top level", async () => {
    const app = await start();
    const chord = "{Control>}{Shift>}n{/Shift}{/Control}";
    (await rowEl("Docs")).focus();
    await app.user.keyboard(chord);
    await naming("Untitled folder");
    expect(await exists("Docs/Untitled folder")).toBe(true);
    await app.user.keyboard("{Escape}");

    await app.user.click(await rowEl("Notes"));
    (await rowEl("Notes")).focus();
    await app.user.keyboard(chord);
    await naming("Untitled folder 2");
    expect(await exists("Docs/Untitled folder 2")).toBe(true); // next to Notes.md, in Docs
    await app.user.keyboard("{Escape}");

    // Focus elsewhere: the folder last clicked (Notes is in Docs) still takes it.
    (document.activeElement as HTMLElement | null)?.blur();
    await app.user.keyboard(chord);
    await naming("Untitled folder 3");
    expect(await exists("Docs/Untitled folder 3")).toBe(true);
    await app.user.keyboard("{Escape}");

    // A click beside the rows: the top level again.
    await app.user.click(document.querySelector(".private-tree")!);
    (document.activeElement as HTMLElement | null)?.blur();
    await app.user.keyboard(chord);
    await naming("Untitled folder");
    expect(await exists("Untitled folder")).toBe(true);
  });

  it("'> New folder' in the command palette creates one and starts the rename", async () => {
    const app = await start();
    await app.user.keyboard("{Control>}k{/Control}");
    await screen.findByRole("dialog", { name: "Search" });
    await app.user.keyboard("> new folder");
    const options = within(screen.getByRole("dialog", { name: "Search" })).getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual([expect.stringContaining("New folder")]);
    expect(options[0]).toContain("Ctrl+Shift+N");
    await app.user.keyboard("{Enter}");
    await naming("Untitled folder");
    expect(await exists("Untitled folder")).toBe(true);
  });

  it("works in an empty Private Space, where the tree has no rows yet", async () => {
    root = await dirs.dir();
    await seed(root, { [WELCOME_RECORD]: '{ "version": 1 }\n' }); // its Welcome pages (ADR-0032) were deleted
    const app = await openApp(root);
    await app.user.click(await screen.findByRole("button", { name: /start writing/i })); // an empty folder
    await screen.findByText("No pages yet.");
    await app.user.keyboard("{Control>}{Shift>}N{/Shift}{/Control}");
    await naming("Untitled folder");
    expect(await exists("Untitled folder")).toBe(true);
    expect(screen.queryByText("No pages yet.")).toBeNull();
  });
});

describe("in Thai", () => {
  it("names the default folder, numbers it, and shows the menus and messages in Thai", async () => {
    localStorage.setItem("thoth.desktop.lang", "th");
    const app = await openApp(root);
    const tree = await screen.findByRole("tree", { name: th.shell.pagesInSpace });
    await within(tree).findByRole("treeitem", { name: "Docs" });
    await app.user.keyboard("{Control>}{Shift>}N{/Shift}{/Control}");
    await screen.findByRole("textbox", { name: sharedTh.tree.renameLabel(th.shell.untitledFolder) });
    expect(await exists(th.shell.untitledFolder)).toBe(true);
    await app.user.keyboard("{Escape}");
    fireEvent.contextMenu(document.querySelector(".side-section[data-section='private'] > .sec")!);
    await app.user.click(within(await screen.findByRole("menu", { name: th.shell.sectionMenu(th.shell.pages) })).getByRole("menuitem", { name: sharedTh.tree.newFolder }));
    const second = await screen.findByRole("textbox", { name: sharedTh.tree.renameLabel(`${th.shell.untitledFolder} 2`) });
    expect(await exists(`${th.shell.untitledFolder} 2`)).toBe(true);
    // A refused name is explained in Thai.
    await app.user.clear(second);
    await app.user.type(second, "a:b{Enter}");
    expect((await screen.findByRole("alert")).textContent).toBe(sharedTh.tree.nameProblem.invalid);
    await app.user.keyboard("{Escape}");

    fireEvent.contextMenu(within(tree).getByRole("treeitem", { name: "Docs" }));
    const menu = await screen.findByRole("menu", { name: sharedTh.tree.menuLabel("Docs") });
    expect(within(menu).getAllByRole("menuitem").map((m) => m.textContent)).toEqual([sharedTh.favorites.add, `${sharedTh.tree.rename}F2`, sharedTh.tree.newPageInside, sharedTh.tree.newPageFromTemplate, sharedTh.tree.newFolderInside, sharedTh.tree.color, `${sharedTh.tree.moveUp}⌥⇧↑`, `${sharedTh.tree.moveDown}⌥⇧↓`, sharedTh.tree.moveTo, `${sharedTh.tree.duplicate}Ctrl+Shift+D`, sharedTh.tree.duplicateStructure, sharedTh.tree.duplicateTo, sharedTh.tree.delete]);
  });
});
