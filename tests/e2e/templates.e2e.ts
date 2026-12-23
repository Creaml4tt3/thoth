/**
 * Page templates (ADR-0060) on the real desktop UI (Chromium, real Rust host, the e2e bridge): a plain New page is
 * unchanged; a page just made offers templates under its title through its rename; a starter is written on first use
 * and fills the page; Undo puts the page back; "New page from template…" works with the keyboard alone; Edit opens the
 * template's page; the Thai UI writes the Thai-named starter. The row sits right under the title and what using a
 * template did is a toast with Undo. The picker previews the highlighted template beside the list, at a fixed height.
 * Home's New page in cards make a page the tree's way, one per double click. The row, the picker and Home pass the
 * accessibility check, in light and dark, and hold down to a 400 px window.
 */
import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REPO } from "../ports/harness.ts";
import { startBridge, type Bridge } from "./bridge.ts";
import { settled } from "./settled.ts";
import { buildAll } from "./setup.ts";
import { pickSpace } from "./pick-space.ts";
import { clickInEditor } from "./editor-click.ts";

let built: { dist: string; bridgeDir: string; binary: string };
let scratch: string;
let vault: string;
let bridge: Bridge;

const SHOTS = process.env.THOTH_SHOTS ?? join(REPO, "tests", ".tmp", "templates");

test.beforeAll(async () => {
  built = await buildAll();
  await mkdir(SHOTS, { recursive: true });
});

async function shoot(page: Page, name: string) {
  for (const dark of [false, true]) {
    await page.evaluate((night) => document.documentElement.setAttribute("data-theme", night ? "night" : "light"), dark);
    await settled(page);
    await page.screenshot({ path: join(SHOTS, `${name}-${dark ? "dark" : "light"}.png`) });
  }
  await page.evaluate(() => document.documentElement.removeAttribute("data-theme"));
}

async function open(page: Page, lang?: "th") {
  scratch = await realpath(await mkdtemp(join(tmpdir(), "thoth-e2e-templates-")));
  vault = join(scratch, "Vault");
  await mkdir(vault);
  await writeFile(join(vault, "Alpha.md"), "# Alpha\n");
  bridge = await startBridge({ dist: built.dist, bridgeDir: built.bridgeDir, host: { binary: built.binary, pickVault: vault, dataDir: join(scratch, "data") } });
  await page.context().route((url) => !url.href.startsWith(bridge.url), (route) => route.abort());
  await page.addInitScript(bridge.initScript);
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.goto(bridge.url);
  await pickSpace(page);
  await expect(page.getByRole("tree", { name: "Pages in this Private Space" })).toBeVisible();
  if (!lang) return;
  // The language is the app's preference; after a reload the app reopens this Private Space in it.
  await page.evaluate((l) => localStorage.setItem("thoth.desktop.lang", l), lang);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", lang);
  await expect(page.getByRole("tree")).toBeVisible();
}

test.afterEach(async ({ page }) => {
  await page.close();
  await bridge.close();
  await rm(scratch, { recursive: true, force: true });
});

const read = (path: string) => readFile(join(vault, path), "utf8");
const exists = (path: string) => stat(join(vault, path)).then(() => true, () => false);
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

async function axe(page: Page, selector: string) {
  const found: string[] = [];
  for (const dark of [false, true]) {
    await page.evaluate((night) => document.documentElement.setAttribute("data-theme", night ? "night" : "light"), dark);
    await settled(page);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).include(selector).analyze();
    found.push(...results.violations.map((v) => `${dark ? "dark" : "light"} ${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`));
  }
  await page.evaluate(() => document.documentElement.removeAttribute("data-theme"));
  return found;
}

async function newPage(page: Page, name: string) {
  await page.keyboard.press("ControlOrMeta+n");
  const field = page.getByRole("textbox", { name: /^(Rename|เปลี่ยนชื่อ)/ });
  await expect(field).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await field.fill(name);
  await page.keyboard.press("Enter");
  await expect(field).toBeHidden();
  await expect(page.getByRole("tab", { selected: true })).toHaveText(name);
}

