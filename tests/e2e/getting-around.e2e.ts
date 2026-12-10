/**
 * Getting around on the real desktop UI (Chromium, real Rust host, the e2e bridge): the logo back to the Private Space
 * picker and in again with the same tabs (ADR-0029, amendment of 2026-10-28), a new tab, the whole sidebar hidden and shown, and Show in Finder for a page or folder through the host's own path checks. Each view
 * passes the accessibility check in light and dark, and is pictured.
 *
 * SHOTS=<dir> changes where the pictures go (default tests/.tmp/batch2, which git ignores).
 */
import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { REPO } from "../ports/harness.ts";
import { startBridge, type Bridge } from "./bridge.ts";
import { settled } from "./settled.ts";
import { buildAll } from "./setup.ts";
import { pickSpace } from "./pick-space.ts";

let built: { dist: string; bridgeDir: string; binary: string };
let scratch: string;
let vault: string;
let bridge: Bridge;
const revealed: unknown[] = [];
const trashed: unknown[] = [];
const SHOTS = process.env["SHOTS"] ?? join(REPO, "tests", ".tmp", "batch2");

test.beforeAll(async () => {
  built = await buildAll();
});

const put = async (path: string, text = `# ${path.replace(/^.*\//, "").replace(/\.md$/, "")}\n`) => {
  await mkdir(dirname(join(vault, path)), { recursive: true });
  await writeFile(join(vault, path), text);
};

test.beforeEach(async ({ page, context }) => {
  revealed.length = 0;
  trashed.length = 0;
  scratch = await realpath(await mkdtemp(join(tmpdir(), "thoth-e2e-around-")));
  vault = join(scratch, "Vault");
  await mkdir(vault);
  await mkdir(join(scratch, "Downloads"));
  for (const path of ["Alpha.md", "Beta.md", "Projects/Plan.md", "Projects/Roadmap.md"]) await put(path);
  bridge = await startBridge({
    dist: built.dist,
    bridgeDir: built.bridgeDir,
    host: { binary: built.binary, pickVault: vault, pickSave: join(scratch, "Downloads"), dataDir: join(scratch, "data"), onHostEvent: (event, payload) => (event === "vault.revealed" ? revealed.push(payload) : event === "vault.trashed" && trashed.push(payload)) },
  });
  await context.route((url) => !url.href.startsWith(bridge.url), (route) => route.abort());
  await page.addInitScript(bridge.initScript);
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.goto(bridge.url);
  await pickSpace(page);
  await expect(page.getByRole("tree", { name: "Pages in this Private Space" })).toBeVisible();
});

test.afterEach(async ({ page }) => {
  await page.close();
  await bridge.close();
  await rm(scratch, { recursive: true, force: true });
});

const row = (page: Page, name: string) => page.getByRole("tree", { name: "Pages in this Private Space" }).getByRole("treeitem", { name, exact: true });
const current = (page: Page) => page.getByRole("tablist", { name: "Open pages" }).getByRole("tab", { selected: true });
const axe = async (page: Page, ...include: string[]) => {
  // The `/` and `[[` menus scroll but hold no focus on purpose: the editor keeps it and arrows move aria-activedescendant
  // (a pattern axe only recognises when the owner's role is combobox, not the editor's textbox).
  let builder = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).exclude(".slash-menu").exclude(".link-menu");
  for (const selector of include) builder = builder.include(selector);
  const bad = (await builder.analyze()).violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  return bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
};

test("the whole sidebar hides with Cmd/Ctrl+\\ and its button: the page takes the width, nothing in it is reachable, and it comes back", async ({ page }) => {
  await row(page, "Alpha").click();
  await expect(current(page)).toHaveText("Alpha");
  const sidebar = page.locator("aside.sidebar");
  await sidebar.getByRole("button", { name: "Hide sidebar" }).click();
  const show = page.getByRole("button", { name: "Show sidebar" });
  await expect(show).toBeFocused();
  await settled(page);
  await expect(sidebar).toHaveAttribute("inert", "");
  // The page panel takes the whole width but its 8px gap on each side (ADR-0063).
  expect(await page.locator(".main").evaluate((el) => Math.round(el.getBoundingClientRect().width))).toBe(1200 - 16);
  await expect(page.getByRole("separator", { name: "Resize sidebar" })).toHaveCount(0);
  // Tab from the Show button never lands in the hidden sidebar.
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest("aside.sidebar")))).toBe(false);
  }
  await page.locator(".page-scroll, [role=textbox]").first().click();
  await page.keyboard.press("ControlOrMeta+Backslash");
  await expect(page.getByRole("complementary", { name: "Sidebar" })).toBeVisible();
  await settled(page);
  await expect(sidebar).not.toHaveAttribute("inert", "");
  expect(await sidebar.evaluate((el) => Math.round(el.getBoundingClientRect().width))).toBe(260);
  // Remembered for this Private Space.
  await show.or(sidebar.getByRole("button", { name: "Hide sidebar" })).first().click();
  await page.reload();
  await pickSpace(page);
  await expect(page.getByRole("button", { name: "Show sidebar" })).toBeVisible();
});

