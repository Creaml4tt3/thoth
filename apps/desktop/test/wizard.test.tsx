// @vitest-environment jsdom
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listManifests, planImport, saveManifest } from "@thoth/importer-core";
import { ObsidianVaultImporter } from "@thoth/importer-obsidian/node";
import { NodeVaultFs, openNodeVault } from "@thoth/local-store/node";
import { snapshotTree } from "../../../tests/helpers/fs.ts";
import { cleanup, openApp, screen, waitFor, within, openSettingsAt, pastGuard, type Harness } from "./support/render.tsx";
import { createFakeWindows, createNodePlatform, tempDirs } from "./support/node-platform.ts";
import { createGate, nodeOpenImportSource } from "./support/import-source.ts";
import { seed } from "./support/fixtures.ts";
import { done, importButton, press, startImport, stepLine, toScan, toWhere } from "./support/wizard.ts";
import { th } from "../src/strings/index.ts";

const FIXTURE = resolve(import.meta.dirname, "../../../tests/fixtures/obsidian-vault");
const dirs = tempDirs();
let root: string;

beforeEach(async () => {
  root = await dirs.dir();
});
afterEach(async () => {
  vi.restoreAllMocks();
  cleanup();
  await dirs.cleanup();
});

const stat = (group: HTMLElement, label: string): number => {
  const span = within(group).getByText(label, { selector: "span" });
  return Number(span.previousElementSibling!.textContent);
};

/** Opens the wizard from Settings in a Private Space that already has a page (so no first-run screen). */
async function fromSettings(open = nodeOpenImportSource) {
  await seed(root, { "Existing.md": "# Existing\n" });
  const platform = createNodePlatform({ vault: root });
  platform.pickedSource = FIXTURE;
  const app = await openApp(root, { openImportSource: open }, platform);
  await screen.findByRole("button", { name: "Settings" });
  await openSettingsAt(app, "Import notes");
  await app.user.click(await screen.findByText(/import from notion or obsidian/i, { selector: "button" }));
  return { app, platform };
}

const manifests = async (at = root) => {
  const { vault } = await openNodeVault(at);
  try {
    return await listManifests(vault.fs);
  } finally {
    await vault.close();
  }
};

/**
 * Holds the `n`-th file an import moves into the Private Space (the commit phase), so a test can act mid-run with part
 * of the import already in.
 */
function holdCommit(n: number) {
  const rename = NodeVaultFs.prototype.rename;
  let count = 0;
  let reach!: () => void;
  let release!: () => void;
  const reached = new Promise<void>((r) => (reach = r));
  const held = new Promise<void>((r) => (release = r));
  vi.spyOn(NodeVaultFs.prototype, "rename").mockImplementation(async function (this: NodeVaultFs, from, to, options) {
    if ((options as { by?: { kind: string } } | undefined)?.by?.kind === "import" && ++count === n) {
      reach();
      await held;
    }
    return rename.call(this, from, to, options);
  });
  return { reached, release };
}

