/**
 * Page history of a Private Space (ADR-0059) on the real desktop UI in Chromium against the real Rust host: versions by
 * who wrote them, History opened by its button and by Alt+Shift+V, a compare, Restore and its Undo, a restore that meets a
 * newer write and writes nothing, and a deleted page brought back from Deleted pages, edited, and taken back by Undo
 * (the edit kept as "You, before Undo"). axe in light and dark on both dialogs.
 *
 * Versions are made by different writers (you, then a change outside Thoth, then you again), so each save is its own
 * version without waiting out the 5-minute grouping window.
 */
import { expect, test, type Page } from "@playwright/test";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { axe } from "./assistant.ts";
import { startBridge, type Bridge } from "./bridge.ts";
import { buildAll } from "./setup.ts";
import { pickSpace } from "./pick-space.ts";

let built: { dist: string; bridgeDir: string; binary: string };
let scratch: string;
let vault: string;
let bridge: Bridge;
const trashed: unknown[] = [];

test.beforeAll(async () => {
  built = await buildAll();
});

test.beforeEach(async ({ context }) => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), "thoth-e2e-history-")));
  vault = join(scratch, "Vault");
  await mkdir(vault);
  await writeFile(join(vault, "Plan.md"), "# Plan\n\nFirst draft.\n");
  await writeFile(join(vault, "Beta.md"), "# Beta\n\nThe beta page.\n");
  trashed.length = 0;
  bridge = await startBridge({
    dist: built.dist,
    bridgeDir: built.bridgeDir,
    host: { binary: built.binary, pickVault: vault, dataDir: join(scratch, "data"), onHostEvent: (event, payload) => void (event === "vault.trashed" && trashed.push(payload)) },
  });
  await context.route((url) => !url.href.startsWith(bridge.url), (route) => route.abort());
  await context.addInitScript(bridge.initScript);
});

test.afterEach(async ({ context }) => {
  for (const p of context.pages()) await p.close();
  await bridge.close();
  await rm(scratch, { recursive: true, force: true });
});

const disk = (path: string) => readFile(join(vault, path), "utf8");
const editorOf = (page: Page) => page.getByRole("textbox", { name: /page content/i });
const row = (page: Page, name: string) => page.getByRole("tree", { name: "Pages in this Private Space" }).getByRole("treeitem", { name, exact: true });
const theme = (page: Page, dark: boolean) => page.evaluate((night) => document.documentElement.setAttribute("data-theme", night ? "night" : "light"), dark);
const history = (page: Page, name: string) => page.getByRole("dialog", { name: `History of ${name}` });
const option = (page: Page, name: string, label: string | RegExp) => history(page, name).getByRole("option").filter({ hasText: label });

async function open(page: Page, name: string) {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.goto(bridge.url);
  await pickSpace(page);
  await row(page, name).click();
  await expect(editorOf(page)).toBeVisible();
}

/** Types `text` at the end of the page and saves it; waits for the file. */
async function append(page: Page, text: string) {
  const box = editorOf(page);
  await box.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(text);
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => disk("Plan.md")).toContain(text);
}

async function axeBoth(page: Page) {
  for (const dark of [false, true]) {
    await theme(page, dark);
    await axe(page, ".modal");
  }
  await theme(page, false);
}