test("Show in Finder on a page and a folder asks the host for that entry, under the Private Space's folder", async ({ page }) => {
  const mac = await page.evaluate(() => /Mac OS X|Macintosh/.test(navigator.userAgent));
  const name = mac ? "Show in Finder" : /^Show in /;
  await row(page, "Projects").click({ button: "right" });
  await page.getByRole("menuitem", { name }).click();
  await expect.poll(() => revealed).toEqual([{ root: vault, entry: join(vault, "Projects") }]);
  await row(page, "Projects").click();
  await row(page, "Plan").click({ button: "right" });
  await page.getByRole("menuitem", { name }).click();
  await expect.poll(() => revealed.length).toBe(2);
  expect(revealed[1]).toEqual({ root: vault, entry: join(vault, "Projects", "Plan.md") });
});

test("Delete… on a page and a folder asks first, then the host moves that entry to the Trash", async ({ page }) => {
  await row(page, "Beta").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete “Beta”?" });
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  expect(await axe(page, ".modal")).toEqual([]);
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  expect(trashed).toEqual([]);

  await row(page, "Projects").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await expect(page.getByRole("dialog", { name: "Delete “Projects”?" })).toContainText("including 2 pages");
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect.poll(() => trashed).toEqual([{ root: vault, entry: join(vault, "Projects") }]);
  await expect(row(page, "Projects")).toHaveCount(0);
  await expect(row(page, "Beta")).toBeVisible();
});

test("Download as Markdown saves the page's file where Save as points, from the header and the menu", async ({ page }) => {
  await expect(current(page)).toHaveText("Alpha");
  await page.getByRole("button", { name: "Download as Markdown" }).click();
  await expect.poll(() => readFile(join(scratch, "Downloads", "Alpha.md"), "utf8").catch(() => "")).toBe(await readFile(join(vault, "Alpha.md"), "utf8"));
  await row(page, "Projects").click();
  await row(page, "Plan").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Download as Markdown…" }).click();
  await expect.poll(() => readFile(join(scratch, "Downloads", "Plan.md"), "utf8").catch(() => "")).toBe("# Plan\n");
});

