/**
 * Page templates (ADR-0060) on the real desktop UI (Chromium, real Rust host, the e2e bridge): a plain New page is
 * unchanged; a page just made offers templates under its title through its rename; a starter is written on first use
 * and fills the page; Undo puts the page back; "New page from template…" works with the keyboard alone; Edit opens the
 * template's page; the Thai UI writes the Thai-named starter. The row and the picker pass the accessibility check, in
 * light and dark.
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
  // The row's buttons are the shared small button (28px, --thoth-row), spaced on the 4px grid.
  for (const button of await row.getByRole("button").all()) expect((await button.boundingBox())!.height).toBe(28);
  await shoot(page, "row");
  await expect.poll(() => read("Design sync.md").catch(() => "")).toMatch(/# Design sync\n$/);
  const before = await read("Design sync.md");

  await row.getByRole("button", { name: "Meeting notes" }).click();
  await expect(page.getByText(/^Started from Meeting notes\. Added Templates\/Meeting notes\.md/)).toBeVisible();
  await expect(row).toBeHidden();
  const text = await read("Design sync.md");
  expect(text).toContain("## Agenda");
  expect(text).toContain(`**When:** ${today()}`);
  expect(text.match(/thoth_id:/g)).toHaveLength(1);
  expect(await exists("Templates/Meeting notes.md")).toBe(true);
  await expect(page.locator(".page-view h1")).toHaveText("Design sync");

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("The page is back as it was.")).toBeVisible();
  expect(await read("Design sync.md")).toBe(before);
});

test("New page from template with the keyboard only, and Edit opens the template's page", async ({ page }) => {
  await open(page);
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type(">new page from template");
  await page.keyboard.press("Enter");
  const picker = page.getByRole("dialog", { name: "Choose a template" });
  await expect(picker).toBeVisible();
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
  await expect(page.getByText(/^เริ่มจาก บันทึกการประชุม แล้ว/)).toBeVisible();
  expect(await exists("Templates/บันทึกการประชุม.md")).toBe(true);
  expect(await read("ประชุมทีม.md")).toContain("## วาระ");
});
