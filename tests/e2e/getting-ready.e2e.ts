/**
 * The Getting ready view (0.19.0 speed plan, Task 3), on the real Rust host in Chromium: a first open of a 3,000-page
 * Private Space shows its pages and a progress bar before the index is ready; a page opens read only; search and New
 * page say why they wait. Then the normal tree comes, with frontmatter titles, and the page opened in the view is
 * editable, read fresh from disk (Review Focus 3: it was changed by another app while the view showed).
 *
 * Pages added and deleted while it is held are in the index when it is ready (the first open settles them before it
 * resolves). Indexing is held, not slowed by a timer: the bridge holds the first index write of the pages (`holdNext`, a
 * `sql.batch` with `INSERT INTO pages`), which comes after the scan and the reads, until the test releases it.
 */
import { expect, test } from "@playwright/test";
import { mkdir, mkdtemp, readFile, realpath, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startBridge, type Bridge } from "./bridge.ts";
import { buildAll } from "./setup.ts";
import { welcomeDone } from "./welcome.ts";
import { START } from "./pick-space.ts";

const PAGES = 3_000;
const READ_ME = "Read me.md";

let built: { dist: string; bridgeDir: string; binary: string };
let scratch: string;
let vault: string;
let bridge: Bridge;

test.beforeAll(async () => {
  built = await buildAll();
});

test.beforeEach(async ({ page, context }) => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), "thoth-e2e-ready-")));
  vault = join(scratch, "Vault");
  await mkdir(vault);
  await welcomeDone(vault);
  // 30 folders of 100 pages, less one: the page to read sits at the top, with a frontmatter title.
  for (let f = 0; f < 30; f++) {
    await mkdir(join(vault, `Folder ${f}`));
    await Promise.all(Array.from({ length: f === 0 ? 99 : 100 }, (_, i) => writeFile(join(vault, `Folder ${f}`, `Page ${i}.md`), `# Page ${i}\n\nBody of page ${i} in folder ${f}.\n`)));
  }
  await writeFile(join(vault, READ_ME), "---\ntitle: Fancy Title\n---\n\nOriginal text.\n");
  bridge = await startBridge({ dist: built.dist, bridgeDir: built.bridgeDir, host: { binary: built.binary, pickVault: vault, dataDir: join(scratch, "data") } });
  await context.route((url) => !url.href.startsWith(bridge.url), (route) => route.abort());
  await page.addInitScript(bridge.initScript);
  await page.goto(bridge.url);
});

test.afterEach(async ({ page }) => {
  await page.close();
  await bridge.close();
  await rm(scratch, { recursive: true, force: true });
});

test("a first open shows the pages read only until the index is ready", async ({ page }) => {
  const held = bridge.holdNext("sql.batch", (args) => (args["statements"] as [string, unknown[]][]).some(([sql]) => sql.startsWith("INSERT INTO pages ")));
  // Not `pickSpace`: it waits for the normal tree, which the held index keeps away.
  await page.getByRole("button", { name: START }).click({ timeout: 20_000 });

  // Before the index is ready: the bar and the scanned pages under their file names; search waits.
  const bar = page.getByRole("progressbar");
  await expect(bar).toBeVisible({ timeout: 20_000 });
  await held.reached;
  await expect(bar).toHaveAttribute("aria-valuemax", String(PAGES));
  await expect(page.getByText(/^Getting your 3,000 pages ready… \d+%$/)).toBeVisible();
  // The same name as the normal tree (the space bench times both): the bar tells them apart.
  const reading = page.getByRole("tree", { name: "Pages in this Private Space" });
  await expect(reading.getByRole("treeitem", { name: "Folder 29" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByText("Thoth is getting your pages ready. This works in a moment.")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // A page opens read only, as its file reads.
  await reading.getByRole("treeitem", { name: "Read me" }).click();
  const box = page.getByRole("textbox", { name: "Page content" });
  await expect(box).toContainText("Original text.");
  await expect(box).toHaveAttribute("contenteditable", "false");

  // Another app changes it while the view shows.
  const file = join(vault, READ_ME);
  await writeFile(file, (await readFile(file, "utf8")).replace("Original text.", "Changed elsewhere."));
  const later = new Date(Date.now() + 5000);
  await utimes(file, later, later);
  // And a page comes and one goes, after the first open read them all: the index has both when it is ready.
  await writeFile(join(vault, "Came meanwhile.md"), "# Came meanwhile\n");
  await rm(join(vault, "Folder 0", "Page 0.md"));

  held.release();

  // Ready: the normal tree with frontmatter titles, and the page open again, editable, as it is on disk now.
  await expect(reading.getByRole("treeitem", { name: "Fancy Title" })).toBeVisible({ timeout: 30_000 });
  await expect(reading.getByRole("treeitem", { name: "Read me" })).toHaveCount(0);
  await expect(bar).toHaveCount(0);
  await expect(box).toContainText("Changed elsewhere.");
  await expect(box).toHaveAttribute("contenteditable", "true");
  await expect(reading.getByRole("treeitem", { name: "Came meanwhile" })).toBeVisible();
  await reading.getByRole("treeitem", { name: "Folder 0" }).click();
  await expect(reading.getByRole("treeitem", { name: "Page 1", exact: true })).toBeVisible();
  await expect(reading.getByRole("treeitem", { name: "Page 0", exact: true })).toHaveCount(0);
});