test("a page just made starts from a starter, Undo puts it back, and the blank page is unchanged", async ({ page }) => {
  await open(page);
  await page.keyboard.press("ControlOrMeta+n");
  const field = page.getByRole("textbox", { name: "Rename Untitled" });
  await expect(field).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => read("Untitled.md").catch(() => "")).toMatch(/^---\nthoth_id: \S+\n---\n# Untitled\n$/);
  await field.fill("Design sync");
  await page.keyboard.press("Enter");
  await expect(field).toBeHidden();

  const row = page.getByRole("group", { name: "Start from a template" });
  await expect(row).toBeVisible();
  await expect(row.getByRole("button")).toHaveText(["Meeting notes", "Daily note", "Project brief", "More templates…"]);
  expect(await axe(page, ".template-row")).toEqual([]);
  // Right under the title, not under the empty editor's 40vh.
  const title = (await page.locator(".page-view h1").boundingBox())!;
  expect((await row.boundingBox())!.y - (title.y + title.height)).toBeLessThan(120);
  // The row's buttons are the shared small button (28px, --thoth-row), spaced on the 4px grid.
  for (const button of await row.getByRole("button").all()) expect((await button.boundingBox())!.height).toBe(28);
  await shoot(page, "row");
  await expect.poll(() => read("Design sync.md").catch(() => "")).toMatch(/# Design sync\n$/);
  const before = await read("Design sync.md");

  await row.getByRole("button", { name: "Meeting notes" }).click();
  // A toast, with Undo.
  await expect(page.locator(".toast").getByText(/^Started from Meeting notes\. Added Templates\/Meeting notes\.md/)).toBeVisible();
  await expect(row).toBeHidden();
  const text = await read("Design sync.md");
  expect(text).toContain("## Agenda");
  expect(text).toContain(`**When:** ${today()}`);
  expect(text.match(/thoth_id:/g)).toHaveLength(1);
  expect(await exists("Templates/Meeting notes.md")).toBe(true);
  await expect(page.locator(".page-view h1")).toHaveText("Design sync");

  await page.locator(".toast").getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".toast").getByText("The page is back as it was.")).toBeVisible();
  expect(await read("Design sync.md")).toBe(before);
});