test("History lists who wrote each version, compares, restores with Undo, and a restore over a newer write writes nothing", async ({ page }) => {
  await open(page, "Plan");
  await append(page, " Second.");
  // A change outside Thoth: the editor reloads it, and it is a version of its own.
  await writeFile(join(vault, "Plan.md"), "# Plan\n\nFirst draft. Second. Third, from outside.\n");
  await expect(editorOf(page)).toContainText("Third, from outside.");
  await append(page, " Fourth.");

  // By the button in the page's header.
  await page.getByRole("button", { name: "History", exact: true }).click();
  const dialog = history(page, "Plan");
  await expect(dialog).toBeVisible();
  const options = dialog.getByRole("option");
  await expect(options).toHaveCount(4);
  await expect(options.nth(0)).toContainText("You");
  await expect(options.nth(0)).toContainText("Current");
  await expect(options.nth(1)).toContainText("Changed outside Thoth");
  await expect(options.nth(2)).toContainText("You");
  await expect(options.nth(3)).toContainText("First version Thoth saw");
  // The one before Current is selected and compared with the page now.
  await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(dialog.getByRole("region", { name: "Changes from this version to the page now" })).toContainText("Fourth.");
  await axeBoth(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // By Alt+Shift+V from the page.
  await editorOf(page).click();
  await page.keyboard.press("Alt+Shift+KeyV");
  await expect(dialog).toBeVisible();

  // Restore the first version: the page and the file are that text again, and the list says who restored what.
  await option(page, "Plan", "First version Thoth saw").click();
  await expect(dialog.getByRole("region", { name: "Changes from this version to the page now" })).toContainText("First draft.");
  await dialog.getByRole("button", { name: "Restore this version" }).click();
  await expect(dialog.getByRole("status")).toContainText("Restored the version from");
  await expect.poll(() => disk("Plan.md")).toBe("# Plan\n\nFirst draft.\n");
  await expect(options.nth(0)).toContainText("You restored the version of");
  await expect(editorOf(page)).not.toContainText("Fourth.");

  // Undo puts back the page as it was before the restore.
  await dialog.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => disk("Plan.md")).toContain("Fourth.");
  await expect(editorOf(page)).toContainText("Fourth.");

  // A restore whose write meets a newer text (another window, or a change on disk) writes nothing and says so.
  await option(page, "Plan", "First version Thoth saw").click();
  const held = bridge.holdNext("fs.rename", (args) => args["to"] === "Plan.md");
  await dialog.getByRole("button", { name: "Restore this version" }).click();
  await held.reached;
  await writeFile(join(vault, "Plan.md"), "# Plan\n\nChanged in another window.\n");
  held.release();
  await expect(dialog.getByRole("status")).toHaveText("The page changed while restoring, so nothing was restored.");
  expect(await disk("Plan.md")).toBe("# Plan\n\nChanged in another window.\n");
  await expect(editorOf(page)).toContainText("Changed in another window.");
});

test("a page deleted in the tree comes back from Deleted pages, with its text", async ({ page }) => {
  await open(page, "Beta");
  // Its first version is in the history before it is deleted.
  await page.getByRole("button", { name: "History", exact: true }).click();
  await expect(option(page, "Beta", "First version Thoth saw")).toBeVisible();
  await page.keyboard.press("Escape");

  await row(page, "Beta").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect.poll(() => trashed.length).toBe(1);
  await expect(row(page, "Beta")).toHaveCount(0);

  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("tablist", { name: "Settings sections" }).getByRole("tab", { name: "Private Space" }).click();
  await page.getByRole("button", { name: "Deleted pages…" }).click();
  const dialog = page.getByRole("dialog", { name: "Deleted pages" });
  const gone = dialog.getByRole("listbox", { name: "Deleted pages" }).getByRole("option").filter({ hasText: "Beta.md" });
  await gone.click();
  await expect(dialog.getByRole("region", { name: "The text of this version" })).toContainText("The beta page.");
  await axeBoth(page);
  // The line under the text says where it comes back, before the click.
  await expect(dialog.getByText("It comes back to Vault.")).toBeVisible();
  await dialog.getByRole("button", { name: "Bring back this version" }).click();
  // Not there until the write lands (a read that throws ends the poll at once).
  await expect.poll(() => disk("Beta.md").catch(() => "")).toContain("The beta page.");
  await expect(dialog.getByRole("button", { name: "Undo" })).toBeFocused();
  await expect(row(page, "Beta")).toBeVisible();
  await dialog.getByRole("button", { name: "Open “Beta”" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("tablist", { name: "Open pages" }).getByRole("tab", { selected: true })).toHaveText("Beta");

  // An edit, then Undo from the toast the dialog left: the page goes, and the real host keeps the edit as a version
  // named "You, before Undo".
  await editorOf(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" Edited after it came back.");
  await page.locator(".toast-viewport").getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => trashed.length).toBe(2);
  await expect(row(page, "Beta")).toHaveCount(0);

  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("tablist", { name: "Settings sections" }).getByRole("tab", { name: "Private Space" }).click();
  await page.getByRole("button", { name: "Deleted pages…" }).click();
  await gone.click();
  const kept = dialog.getByRole("radio", { name: /You, before Undo/ });
  await expect(kept).toBeVisible();
  await kept.check();
  await expect(dialog.getByRole("region", { name: "The text of this version" })).toContainText("Edited after it came back.");
});
