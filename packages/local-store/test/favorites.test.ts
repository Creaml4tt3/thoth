import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isStableId } from "@thoth/domain";
import {
  FAVORITES_PATH,
  FavoritesFullError,
  favoritePage,
  FOLDER_FAVORITES_PATH,
  forgetFolderFavorites,
  MAX_FAVORITES,
  MAX_FOLDER_FAVORITES,
  movedFolders,
  readFavorites,
  readFolderFavorites,
  recordPath,
  renameFolderFavorites,
  updateFavorites,
  updateFolderFavorites,
  type Vault,
} from "../src/index.ts";
import { openNodeVault } from "../src/node/index.ts";

let root: string;
let vault: Vault;

async function put(path: string, content: string) {
  await mkdir(join(root, path, ".."), { recursive: true });
  await writeFile(join(root, path), content);
}
/** A page's stable id: starring adopts it (ADR-0003), which writes `thoth_id` into its frontmatter. */
const idOf = (path: string) => vault.adoptPage(path);
const pathOf = async (id: string) => (await vault.listPages()).find((p) => p.id === id)?.path;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "thoth-favorites-"));
  await put("Notes/A.md", "# A\n");
  await put("Notes/B.md", "# B\n");
  await put("C.md", "# C\n");
  ({ vault } = await openNodeVault(root));
});

afterEach(async () => {
  await vault.close();
  await rm(root, { recursive: true, force: true });
});

const add = (id: string) => (pages: readonly string[]) => (pages.includes(id) ? [...pages] : [...pages, id]);

describe("Private Space favorites (.thoth/favorites.json, ADR-0027)", () => {
  it("is empty with no file, and a broken or unknown file reads as empty (never an error)", async () => {
    expect((await readFavorites(vault)).pages).toEqual([]);
    for (const bad of ["{ nope", JSON.stringify({ version: 2, pages: [] }), JSON.stringify({ version: 1, pages: "x" })]) {
      await put(FAVORITES_PATH, bad);
      expect((await readFavorites(vault)).pages).toEqual([]);
    }
  });

  it("is a versioned record next to the tree order, by stable page id, in the order given", async () => {
    expect(recordPath(FAVORITES_PATH)).toBe(".thoth/favorites.json");
    const a = await idOf("Notes/A.md");
    const c = await idOf("C.md");
    await updateFavorites(vault, add(c));
    await updateFavorites(vault, add(a));
    expect((await readFavorites(vault)).pages).toEqual([c, a]);
    expect(JSON.parse(await readFile(join(root, FAVORITES_PATH), "utf8"))).toEqual({ version: 1, pages: [c, a] });
    // A broken file is replaced by the next change, not kept around.
    await put(FAVORITES_PATH, "{ nope");
    expect(await updateFavorites(vault, add(a))).toEqual([a]);
  });

  it("starring a page gives it a stable id in its frontmatter (ADR-0003) and adds that id once", async () => {
    const id = await favoritePage(vault, "Notes/B.md");
    expect(isStableId(id)).toBe(true);
    expect(await readFile(join(root, "Notes/B.md"), "utf8")).toBe(`---\nthoth_id: ${id}\n---\n# B\n`);
    expect(await favoritePage(vault, "Notes/B.md")).toBe(id);
    expect((await readFavorites(vault)).pages).toEqual([id]);
  });

  it("keeps only stable ids: a path or a provisional id in the file is ignored", async () => {
    const a = await idOf("Notes/A.md");
    await put(FAVORITES_PATH, JSON.stringify({ version: 1, pages: ["Notes/B.md", a, "p:abc"] }));
    expect((await readFavorites(vault)).pages).toEqual([a]);
  });

  it("follows a page renamed or moved in the app, or outside it: the id is in the page, so the favorite follows", async () => {
    const a = await idOf("Notes/A.md");
    await updateFavorites(vault, add(a));
    await vault.move("Notes/A.md", "Notes/Alpha.md");
    await vault.move("Notes/Alpha.md", "Archive/Alpha.md");
    expect((await readFavorites(vault)).pages).toEqual([a]);
    expect(await pathOf(a)).toBe("Archive/Alpha.md");
    // Moved by another app: the index finds the same id at the new path.
    await mkdir(join(root, "Elsewhere"), { recursive: true });
    await writeFile(join(root, "Elsewhere/Alpha.md"), await readFile(join(root, "Archive/Alpha.md")));
    await rm(join(root, "Archive/Alpha.md"));
    await vault.reconcile();
    expect(await pathOf(a)).toBe("Elsewhere/Alpha.md");
  });

  it("drops ids that are not pages any more when it next writes, and keeps the others in order", async () => {
    const a = await idOf("Notes/A.md");
    const b = await idOf("Notes/B.md");
    await updateFavorites(vault, (p) => [...p, a, "0190a3b0-0000-7000-8000-000000000000", b]);
    expect(await updateFavorites(vault, (p) => p, { keep: new Set([a, b]) })).toEqual([a, b]);
  });

  it("writes with compare-and-swap: a change made in between (another window) is not lost, the change is retried on it", async () => {
    const a = await idOf("Notes/A.md");
    const b = await idOf("Notes/B.md");
    let raced = false;
    const result = await updateFavorites(vault, async (pages) => {
      if (!raced) {
        raced = true;
        // Another window writes between this read and this write.
        await put(FAVORITES_PATH, JSON.stringify({ version: 1, pages: [b] }));
      }
      return [...pages, a];
    });
    expect(result).toEqual([b, a]);
    expect((await readFavorites(vault)).pages).toEqual([b, a]);
  });

  it("gives up after a few conflicts in a row rather than looping", async () => {
    let n = 0;
    await expect(
      updateFavorites(vault, async (pages) => {
        n++;
        await put(FAVORITES_PATH, JSON.stringify({ version: 1, pages: [`0190a3b0-0000-7000-8000-00000000000${n}`] }));
        return [...pages, "x"];
      }),
    ).rejects.toThrow(/changed/);
    expect(n).toBe(4);
  });
});