describe("import wizard", () => {
  it("imports an Obsidian vault in five steps: the step line, the scan's numbers, a new folder, the report, source untouched", async () => {
    // What the pipeline itself plans, in a scratch vault, is the truth the scan must show.
    const scratch = await dirs.dir();
    const { vault: scratchVault } = await openNodeVault(scratch);
    const planned = await ObsidianVaultImporter.open(FIXTURE);
    const expected = (await planImport({ vault: scratchVault, source: planned.source, provider: planned.provider })).preview;
    await planned.source.close();
    await scratchVault.close();
    const before = await snapshotTree(FIXTURE);

    const platform = createNodePlatform({ vault: root });
    platform.pickedSource = FIXTURE;
    const app = await openApp(root, { openImportSource: nodeOpenImportSource }, platform);

    // Empty Private Space: onboarding offers the import.
    await app.user.click(await screen.findByText(/import from notion or obsidian/i, { selector: "button" }));
    await screen.findByRole("heading", { name: "Choose a source" });
    expect(stepLine()).toEqual({ names: ["Source", "Scan", "Where", "Import", "Done"], current: "Source" });
    expect(screen.getByText("Import notes · Step 1 of 5")).toBeTruthy();
    // Two sources; the instructions are part of this step, and the Bear hint shows for a folder of Markdown.
    expect(screen.getAllByRole("radio").map((r) => r.closest("label")!.querySelector("b")!.textContent)).toEqual(["Notion export", "Obsidian vault or Markdown folder"]);
    await app.user.click(screen.getByRole("radio", { name: /obsidian/i }));
    expect(screen.getByText(/A vault, a Bear export, or any folder of \.md files/)).toBeTruthy();
    expect(screen.getByText(/^From Bear\?/)).toBeTruthy();
    await toScan(app);

    expect(stepLine().current).toBe("Scan");
    const contents = screen.getByRole("group", { name: "Import contents" });
    expect(stat(contents, "pages")).toBe(expected.pages);
    expect(stat(contents, "attachments")).toBe(expected.attachments);
    expect(stat(contents, "folders")).toBe(expected.folders);
    expect(stat(contents, "databases / CSV")).toBe(expected.databases);
    expect(stat(contents, "skipped")).toBe(expected.skipped);
    expect(expected.pages).toBe(11);
    const links = screen.getByRole("group", { name: "Links" });
    expect(stat(links, "resolved")).toBe(expected.links.resolved);
    expect(stat(links, "unresolved")).toBe(expected.links.unresolved);
    expect(stat(links, "ambiguous")).toBe(expected.links.ambiguous);
    // The three kinds, each warning with what Thoth does about it.
    const kinds = [...document.querySelectorAll(".wz-kind")].map((s) => s.getAttribute("data-kind"));
    expect(kinds).toEqual(["skip", "change", "info"]);
    const changed = screen.getByRole("region", { name: "Comes in differently" });
    expect(within(changed).getByText("Unreadable frontmatter")).toBeTruthy();
    expect(within(changed).getByText(/imported verbatim and not edited/)).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Won’t be imported" })).getByText("Obsidian settings skipped")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Good to know" })).getByText("Ambiguous links")).toBeTruthy();
    expect(screen.getByText(/Your source is only read/)).toBeTruthy();
    // Nothing has been written to the Private Space yet.
    expect((await readdir(root)).filter((n) => !n.startsWith("."))).toEqual([]);

    await toWhere(app);
    expect(stepLine().current).toBe("Where");
    // Only something new: a new folder (the default) or a new Private Space. No per-file Keep both or Skip.
    expect(screen.getAllByRole("radio").map((r) => r.closest("label")!.querySelector("b")!.textContent)).toEqual([`A new folder in ${root.split("/").pop()}`, "A new Private Space"]);
    // Anchored: the folder radio's name holds the random temp folder name, which can contain "skip".
    expect(screen.queryByRole("radio", { name: /^(keep both|skip)\b/i })).toBeNull();
    expect((screen.getByRole("textbox", { name: "Folder name" }) as HTMLInputElement).value).toBe("Imports/obsidian-vault");
    await waitFor(() => expect(screen.getByText("Pages go into Imports / obsidian-vault.")).toBeTruthy());
    expect(screen.getByRole("checkbox", { name: /Add a Thoth ID/ })).toBeTruthy();
    expect(await startImport(app)).toBe("obsidian-vault");

    const report = await done();
    expect(screen.getByRole("heading", { name: "Import done" })).toBeTruthy();
    const results = within(report).getByRole("group", { name: "Import results" });
    expect(stat(results, "pages imported")).toBe(11);
    expect(stat(results, "attachments")).toBe(2);
    expect(stat(results, "failed")).toBe(0);
    expect(within(report).getByText(/source was only read/i)).toBeTruthy();
    expect(within(report).queryByRole("button", { name: /Import the other/ })).toBeNull();

    // Open the imported folder: the tree shows the pages and the first one is open.
    await press(app, within(report).getByRole("button", { name: /open imported folder/i }));
    const tree = await screen.findByRole("tree");
    await waitFor(() => expect(within(tree).getByRole("treeitem", { name: "Imports" })).toBeTruthy());
    expect(await app.read("Imports/obsidian-vault/Welcome.md")).toContain("thoth_id");
    expect(await snapshotTree(FIXTURE)).toEqual(before);
  });

  it("never offers an existing folder: a taken name becomes “Name (2)” before Import, and that is the folder used", async () => {
    await seed(root, { "Imports/obsidian-vault/Mine.md": "# Mine\n", "Journal/Day.md": "# Day\n" });
    const platform = createNodePlatform({ vault: root });
    platform.pickedSource = FIXTURE;
    const app = await openApp(root, { openImportSource: nodeOpenImportSource }, platform);
    await screen.findByRole("button", { name: "Settings" });
    await openSettingsAt(app, "Import notes");
    await app.user.click(await screen.findByText(/import from notion or obsidian/i, { selector: "button" }));
    await toScan(app);
    await toWhere(app);
    // The name the scan suggests is already free; one typed over it is checked as it is typed.
    const name = screen.getByRole("textbox", { name: "Folder name" }) as HTMLInputElement;
    expect(name.value).toBe("Imports/obsidian-vault (2)");
    await app.user.clear(name);
    await app.user.type(name, "Imports/obsidian-vault");
    await waitFor(() => expect(screen.getByText("Something called “obsidian-vault” is already there. Thoth never adds to it, so this import goes into “obsidian-vault (2)”.")).toBeTruthy());
    // A folder at the top level is never added to either, whatever its case.
    await app.user.clear(name);
    await app.user.type(name, "journal");
    await waitFor(() => expect(screen.getByRole("button", { name: "Import into “journal (2)”" })).toBeTruthy());
    await app.user.clear(name);
    await waitFor(() => expect(screen.getByText("Give it a name.")).toBeTruthy());
    expect((screen.getByRole("button", { name: "Import" }) as HTMLButtonElement).disabled).toBe(true);
    await app.user.type(name, "Imports/obsidian-vault");
    expect(await startImport(app)).toBe("obsidian-vault (2)");

    await done();
    expect(await app.read("Imports/obsidian-vault (2)/Welcome.md")).toContain("thoth_id");
    // The folder that was there has only what it had.
    expect(await readdir(join(root, "Imports/obsidian-vault"))).toEqual(["Mine.md"]);
    expect((await manifests()).map((m) => m.options.destinationRoot)).toEqual(["Imports/obsidian-vault (2)"]);
  });

  it("Stop part-way keeps what came in, says how many, and “Import the other N” brings in the rest without duplicates", async () => {
    const hold = holdCommit(5);
    const { app } = await fromSettings();
    await toScan(app);
    await toWhere(app);
    await startImport(app);
    await hold.reached;
    expect(stepLine().current).toBe("Import");
    await press(app, screen.getByRole("button", { name: "Stop" }));
    hold.release();

    const report = await done();
    // 13 items (11 pages, 2 attachments); the fifth was on its way when Stop was pressed, so 5 came in.
    expect(screen.getByRole("heading", { name: "Imported 5 of 13 items" })).toBeTruthy();
    expect(within(report).getByText("8 items were not imported. You can import them now.")).toBeTruthy();
    const imported = async () => (await readdir(join(root, "Imports/obsidian-vault"), { recursive: true })).filter((p) => /\.(md|png|pdf)$/.test(p));
    expect(await imported()).toHaveLength(5);

    await press(app, within(report).getByRole("button", { name: "Import the other 8" }));
    const finished = await done();
    expect(screen.getByRole("heading", { name: "Import done" })).toBeTruthy();
    expect(stat(within(finished).getByRole("group", { name: "Import results" }), "pages imported")).toBe(11);
    expect(await imported()).toHaveLength(13);
    expect((await imported()).some((p) => / 2\.md$/.test(p))).toBe(false);
    expect(await manifests()).toHaveLength(1);

    // One Undo, on the toast, takes out the whole import: both runs. The page that was there stays, and so does the job's
    // source; the empty import folder goes.
    await app.user.click(await screen.findByRole("button", { name: "Undo" }));
    await screen.findByText("Took out 13 imported items.");
    expect(await readdir(join(root, "Imports"))).toEqual([]);
    expect((await readdir(root)).filter((n) => !n.startsWith("."))).toEqual(["Existing.md", "Imports"]);
    expect(await manifests()).toEqual([]);
    expect(stepLine().current).toBe("Source");
  });

  it("Undo after Done keeps a page edited since, names it, and keeps the folder it is in", async () => {
    const { app } = await fromSettings();
    await toScan(app);
    await toWhere(app);
    await startImport(app);
    await done();
    const undo = await screen.findByRole("button", { name: "Undo" });
    expect(screen.getByText("Imported 13 items into “Imports / obsidian-vault”.")).toBeTruthy();
    await app.external("Imports/obsidian-vault/Welcome.md", "# Welcome\n\nMine now.\n");
    await app.user.click(undo);
    await screen.findByText("Took out 12 imported items. A page you edited since stays: “Welcome”.");
    expect(await app.read("Imports/obsidian-vault/Welcome.md")).toBe("# Welcome\n\nMine now.\n");
    expect(await readdir(join(root, "Imports/obsidian-vault"))).toEqual(["Welcome.md"]);
  });

  it("“Remove what was imported” asks first, with Keep them focused, then takes out exactly what came in", async () => {
    const hold = holdCommit(5);
    const { app } = await fromSettings();
    await toScan(app);
    await toWhere(app);
    await startImport(app);
    await hold.reached;
    await press(app, screen.getByRole("button", { name: "Stop" }));
    hold.release();
    const report = await done();
    // Stop kept what came in.
    expect(screen.getByRole("heading", { name: "Imported 5 of 13 items" })).toBeTruthy();
    // A file someone added meanwhile, in the import's own folder, stays, and so does the folder.
    await app.external("Imports/obsidian-vault/Added.md", "# Added\n");

    await press(app, within(report).getByRole("button", { name: "Remove what was imported…" }));
    let dialog = await screen.findByRole("dialog", { name: "Remove the 5 imported items?" });
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Keep them" }));
    // The confirm ignores a click that lands at once, where the opener was pressed.
    await app.user.click(within(dialog).getByRole("button", { name: "Remove 5 items" }));
    expect(screen.getByRole("dialog", { name: "Remove the 5 imported items?" })).toBeTruthy();
    // That click moved focus to Remove, so a bare Enter would remove: press Keep them by name.
    await press(app, within(dialog).getByRole("button", { name: "Keep them" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect((await readdir(join(root, "Imports/obsidian-vault"), { recursive: true })).filter((p) => /\.(md|png|pdf)$/.test(p))).toHaveLength(6);

    await press(app, within(report).getByRole("button", { name: "Remove what was imported…" }));
    dialog = await screen.findByRole("dialog", { name: "Remove the 5 imported items?" });
    await pastGuard();
    await app.user.click(within(dialog).getByRole("button", { name: "Remove 5 items" }));
    await screen.findByText("Took out 5 imported items.");
    expect(await readdir(join(root, "Imports/obsidian-vault"))).toEqual(["Added.md"]);
    expect(await manifests()).toEqual([]);
    expect(stepLine().current).toBe("Source");
    expect(screen.queryByText("Unfinished imports")).toBeNull();
  });

  it("cancels mid-run, lists the job as stopped, and Resume completes it without duplicates", async () => {
    const gate = createGate();
    gate.arm();
    const { app } = await fromSettings(gate.open);
    await toScan(app);
    await toWhere(app);
    await startImport(app);

    await gate.reached;
    await press(app, screen.getByRole("button", { name: "Stop" }));
    gate.release();

    const report = await done();
    expect(screen.getByRole("heading", { name: /^Imported 0 of 13 items$/ })).toBeTruthy();
    await app.user.click(screen.getByRole("button", { name: "Close" }));

    // The job is listed as stopped, with a Resume action.
    await app.user.click(await screen.findByText(/import from notion or obsidian/i, { selector: "button" }));
    expect(await screen.findByText("Unfinished imports")).toBeTruthy();
    expect(screen.getByText("Stopped")).toBeTruthy();
    expect(report.isConnected).toBe(false);
    await press(app, screen.getByRole("button", { name: /resume import of/i }));

    const finished = await done();
    expect(screen.getByRole("heading", { name: "Import done" })).toBeTruthy();
    const results = within(finished).getByRole("group", { name: "Import results" });
    expect(stat(results, "pages imported")).toBe(11);
    expect(stat(results, "attachments")).toBe(2);

    // No duplicate pages: exactly the fixture's 11 plus the page that was already there.
    const { vault } = await openNodeVault(root);
    const paths = (await vault.listPages()).map((p) => p.path);
    await vault.close();
    expect(paths.filter((p) => p.startsWith("Imports/"))).toHaveLength(11);
    expect(paths.some((p) => / 2\.md$/.test(p))).toBe(false);
    expect(await readdir(join(root, ".thoth/operations/imports"))).toEqual([]);
    expect(gate.opened()).toBe(2);
  });

  it("leaving mid-import asks first: Esc and a tab change ask, Keep importing stays, Stop stops and lets the tab change", async () => {
    const gate = createGate();
    gate.arm();
    const { app } = await fromSettings(gate.open);
    await toScan(app);
    await toWhere(app);
    await startImport(app);
    await gate.reached;
    // No Close while it runs.
    expect(within(screen.getByRole("region", { name: "Import" })).queryByRole("button", { name: "Close" })).toBeNull();

    // Esc asks; Keep importing has focus and stays.
    await app.user.keyboard("{Escape}");
    let dialog = await screen.findByRole("dialog", { name: "Stop importing?" });
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Keep importing" }));
    expect(within(dialog).getByText(/What’s imported so far stays in “Imports \/ obsidian-vault”/)).toBeTruthy();
    await app.user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(stepLine().current).toBe("Import");

    // A new tab asks too; Keep importing keeps Settings on screen.
    const tabBar = () => within(document.querySelector<HTMLElement>(".tablist")!).getAllByRole("tab");
    const tabs = tabBar().length;
    await app.user.keyboard("{Meta>}t{/Meta}");
    dialog = await screen.findByRole("dialog", { name: "Stop importing?" });
    await app.user.click(within(dialog).getByRole("button", { name: "Keep importing" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(tabBar()).toHaveLength(tabs);
    expect(screen.getByRole("region", { name: "Import" })).toBeTruthy();

    // Stop: the import stops, keeping what came in, and the new tab opens.
    await app.user.keyboard("{Meta>}t{/Meta}");
    dialog = await screen.findByRole("dialog", { name: "Stop importing?" });
    await pastGuard();
    await app.user.click(within(dialog).getByRole("button", { name: "Stop" }));
    gate.release();
    await waitFor(() => expect(tabBar()).toHaveLength(tabs + 1), { timeout: 15000 });
    expect(screen.queryByRole("region", { name: "Import" })).toBeNull();
    expect((await manifests()).map((m) => m.state)).toEqual(["cancelled"]);
  });

  describe("repeated input starts one import", () => {
    const once = async (act: (app: Harness, button: HTMLElement) => Promise<void>) => {
      const gate = createGate();
      gate.arm();
      const { app } = await fromSettings(gate.open);
      await toScan(app);
      await toWhere(app);
      await act(app, await importButton());
      await gate.reached;
      // The Stop button now sits where the second press lands: it must not stop the run either.
      gate.release();
      const report = await done();
      expect(screen.getByRole("heading", { name: "Import done" })).toBeTruthy();
      expect(stat(within(report).getByRole("group", { name: "Import results" }), "pages imported")).toBe(11);
      expect(await manifests()).toHaveLength(1);
    };

    it("a double-click", async () => {
      await once(async (app, button) => {
        await pastGuard();
        await app.user.dblClick(button);
      });
    });

    it("a slow second click, landing on Stop", async () => {
      await once(async (app, button) => {
        await pastGuard();
        await app.user.click(button);
        const stop = await screen.findByRole("button", { name: "Stop" });
        await new Promise((r) => setTimeout(r, 300));
        await app.user.click(stop);
        expect(screen.queryByText("Stopping…")).toBeNull();
      });
    });

    it("a second Enter within 500 ms", async () => {
      await once(async (app, button) => {
        button.focus();
        await app.user.keyboard("{Enter}{Enter}");
        await screen.findByRole("button", { name: "Stop" });
        await app.user.keyboard("{Enter}");
        expect(screen.queryByText("Stopping…")).toBeNull();
      });
    });
  });

  it("imports into a new Private Space: only an empty folder, and Open switches to it", async () => {
    const { app, platform } = await fromSettings();
    // A folder with something in it is refused when the import starts, and nothing is written into it.
    const full = await dirs.dir();
    await writeFile(join(full, "photo.jpg"), "x");
    platform.pickedVault = full;
    await toScan(app);
    await toWhere(app);
    await app.user.click(screen.getByRole("radio", { name: /A new Private Space/ }));
    expect(screen.getByText(/Choose an empty folder for the new Private Space/)).toBeTruthy();
    await press(app, screen.getByRole("button", { name: "Choose an empty folder…" }));
    await waitFor(() => expect(screen.getByText(`A new Private Space in ${full}.`)).toBeTruthy());
    await startImport(app);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/already has files in it/));
    expect((await readdir(full)).filter((n) => n !== ".thoth")).toEqual(["photo.jpg"]);
    expect(stepLine().current).toBe("Where");

    // This Private Space, or a folder inside it, is never a new one.
    platform.pickedVault = join(root, "Inside");
    await mkdir(platform.pickedVault);
    await press(app, screen.getByRole("button", { name: "Choose another folder…" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/already has files in it/));

    const empty = join(await dirs.dir(), "Recipes");
    await mkdir(empty);
    platform.pickedVault = empty;
    await press(app, screen.getByRole("button", { name: "Choose another folder…" }));
    expect(await startImport(app)).toBe("Recipes");
    const report = await done();
    expect(within(report).getByText(/The pages are in the new Private Space “Recipes”/)).toBeTruthy();
    expect((await readdir(empty)).sort()).toContain("Welcome.md");
    expect((await readdir(root)).filter((n) => !n.startsWith("."))).toEqual(["Existing.md", "Inside"]);
    // The job lives with the import, so it resumes there.
    expect(await manifests(empty)).toHaveLength(1);

    await press(app, within(report).getByRole("button", { name: "Open “Recipes”" }));
    await waitFor(() => expect(platform.connections.at(-1)!.root).toBe(empty));
    await screen.findByRole("treeitem", { name: "Welcome" });
  });

  it("runs in Thai from the first step to the report", async () => {
    localStorage.setItem("thoth.desktop.lang", "th");
    try {
      const w = th.wizard;
      const platform = createNodePlatform({ vault: root });
      platform.pickedSource = FIXTURE;
      const app = await openApp(root, { openImportSource: nodeOpenImportSource }, platform);
      await app.user.click(await screen.findByRole("button", { name: th.onboarding.importFrom }));
      expect(screen.getByRole("heading", { name: w.source.title })).toBeTruthy();
      expect(screen.getByText(w.stepOf(1, 5))).toBeTruthy();
      expect([...screen.getByRole("list", { name: w.stepsLabel }).querySelectorAll("li")].map((li) => li.textContent)).toEqual(Object.values(w.steps));
      await app.user.click(screen.getByRole("radio", { name: new RegExp(w.source.names.obsidian) }));
      expect(screen.getByText(w.source.bear)).toBeTruthy();
      await press(app, screen.getByRole("button", { name: w.source.folder }));
      expect(await screen.findByRole("group", { name: w.preview.contents })).toBeTruthy();
      // A known warning is explained in Thai.
      expect(screen.getByText(w.warnings.malformed_frontmatter!.title)).toBeTruthy();
      expect(screen.getByRole("region", { name: w.preview.kinds.change })).toBeTruthy();
      await press(app, screen.getByRole("button", { name: w.continue }));
      // The default folder is named in Thai too.
      expect((await screen.findByRole("textbox", { name: w.where.name }) as HTMLInputElement).value).toBe("นำเข้า/obsidian-vault");
      await press(app, await screen.findByRole("button", { name: w.where.start("obsidian-vault") }));
      const report = await screen.findByTestId("import-report", {}, { timeout: 15000 });
      expect(screen.getByRole("heading", { name: w.report.headline.completed })).toBeTruthy();
      expect(within(report).getByRole("group", { name: w.report.results })).toBeTruthy();
      expect(within(report).getByText(w.report.safe)).toBeTruthy();
    } finally {
      localStorage.removeItem("thoth.desktop.lang");
    }
  });
});

it("keeps an imported page with pending editor edits when its toast is undone", async () => {
  const { app } = await fromSettings();
  await toScan(app);
  await toWhere(app);
  await startImport(app);
  await done();
  const undo = await screen.findByRole("button", { name: "Undo" });
  undo.closest(".toast")!.dispatchEvent(new MouseEvent("mouseenter"));
  await app.user.click(await screen.findByRole("treeitem", { name: "Imports" }));
  await app.user.click(await screen.findByRole("treeitem", { name: "obsidian-vault" }));
  await app.user.click(await screen.findByRole("treeitem", { name: "Welcome" }));
  const box = await screen.findByRole("textbox", { name: /page content/i });
  box.focus();
  await app.user.keyboard("Private pending line.");
  expect(box.textContent).toContain("Private pending line.");
  expect(await app.read("Imports/obsidian-vault/Welcome.md")).not.toContain("Private pending line.");
  expect(undo.isConnected).toBe(true);
  undo.click();
  const status = await screen.findByText(/^Took out \d+ imported items/);
  expect(status.textContent).toContain("stays");
  expect(await app.read("Imports/obsidian-vault/Welcome.md")).toContain("Private pending line.");
});

it("keeps the Scan step visible when starting from a Settings search result", async () => {
  await seed(root, { "Existing.md": "# Existing\n" });
  const platform = createNodePlatform({ vault: root });
  platform.pickedSource = FIXTURE;
  const app = await openApp(root, { openImportSource: nodeOpenImportSource }, platform);
  await app.user.click(await screen.findByRole("button", { name: "Settings" }));
  const search = await screen.findByRole("searchbox", { name: "Find a setting" });
  await app.user.type(search, "import from notion or obsidian");
  await app.user.click(await screen.findByText(/import from notion or obsidian/i, { selector: "button" }));
  await app.user.click(await screen.findByRole("radio", { name: /obsidian/i }));
  await press(app, screen.getByRole("button", { name: /choose folder/i }));
  const heading = await screen.findByText(/^What’s in /);
  await waitFor(() => expect(heading.closest("[hidden]")).toBeNull());
  expect((search as HTMLInputElement).value).toBe("");
  expect(screen.getByRole("tab", { name: "Import notes", selected: true })).toBeTruthy();
});

it("asks before leaving Import via the settings section navigation", async () => {
  const gate = createGate();
  gate.arm();
  const { app } = await fromSettings(gate.open);
  await toScan(app);
  await toWhere(app);
  await startImport(app);
  await gate.reached;
  try {
    await app.user.click(screen.getByRole("tab", { name: "Appearance" }));
    expect(screen.queryByRole("dialog", { name: "Stop importing?" })).not.toBeNull();
  } finally {
    gate.release();
    await screen.findByText(/^Imported 13 items into/);
  }
});

it("cancels a new resume while its source is still opening", async () => {
  const opened = await ObsidianVaultImporter.open(FIXTURE);
  const { vault } = await openNodeVault(root);
  const { manifest } = await planImport({ vault, source: opened.source, provider: opened.provider, options: { destinationRoot: "Delayed" } });
  await saveManifest(vault.fs, manifest);
  await opened.source.close();
  await writeFile(join(root, "Existing.md"), "# Existing\n");
  await vault.close();
  let release!: () => void;
  let reached!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const entered = new Promise<void>((r) => (reached = r));
  const platform = createNodePlatform({ vault: root });
  let openingSignal: AbortSignal | undefined;
  const app = await openApp(root, {
    openImportSource: async (...args) => {
      openingSignal = args[3];
      reached();
      await gate;
      openingSignal?.throwIfAborted();
      return nodeOpenImportSource(...args);
    },
  }, platform);
  await screen.findByRole("button", { name: "Settings" });
  await openSettingsAt(app, "Import notes");
  await app.user.click(await screen.findByText(/import from notion or obsidian/i, { selector: "button" }));
  await press(app, await screen.findByRole("button", { name: /^Resume/ }));
  await entered;
  try {
    await press(app, await screen.findByRole("button", { name: "Stop" }));
    expect(openingSignal?.aborted).toBe(true);
  } finally {
    release();
  }
  const report = await done();
  expect(stat(within(report).getByRole("group", { name: "Import results" }), "pages imported")).toBe(0);
  expect((await manifests())[0]?.state).toBe("cancelled");
});

it("asks before the last-tab shortcut closes a window that is running an import", async () => {
  const gate = createGate();
  gate.arm();
  await seed(root, { "Existing.md": "# Existing\n" });
  localStorage.setItem(`thoth.desktop.tabs.${root}`, JSON.stringify({
    v: 2, active: 0, panes: [{ active: 0, tabs: [{ k: "settings" }] }],
  }));
  const windows = createFakeWindows();
  windows.others = 1;
  const platform = createNodePlatform({ vault: root, windows });
  platform.pickedSource = FIXTURE;
  const app = await openApp(root, { openImportSource: gate.open }, platform);
  await app.user.click(await screen.findByRole("tab", { name: "Import notes" }));
  await app.user.click(await screen.findByText(/import from notion or obsidian/i, { selector: "button" }));
  await toScan(app);
  await toWhere(app);
  await startImport(app);
  await gate.reached;
  try {
    await app.user.keyboard("{Control>}w{/Control}");
    await waitFor(() => expect(windows.closed === 1 || screen.queryByRole("dialog", { name: "Stop importing?" })).toBeTruthy());
    expect(windows.closed).toBe(0);
  } finally {
    gate.release();
    await done();
  }
});

it("keeps focus in the other pane's editor when the import finishes", async () => {
  const gate = createGate();
  gate.arm();
  await seed(root, { "Existing.md": "# Existing\n\nAn existing note.\n" });
  localStorage.setItem(`thoth.desktop.tabs.${root}`, JSON.stringify({
    v: 2, active: 0, panes: [
      { active: 0, tabs: [{ k: "settings" }] },
      { active: 0, tabs: [{ k: "page", path: "Existing.md" }] },
    ],
  }));
  const platform = createNodePlatform({ vault: root });
  platform.pickedSource = FIXTURE;
  const app = await openApp(root, { openImportSource: gate.open }, platform);
  try {
    const section = await screen.findByRole("tab", { name: "Import notes" });
    await app.user.click(section);
    await app.user.click(await screen.findByText(/import from notion or obsidian/i, { selector: "button" }));
    await toScan(app);
    await toWhere(app);
    await startImport(app);
    await gate.reached;
    const box = await screen.findByRole("textbox", { name: /page content/i });
    box.focus();
    expect(document.activeElement).toBe(box);
    gate.release();
    await done();
    expect(document.activeElement).toBe(box);
  } finally {
    gate.release();
    localStorage.clear();
  }
});

it("waits for the new Private Space to reopen and shows a reopen failure", async () => {
  const hold = holdCommit(5);
  const { app, platform } = await fromSettings();
  const destination = await dirs.dir();
  platform.pickedVault = destination;
  await toScan(app);
  await toWhere(app);
  await app.user.click(screen.getByRole("radio", { name: /^A new Private Space/ }));
  await press(app, screen.getByRole("button", { name: "Choose an empty folder…" }));
  await startImport(app);
  await hold.reached;
  await press(app, screen.getByRole("button", { name: "Stop" }));
  hold.release();

  const report = await done();
  const reopen = Promise.withResolvers<never>();
  // A delayed host open must not send Import back to the previous report.
  const opening = vi.spyOn(platform, "openVault").mockImplementationOnce(() => reopen.promise);
  await press(app, within(report).getByRole("button", { name: "Import the other 8" }));
  try {
    expect(opening).toHaveBeenCalledWith(destination);
    expect(stepLine().current).toBe("Import");
  } finally {
    reopen.reject(new Error("The Private Space could not be reopened"));
  }
  expect((await screen.findByRole("alert")).textContent).toBe("The Private Space could not be reopened");
  expect(stepLine().current).toBe("Done");
  await press(app, screen.getByRole("button", { name: "Import the other 8" }));
  await done();
  expect(screen.getByRole("heading", { name: "Import done" })).toBeTruthy();
});
