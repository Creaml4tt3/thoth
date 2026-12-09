// @vitest-environment jsdom
// Deleted pages (ADR-0059): Private Space pages deleted or moved away that still have versions; Bring back writes the
// chosen version as a new file at its old path, or `<name> 2.md`, making a missing folder, and opens it.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, editorBox, openApp, screen, waitFor, within, type Harness } from "./support/render.tsx";
import { createNodePlatform, tempDirs } from "./support/node-platform.ts";
import { ALPHA, seed } from "./support/fixtures.ts";
import { FakeHistory } from "./support/history.ts";

const dirs = tempDirs();
let root: string;
let history: FakeHistory;
const GONE = "---\nthoth_id: 01J0000000000000000000GONE\n---\n# Gone\n\nKept in history.\n";

beforeEach(async () => {
  localStorage.clear();
  root = await dirs.dir();
  await seed(root, { "Alpha.md": ALPHA, "Taken.md": "# Someone else\n" });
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

describe("Deleted pages", () => {
  it("lists deleted pages newest first, says which went outside Thoth, and filters", async () => {
    const app = await start();
    const dialog = await openDeleted(app);
    await waitFor(() => expect(options(dialog)).toHaveLength(3));
    expect(options(dialog)[0]!.textContent).toContain("Old/Gone.md");
    expect(options(dialog)[0]!.textContent).toContain("outside Thoth");
    expect(options(dialog)[1]!.textContent).not.toContain("outside Thoth");
    expect(within(dialog).getByText("It may also be in the system Trash.")).toBeTruthy();
    await app.user.type(within(dialog).getByRole("searchbox", { name: "Filter deleted pages" }), "notes");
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

  it("brings a page back at its old path, making its folder, and opens it", async () => {
    const app = await start();
    const dialog = await openDeleted(app);
    await within(dialog).findByRole("region", { name: "The text of this version" });
    await app.user.click(within(dialog).getByRole("button", { name: "Bring back" }));
    await waitFor(async () => expect(await readFile(join(root, "Old/Gone.md"), "utf8")).toBe(GONE));
    expect(history.versions.at(-1)).toMatchObject({ path: "Old/Gone.md", by: { kind: "restore", from: 1 } });
    await waitFor(() => expect(screen.getAllByRole("tab").some((t) => (t.getAttribute("aria-label") ?? t.textContent)?.includes("Gone"))).toBe(true));
  });

  it("never writes over a file: a taken path gets <name> 2.md", async () => {
    const app = await start();
    const dialog = await openDeleted(app);
    await waitFor(() => expect(options(dialog)).toHaveLength(3));
    await app.user.click(options(dialog)[1]!);
    await waitFor(() => expect(within(dialog).getByRole("region", { name: "The text of this version" }).textContent).toContain("the deleted one"));
    await app.user.click(within(dialog).getByRole("button", { name: "Bring back" }));
    await waitFor(async () => expect(await readFile(join(root, "Taken 2.md"), "utf8")).toBe("# Taken, the deleted one\n"));
    expect(await readFile(join(root, "Taken.md"), "utf8")).toBe("# Someone else\n");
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
    const bringBack = () => within(dialog).getByRole("button", { name: "Bring back" }) as HTMLButtonElement;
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
    await waitFor(async () => expect(await readFile(join(root, "Taken 2.md"), "utf8")).toBe("# Taken, the deleted one\n"));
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
    const bringBack = () => within(dialog).getByRole("button", { name: "Bring back" }) as HTMLButtonElement;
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