describe("Private Space folder favorites (.thoth/folder-favorites.json, ADR-0027 amendment)", () => {
  const star = (path: string) => (folders: readonly string[]) => [...folders, path];

  it("is its own record, by vault path in the order given; a bad entry drops only itself", async () => {
    expect(recordPath(FOLDER_FAVORITES_PATH)).toBe(".thoth/folder-favorites.json");
    expect((await readFolderFavorites(vault)).folders).toEqual([]);
    await updateFolderFavorites(vault, star("Notes"));
    await updateFolderFavorites(vault, star("Notes/Deep"));
    expect(JSON.parse(await readFile(join(root, FOLDER_FAVORITES_PATH), "utf8"))).toEqual({ version: 1, folders: ["Notes", "Notes/Deep"] });
    await put(FOLDER_FAVORITES_PATH, JSON.stringify({ version: 1, folders: ["Notes", "../out", ".thoth/x", 7, "", "Notes", "a//b", "Work"] }));
    expect((await readFolderFavorites(vault)).folders).toEqual(["Notes", "Work"]);
  });

  it("survives an older Thoth that rewrites favorites.json from version and pages", async () => {
    await updateFolderFavorites(vault, star("Notes"));
    const a = await idOf("Notes/A.md");
    // What an older writer does: rebuild the page record from scratch.
    await put(FAVORITES_PATH, JSON.stringify({ version: 1, pages: [a] }));
    expect((await readFolderFavorites(vault)).folders).toEqual(["Notes"]);
  });

  it("refuses the 201st folder without writing, and the 201st page the same way", async () => {
    const many = Array.from({ length: MAX_FOLDER_FAVORITES }, (_, i) => `F${i}`);
    await updateFolderFavorites(vault, () => many);
    const before = await readFile(join(root, FOLDER_FAVORITES_PATH), "utf8");
    await expect(updateFolderFavorites(vault, star("One more"))).rejects.toBeInstanceOf(FavoritesFullError);
    expect(await readFile(join(root, FOLDER_FAVORITES_PATH), "utf8")).toBe(before);
    // Removing still works at the cap.
    expect(await updateFolderFavorites(vault, (f) => f.slice(1))).toHaveLength(MAX_FOLDER_FAVORITES - 1);

    const ids = Array.from({ length: MAX_FAVORITES }, (_, i) => `01936f6e-0000-7000-8000-${String(i).padStart(12, "0")}`);
    await updateFavorites(vault, () => ids);
    await expect(updateFavorites(vault, (p) => [...p, "01936f6e-0000-7000-8000-999999999999"])).rejects.toBeInstanceOf(FavoritesFullError);
    // Starring a page refuses before the page is touched: no thoth_id is written into it.
    const pageBefore = await readFile(join(root, "C.md"), "utf8");
    const favoritesBefore = await readFile(join(root, FAVORITES_PATH), "utf8");
    await expect(favoritePage(vault, "C.md")).rejects.toBeInstanceOf(FavoritesFullError);
    expect(await readFile(join(root, "C.md"), "utf8")).toBe(pageBefore);
    expect(await readFile(join(root, FAVORITES_PATH), "utf8")).toBe(favoritesBefore);
  });

  it("keeps fields it does not know on write, and long paths after a move", async () => {
    await put(FOLDER_FAVORITES_PATH, JSON.stringify({ version: 1, folders: ["A", "B"], later: { x: 1 } }));
    await updateFolderFavorites(vault, (f) => [...f].reverse());
    expect(JSON.parse(await readFile(join(root, FOLDER_FAVORITES_PATH), "utf8"))).toEqual({ version: 1, folders: ["B", "A"], later: { x: 1 } });
    const deep = Array.from({ length: 120 }, () => "folder-name").join("/");
    await renameFolderFavorites(vault, [{ from: "A", to: `${deep}/A` }]);
    expect((await readFolderFavorites(vault)).folders).toEqual(["B", `${deep}/A`]);
  });

  it("follows renames and moves made in the app, folders inside included, case-only too", async () => {
    await updateFolderFavorites(vault, () => ["Notes", "Notes/Deep", "Notesy", "Work"]);
    await renameFolderFavorites(vault, [{ from: "Notes", to: "Archive/Notes" }]);
    expect((await readFolderFavorites(vault)).folders).toEqual(["Archive/Notes", "Archive/Notes/Deep", "Notesy", "Work"]);
    await renameFolderFavorites(vault, [{ from: "Work", to: "work" }]);
    expect((await readFolderFavorites(vault)).folders).toEqual(["Archive/Notes", "Archive/Notes/Deep", "Notesy", "work"]);
    expect(movedFolders(["A/B"], [{ from: "A/B/C", to: "X" }])).toEqual(["A/B"]);
  });

  it("forgets a deleted folder and those inside it, nothing else", async () => {
    await updateFolderFavorites(vault, () => ["Notes", "Notes/Deep", "Notesy"]);
    await forgetFolderFavorites(vault, ["Notes"]);
    expect((await readFolderFavorites(vault)).folders).toEqual(["Notesy"]);
  });

  it("keeps another window's star made between the read and the write", async () => {
    await updateFolderFavorites(vault, star("Notes"));
    await updateFolderFavorites(vault, star("Work"));
    const other = { readRecordText: vault.readRecordText.bind(vault), writeRecordIfUnchanged: vault.writeRecordIfUnchanged.bind(vault) };
    let once = true;
    const racing = {
      ...other,
      readRecordText: async (p: string) => {
        const read = await other.readRecordText(p);
        if (once) {
          once = false;
          await updateFolderFavorites(vault, star("Elsewhere"));
        }
        return read;
      },
    };
    await renameFolderFavorites(racing, [{ from: "Notes", to: "Old notes" }]);
    expect((await readFolderFavorites(vault)).folders).toEqual(["Old notes", "Work", "Elsewhere"]);
  });
});