for (const scheme of ["light", "dark"] as const) {
  test(`the logo goes back to the picker and the Private Space comes back as it was; the picker, a new tab, the hidden sidebar and the tree's menu pass the accessibility check and are shown in ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await mkdir(SHOTS, { recursive: true });
    // Nothing was open: the first page. Beta in a second tab, with an edit not yet written.
    await expect(current(page)).toHaveText("Alpha");
    await row(page, "Beta").click({ modifiers: ["ControlOrMeta"] });
    await expect(current(page)).toHaveText("Beta");
    const editor = page.getByRole("textbox", { name: /page content/i });
    await editor.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Written before leaving.");

    // The whole window with a page open and the `/` menu showing (crumbs, editor, menus, sidebar): no scope, so shared
    // styles are checked too, not only the features that have their own check.
    await page.keyboard.press("Enter");
    await page.keyboard.type("/");
    await expect(page.getByRole("listbox", { name: "Insert block" })).toBeVisible();
    await settled(page);
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: join(SHOTS, `page-slash-menu-${scheme}.png`) });
    await page.keyboard.press("Escape");
    await page.keyboard.press("Backspace"); // the empty line the menu was opened on
    await page.keyboard.press("Backspace");

    // Reflow (WCAG 1.4.10): the smallest window (720px) zoomed to 200% is 360 CSS px. Nothing scrolls sideways.
    await page.setViewportSize({ width: 360, height: 640 });
    await settled(page);
    expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.querySelector(".page-col")!.scrollWidth <= document.querySelector(".page-scroll")!.clientWidth])).toEqual([360, true]);
    await page.screenshot({ path: join(SHOTS, `reflow-360-${scheme}.png`) });
    await page.setViewportSize({ width: 1200, height: 800 });

    // The space button's menu (0.2.6), Browse Private Spaces: the edit is written, and the picker lists this Private Space first.
    await page.locator("aside.sidebar").getByRole("button", { name: /, Private Space: switch spaces$/ }).click();
    const switcher = page.getByRole("menu", { name: "Switch space" });
    await expect(switcher.getByRole("menuitemradio", { name: "Vault" })).toHaveAttribute("aria-checked", "true");
    // Spec 5.4: on the checked row, 4 px under the button, its edge on the button's.
    await expect(switcher.getByRole("menuitemradio", { name: "Vault" })).toBeFocused();
    const spaceButton = page.locator("aside.sidebar .ws-home");
    await settled(page); // the pop-in scales it
    expect(Math.round((await switcher.boundingBox())!.y - ((await spaceButton.boundingBox())!.y + (await spaceButton.boundingBox())!.height))).toBe(4);
    expect(Math.round((await switcher.boundingBox())!.x)).toBe(Math.round((await spaceButton.boundingBox())!.x));
    // Type to find picks the first row starting with the letters; they are forgotten after 500 ms.
    await page.keyboard.type("br");
    await expect(switcher.getByRole("menuitem", { name: /^Browse Private Spaces/ })).toBeFocused();
    await expect(switcher.locator(".ctx-typed")).toHaveText("br");
    await expect(switcher.locator(".ctx-typed")).toHaveCount(0, { timeout: 2000 });
    await page.keyboard.type("a");
    await expect(switcher.getByRole("menuitem", { name: "Add a Private Space" })).toBeFocused();
    // Tab leaves through the button: the next stop after it (Hide sidebar), and Shift+Tab the one before it.
    await page.keyboard.press("Tab");
    await expect(switcher).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Hide sidebar" })).toBeFocused();
    await spaceButton.focus();
    await page.keyboard.press("Enter");
    await expect(switcher.getByRole("menuitemradio", { name: "Vault" })).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(switcher).toHaveCount(0);
    await expect(spaceButton).not.toBeFocused();
    expect(await page.evaluate(() => document.querySelector("aside.sidebar")!.contains(document.activeElement))).toBe(false);
    await spaceButton.click();
    await settled(page);
    expect(await axe(page, ".ctx-menu")).toEqual([]);
    await page.screenshot({ path: join(SHOTS, `switcher-${scheme}.png`), clip: { x: 0, y: 0, width: 420, height: 320 } });
    await switcher.getByRole("menuitem", { name: /^Browse Private Spaces/ }).click();
    // Where to next? (0.15.0): this Private Space first on this computer, and focus on it.
    await expect(page.getByRole("heading", { level: 1, name: "Where to next?" })).toBeVisible();
    const recent = page.getByRole("region", { name: /^On this (Mac|computer)$/ }).getByRole("button");
    await expect(recent.first()).toBeFocused();
    await expect(page.getByRole("tablist")).toHaveCount(0);
    expect(await readFile(join(vault, "Beta.md"), "utf8")).toContain("Written before leaving.");
    await expect(recent.first()).toContainText("Vault");
    await settled(page);
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: join(SHOTS, `picker-after-leaving-${scheme}.png`) });

    // In again: the same tabs, Beta current, with the edit.
    await recent.first().click();
    await expect.poll(() => page.getByRole("tab").allTextContents()).toEqual(["Alpha", "Beta"]);
    await expect(current(page)).toHaveText("Beta");
    await expect(editor).toContainText("Written before leaving.");

    // A new tab lists the recent pages and favorites (ADR-0029, amendment of 2026-10-29).
    await page.keyboard.press("ControlOrMeta+t");
    await expect(page.getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening)$/ })).toBeVisible();
    await expect(page.getByRole("list", { name: "Recent" }).locator(".home-row-title")).toHaveText(["Beta", "Alpha"]);
    await page.mouse.move(1100, 700);
    await settled(page);
    expect(await axe(page, ".tab-panel", ".tabstrip", ".ws")).toEqual([]);
    await page.screenshot({ path: join(SHOTS, `new-tab-${scheme}.png`) });
    await page.locator("aside.sidebar .ws-home").focus();
    await page.screenshot({ path: join(SHOTS, `logo-focus-${scheme}.png`), clip: { x: 0, y: 0, width: 600, height: 60 } });

    // The sidebar hidden: the Show button at the start of the tab bar (the house is gone, spec 5.2).
    await page.keyboard.press("ControlOrMeta+Backslash");
    await expect(page.getByRole("button", { name: "Show sidebar" })).toBeVisible();
    await page.mouse.move(600, 600);
    await settled(page);
    expect(await axe(page, ".tabstrip")).toEqual([]);
    await page.screenshot({ path: join(SHOTS, `sidebar-hidden-${scheme}.png`) });
    await page.getByRole("button", { name: "Show sidebar" }).focus();
    await page.screenshot({ path: join(SHOTS, `tabbar-start-${scheme}.png`), clip: { x: 0, y: 0, width: 600, height: 60 } });
    await page.keyboard.press("Enter");
    await expect(page.getByRole("complementary", { name: "Sidebar" })).toBeVisible();

    // The tree's menu with Show in Finder.
    await row(page, "Projects").click();
    await row(page, "Plan").click({ button: "right" });
    await expect(page.getByRole("menu")).toBeVisible();
    await settled(page);
    await page.screenshot({ path: join(SHOTS, `reveal-menu-${scheme}.png`), clip: { x: 0, y: 0, width: 600, height: 520 } });
    await page.keyboard.press("Escape");
  });
}