test("a page just made is ready to write in: after its name, from the writing line and from blank space, in Blocks and Plain", async ({ page }) => {
  await open(page);
  const editor = page.getByRole("textbox", { name: "Page content" });
  // Enter on the name: the caret is on the line under the title. The templates stay until something is typed.
  await newPage(page, "First");
  await expect(editor).toBeFocused();
  await expect(page.getByRole("group", { name: "Start from a template" })).toBeVisible();
  await page.keyboard.type("Straight in");
  await expect(page.getByRole("group", { name: "Start from a template" })).toHaveCount(0);
  await expect.poll(() => read("First.md")).toMatch(/\n# First\n\nStraight in\n$/);
  // Escape keeps the name "Untitled" and goes to the page as well.
  await page.keyboard.press("ControlOrMeta+n");
  await expect(page.getByRole("textbox", { name: "Rename Untitled" })).toBeFocused();
  await expect(page.getByRole("button", { name: "Start writing…" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(editor).toBeFocused();
  await page.keyboard.type("After Escape");
  await expect.poll(() => read("Untitled.md")).toMatch(/\n# Untitled\n\nAfter Escape\n$/);
  // The writing line, while the name is still being typed: the name is kept and the text goes to the page.
  await page.keyboard.press("ControlOrMeta+n");
  await page.getByRole("textbox", { name: "Rename Untitled 2" }).fill("Clicked");
  await page.getByRole("button", { name: "Start writing…" }).click();
  await expect(page.getByRole("tab", { selected: true })).toHaveText("Clicked");
  await expect(editor).toBeFocused();
  await page.keyboard.type("From the line");
  await expect.poll(() => read("Clicked.md").catch(() => "")).toMatch(/\n# Clicked\n\nFrom the line\n$/);
  // Blank space far under the templates, after focus went elsewhere.
  await newPage(page, "Space");
  await page.getByRole("button", { name: "Search" }).first().focus();
  await page.mouse.click(700, 700);
  await expect(editor).toBeFocused();
  // Plain mode: the same line, and nothing is written until something is typed.
  const before = await read("Space.md");
  await page.getByRole("button", { name: "Plain" }).click();
  await page.mouse.click(700, 700);
  await expect(editor).toBeFocused();
  expect(await read("Space.md")).toBe(before);
  await page.keyboard.type("Plainly");
  await expect.poll(() => read("Space.md")).toMatch(/\n# Space\n+Plainly\n?$/);
  // Typed right after Enter, with Plain as the default.
  await page.evaluate(() => localStorage.setItem("thoth.editor.defaultMode", "plain"));
  await page.keyboard.press("ControlOrMeta+n");
  await expect(page.getByRole("textbox", { name: /^Rename/ })).toBeFocused();
  await page.keyboard.type("Quick");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Typed at once");
  await expect(page.getByRole("tab", { selected: true })).toHaveText("Quick");
  await expect(page.locator(".cm-content")).toBeFocused();
  await expect.poll(() => read("Quick.md")).toMatch(/\n# Quick\n+Typed at once\n?$/);
});

test("a click on a page still being renamed writes in it once it has its name, and focus that went elsewhere stays there", async ({ page }) => {
  await open(page);
  const editor = page.getByRole("textbox", { name: "Page content" });
  const field = page.getByRole("textbox", { name: /^Rename/ });
  // The old editor saves to a file that is about to move: nothing may be typed there, from the line or from the title.
  for (const [name, target] of [["Line", page.getByRole("button", { name: "Start writing…" })], ["Title", page.locator(".page-view h1")]] as const) {
    await page.keyboard.press("ControlOrMeta+n");
    await expect(field).toBeFocused();
    await field.fill(name);
    const held = bridge.holdNext("fs.rename", (args) => args["to"] === `${name}.md`);
    // By place: the locked title lets the click through to the page.
    const box = (await target.boundingBox())!;
    await page.mouse.click(box.x + 20, box.y + box.height / 2);
    await held.reached;
    await page.keyboard.type(name === "Line" ? "Kept" : "Lost");
    held.release();
    await expect(page.getByRole("tab", { selected: true })).toHaveText(name);
    await expect(editor).toBeFocused();
    await expect(page.locator(".prose > p")).toHaveCount(1);
    await expect(page.getByRole("tab", { selected: true })).toHaveText(name);
    if (name === "Title") await page.keyboard.type("Kept");
    await expect.poll(() => read(`${name}.md`)).toMatch(new RegExp(`\\n# ${name}\\n\\nKept\\n$`));
  }
  // A name that is taken: the page is not locked, and the line still writes.
  await page.keyboard.press("ControlOrMeta+n");
  await expect(field).toBeFocused();
  await field.fill("Line");
  await page.getByRole("button", { name: "Start writing…" }).click();
  await expect(page.locator(".tree-rename-problem")).toBeVisible();
  await page.getByRole("button", { name: "Start writing…" }).click();
  await expect(editor).toBeFocused();
  await field.focus();
  await page.keyboard.press("Escape");
  await expect(field).toBeHidden();
  // An older page renamed with F2, its text clicked before the file has moved: nothing is typed into the old file.
  await page.locator(".private-tree").getByRole("treeitem", { name: "Alpha" }).click();
  await expect(page.locator(".page-view h1")).toHaveText("Alpha");
  await page.locator(".private-tree").getByRole("treeitem", { name: "Alpha" }).focus();
  await page.keyboard.press("F2");
  await expect(field).toBeFocused();
  await field.fill("Beta");
  const moving = bridge.holdNext("fs.rename", (args) => args["to"] === "Beta.md");
  const title = (await page.locator(".page-view h1").boundingBox())!;
  await page.mouse.click(title.x + 20, title.y + title.height / 2);
  await moving.reached;
  await page.keyboard.type("Lost");
  // Nor by another rename that starts and ends meanwhile.
  await page.locator(".private-tree").getByRole("treeitem", { name: "Line" }).focus();
  await page.keyboard.press("F2");
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await page.locator(".page-view h1").click();
  await page.keyboard.type("Lost");
  await expect(page.locator(".page-view h1")).toHaveText("Alpha");
  moving.release();
  await expect(page.getByRole("tab", { selected: true })).toHaveText("Beta");
  await page.locator(".page-view h1").click();
  await expect(editor).toBeFocused();
  // The palette opened meanwhile keeps the focus.
  await page.keyboard.press("ControlOrMeta+n");
  await expect(field).toBeFocused();
  await field.fill("Palette");
  const held = bridge.holdNext("fs.rename", (args) => args["to"] === "Palette.md");
  await page.keyboard.press("Enter");
  await held.reached;
  await page.keyboard.press("ControlOrMeta+k");
  const search = page.getByRole("combobox").first();
  await expect(search).toBeFocused();
  held.release();
  await expect(page.getByRole("tab", { selected: true })).toHaveText("Palette");
  await page.waitForTimeout(500);
  await expect(search).toBeFocused();
});

test("what is typed before a new page has its name goes into it", async ({ page }) => {
  await open(page);
  const editor = page.getByRole("textbox", { name: "Page content" });
  const field = page.getByRole("textbox", { name: /^Rename/ });
  const start = async (name: string) => {
    await page.keyboard.press("ControlOrMeta+n");
    await expect(field).toBeFocused();
    await page.keyboard.type(name);
    const held = bridge.holdNext("fs.rename", (args) => args["to"] === `${name}.md`);
    await page.keyboard.press("Enter");
    return held;
  };
  // Typed at full speed, two lines, one of them a list: as in the page itself.
  let held = await start("Fast");
  await page.keyboard.type("First สวัสดี");
  await page.keyboard.press("Enter");
  await page.keyboard.type("- item");
  await held.reached;
  held.release();
  await expect(editor).toBeFocused();
  await page.keyboard.type(" more");
  await expect.poll(() => read("Fast.md")).toMatch(/\n# Fast\n\nFirst สวัสดี\n\n- item more\n$/);
  // A name that is refused gives the field back, and what was typed waits.
  await page.keyboard.press("ControlOrMeta+n");
  await expect(field).toBeFocused();
  await page.keyboard.type("Fast");
  await page.keyboard.press("Enter");
  await expect(page.locator(".tree-rename-problem")).toBeVisible();
  await expect(field).toBeFocused();
  await page.keyboard.type("er");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Right away");
  await expect(page.getByRole("tab", { selected: true })).toHaveText("Faster");
  await expect.poll(() => read("Faster.md")).toMatch(/\n# Faster\n\nRight away\n$/);
  // Another page asked for meanwhile: each keeps its own words.
  held = await start("One");
  await page.keyboard.type("for one");
  await held.reached;
  await page.keyboard.press("ControlOrMeta+n");
  held.release();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("Untitled");
  await page.keyboard.type("Two");
  await page.keyboard.press("Enter");
  await page.keyboard.type("for two");
  await expect(page.getByRole("tab", { selected: true })).toHaveText("Two");
  await expect.poll(() => read("Two.md")).toMatch(/\n# Two\n\nfor two\n$/);
  await page.locator(".private-tree").getByRole("treeitem", { name: "One" }).click();
  await expect.poll(() => read("One.md")).toMatch(/\n# One\n\nfor one\n$/);
  await expect(page.locator(".type-ahead")).toHaveCount(0);
});

test("a page being renamed from the palette takes no change, typed or by a command", async ({ page }) => {
  await open(page);
  const tree = page.locator(".private-tree");
  const command = async (text: string) => {
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type(`>${text}`);
    await page.keyboard.press("Enter");
  };
  await writeFile(join(vault, "Words.md"), "# Words\n\nwords\n");
  await tree.getByRole("treeitem", { name: "Words" }).click();
  await expect(page.locator(".prose > p")).toHaveText("words");
  // The palette's Rename, closed with Cancel while it runs; then a style, and typing.
  await command("rename page");
  await expect(page.getByRole("dialog").getByRole("textbox")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Beta");
  const held = bridge.holdNext("fs.rename", (args) => args["to"] === "Beta.md");
  await page.keyboard.press("Enter");
  await held.reached;
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.locator(".prose > p").dblclick({ position: { x: 12, y: 12 } });
  await expect.poll(() => page.evaluate(() => getSelection()!.toString().trim())).toBe("words");
  await page.keyboard.press("ControlOrMeta+b");
  await page.locator(".prose > p").click();
  await page.keyboard.type("Lost");
  await expect(page.locator(".prose > p")).toHaveText("words");
  await expect(page.locator(".prose strong")).toHaveCount(0);
  held.release();
  await expect(page.getByRole("tab", { selected: true })).toHaveText("Beta");
  await clickInEditor(page.locator(".prose"), "words");
  await page.keyboard.press("End");
  await page.keyboard.type(" more");
  await expect.poll(() => read("Beta.md")).toBe("# Beta\n\nwords more\n");
  expect(await exists("Words.md")).toBe(false);
});

test("the empty line under a new page's title is kept across modes and tabs", async ({ page }) => {
  await open(page);
  const editor = page.getByRole("textbox", { name: "Page content" });
  await newPage(page, "Modes");
  await expect(editor).toBeFocused();
  await page.getByRole("button", { name: "Plain" }).click();
  await expect(page.locator(".cm-content")).toBeFocused();
  await page.getByRole("button", { name: "Blocks" }).click();
  await expect(page.locator(".prose")).toBeFocused();
  await page.keyboard.type("Under");
  await expect.poll(() => read("Modes.md")).toMatch(/\n# Modes\n\nUnder\n$/);
  await newPage(page, "Tabs");
  await expect(editor).toBeFocused();
  await page.keyboard.press("ControlOrMeta+t");
  await expect(page.locator(".page-view h1")).toHaveCount(0);
  await page.getByRole("tab", { name: "Tabs" }).click();
  await expect(page.locator(".page-view h1")).toHaveText("Tabs");
  await expect(page.locator(".prose > p")).toHaveCount(1);
  // One empty line, not the page's own and "Start writing…" under it.
  await expect(page.getByRole("button", { name: "Start writing…" })).toHaveCount(0);
  await page.locator(".prose > p").click();
  await page.keyboard.type("Back");
  await expect.poll(() => read("Tabs.md")).toMatch(/\n# Tabs\n\nBack\n$/);
});

test("only blank space writes: not the picker's own text, not a selection's end; and no line while a template is filled in", async ({ page }) => {
  await open(page);
  const editor = page.getByRole("textbox", { name: "Page content" });
  await newPage(page, "Blank");
  await expect(editor).toBeFocused();
  await page.getByRole("button", { name: "More templates…" }).click();
  const picker = page.getByRole("dialog", { name: "Choose a template" });
  await expect(picker).toBeVisible();
  await picker.locator(".template-sheet").click();
  await expect(editor).not.toBeFocused();
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  // A selection of the title that ends in the margin stays.
  const title = (await page.locator(".page-view h1").boundingBox())!;
  await page.mouse.move(title.x + 2, title.y + title.height / 2);
  await page.mouse.down();
  await page.mouse.move(title.x + 60, title.y + title.height / 2, { steps: 4 });
  await page.mouse.move(700, 700, { steps: 4 });
  await page.mouse.up();
  expect(await page.evaluate(() => getSelection()!.toString())).toContain("Blank");

  await page.keyboard.press("ControlOrMeta+Alt+n");
  await expect(picker).toBeVisible();
  await page.keyboard.type("weekly");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "Rename Untitled" })).toBeFocused();
  const held = bridge.holdNext("fs.rename", (args) => String(args["to"]).startsWith("Templates/"));
  await page.keyboard.press("Enter");
  await held.reached;
  await expect(page.locator(".template-write")).toHaveCount(0);
  held.release();
  await expect.poll(() => read("Untitled.md")).toContain("## Top three for next week");
});

test("with the starters hidden, the writing line is right under the title", async ({ page }) => {
  await open(page);
  await page.evaluate((root) => localStorage.setItem(`thoth.desktop.startersHidden.${root}`, "1"), vault);
  await page.reload();
  await expect(page.getByRole("tree", { name: "Pages in this Private Space" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+n");
  const line = page.getByRole("button", { name: "Start writing…" });
  await expect(line).toBeVisible();
  await expect(page.getByRole("group", { name: "Start from a template" })).toHaveCount(0);
  const title = (await page.locator(".page-view h1").boundingBox())!;
  expect((await line.boundingBox())!.y - (title.y + title.height)).toBeLessThan(60);
});

test("New page from template with the keyboard only, and Edit opens the template's page", async ({ page }) => {
  await open(page);
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type(">new page from template");
  await page.keyboard.press("Enter");
  const picker = page.getByRole("dialog", { name: "Choose a template" });
  await expect(picker).toBeVisible();
  // The preview of the highlighted template beside the list; the dialog keeps its height as the highlight moves.
  const sheet = picker.locator(".template-sheet");
  await expect(picker.getByRole("complementary", { name: "Preview of Meeting notes" })).toBeVisible();
  await expect(sheet).toContainText("Garden app kickoff");
  // Its layout height: the box is scaled while the dialog opens.
  const height = await picker.evaluate((el) => (el as HTMLElement).offsetHeight);
  for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowDown");
  await expect(picker.getByRole("complementary", { name: "Preview of To-do list" })).toBeVisible();
  expect(await picker.evaluate((el) => (el as HTMLElement).offsetHeight)).toBe(height);
  await expect(picker.getByText("Loading the preview…")).toHaveCount(0);
  await page.keyboard.press("Home");
  expect(await axe(page, ".modal")).toEqual([]);
  await shoot(page, "picker");
  await page.keyboard.type("weekly");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(picker).toBeHidden();
  const field = page.getByRole("textbox", { name: "Rename Untitled" });
  await expect(field).toBeFocused();
  await field.fill("Week 49");
  await page.keyboard.press("Enter");
  await expect.poll(() => read("Week 49.md").catch(() => "")).toContain("## Top three for next week");
  expect(await read("Week 49.md")).toContain("# Week 49\n");
  await expect(page.getByRole("group", { name: "Start from a template" })).toHaveCount(0);

  // The shortcut opens the same picker; Edit writes the starter and opens it.
  await page.locator(".private-tree").getByRole("treeitem", { name: "Alpha" }).click();
  await page.keyboard.press("ControlOrMeta+Alt+n");
  await expect(picker).toBeVisible();
  await page.keyboard.type("to-do");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Edit To-do list" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(picker).toBeHidden();
  await expect(page.getByRole("tab", { selected: true })).toHaveText("To-do list");
  expect(await read("Templates/To-do list.md")).toContain("## Waiting on");
  await expect(page.getByRole("textbox", { name: /^Rename/ })).toHaveCount(0);
});

test("in Thai the row is Thai and the Thai-named starter is written", async ({ page }) => {
  await open(page, "th");
  await newPage(page, "ประชุมทีม");
  const row = page.getByRole("group", { name: "เริ่มจากแม่แบบ" });
  await expect(row).toBeVisible();
  expect(await axe(page, ".template-row")).toEqual([]);
  await row.getByRole("button", { name: "บันทึกการประชุม" }).click();
  await expect(page.locator(".toast").getByText(/^เริ่มจาก บันทึกการประชุม แล้ว/)).toBeVisible();
  expect(await exists("Templates/บันทึกการประชุม.md")).toBe(true);
  expect(await read("ประชุมทีม.md")).toContain("## วาระ");
});

test("Home's cards make a page the tree's way, one per double click, filled from the template after its name", async ({ page }) => {
  await open(page);
  await page.keyboard.press("ControlOrMeta+t");
  const cards = page.getByRole("group", { name: "New page in" });
  await expect(cards.getByRole("button")).toHaveCount(4);
  await expect(cards.locator(".home-card-name")).toHaveText(["Blank page", "Start today's page", "Meeting notes", "Daily note"]);
  expect(await axe(page, ".home")).toEqual([]);
  await shoot(page, "home");

  await cards.getByRole("button", { name: /^Meeting notes/ }).dblclick();
  const field = page.getByRole("textbox", { name: "Rename Untitled" });
  await expect(field).toBeFocused();
  await field.fill("Kickoff");
  await page.keyboard.press("Enter");
  await expect.poll(() => read("Kickoff.md").catch(() => "")).toContain("## Agenda");
  expect(await exists("Untitled.md")).toBe(false);
  expect(await exists("Untitled 2.md")).toBe(false);
  await expect(page.locator(".toast").getByText(/^Started from Meeting notes\./)).toBeVisible();
});

test("Home and the picker hold down to a 400 px window, and in Thai", async ({ page }) => {
  await open(page, "th");
  await page.setViewportSize({ width: 400, height: 760 });
  await page.keyboard.press("ControlOrMeta+t");
  const home = page.getByTestId("home");
  await expect(home.locator(".home-card")).toHaveCount(4);
  // Nothing wider than the window, and no Thai line clipped in its box.
  expect(await home.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const clipped = await home.evaluate((el) =>
    [...el.querySelectorAll<HTMLElement>(".home-card-name, .home-place-name, .home-row-title, h1, h2")].filter((t) => t.scrollHeight > t.clientHeight + 1).map((t) => t.textContent),
  );
  expect(clipped).toEqual([]);
  expect(await axe(page, ".home")).toEqual([]);
  await shoot(page, "home-400-th");
  await page.keyboard.press("ControlOrMeta+Alt+n");
  const picker = page.getByRole("dialog", { name: "เลือกแม่แบบ" });
  await expect(picker).toBeVisible();
  const [list, preview] = await Promise.all([picker.locator(".template-side").boundingBox(), picker.locator(".template-preview").boundingBox()]);
  // The preview goes under the list.
  expect(preview!.y).toBeGreaterThanOrEqual(list!.y + list!.height - 1);
  // Everything fits in the dialog: nothing to scroll to, Use included.
  expect(await picker.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  await expect(picker.getByRole("button", { name: /^ใช้ / })).toBeInViewport({ ratio: 1 });
  await shoot(page, "picker-400-th");
});
