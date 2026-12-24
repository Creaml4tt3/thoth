/**
 * Lists, headings, styles and tags are seen as they are pasted and typed (ADR-0069), in the real desktop UI with files
 * on disk: a chat answer pasted, undone and redone; the same typed by hand; a web page's bold and checkboxes; and what
 * is left alone (a code block, Plain mode, Cmd/Ctrl+Shift+V).
 */
import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startBridge, type Bridge } from "./bridge.ts";
import { clickInEditor } from "./editor-click.ts";
import { pickSpace } from "./pick-space.ts";
import { buildAll } from "./setup.ts";

let built: { dist: string; bridgeDir: string; binary: string };
let scratch: string;
let vault: string;
let bridge: Bridge;

test.beforeAll(async () => {
  built = await buildAll();
});

test.beforeEach(async ({ page }) => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), "thoth-e2e-detect-")));
  vault = join(scratch, "Vault");
  await mkdir(vault);
  await writeFile(join(vault, "Notes.md"), "# Notes\n\nHere\n");
  bridge = await startBridge({ dist: built.dist, bridgeDir: built.bridgeDir, host: { binary: built.binary, pickVault: vault, dataDir: join(scratch, "data") } });
  await page.addInitScript(bridge.initScript);
  await page.goto(bridge.url);
  await pickSpace(page);
});

test.afterEach(async ({ page }) => {
  await page.close();
  await bridge.close();
  await rm(scratch, { recursive: true, force: true });
});

/** What the browser sends for Cmd/Ctrl+V with these on the clipboard. */
async function paste(page: Page, plain: string, html?: string) {
  await page.evaluate(
    ([text, rich]) => {
      const data = new DataTransfer();
      data.setData("text/plain", text!);
      if (rich) data.setData("text/html", rich);
      document.activeElement!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    },
    [plain, html] as const,
  );
}

/** The Notes page, with the caret on a new line under "Here". */
async function openNotes(page: Page) {
  const tree = page.getByRole("tree", { name: "Pages in this Private Space" });
  const start = page.getByRole("button", { name: /start writing/i });
  await expect(tree.or(start)).toBeVisible();
  if (await start.isVisible()) await start.click();
  await tree.getByRole("treeitem", { name: "Notes" }).click();
  const box = page.getByRole("textbox", { name: /page content/i });
  await expect(box).toContainText("Here");
  await clickInEditor(box, "Here");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  return box;
}

/** The page on disk after a save, under "Here". */
async function saved(page: Page, text: string) {
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => readFile(join(vault, "Notes.md"), "utf8")).toBe(`# Notes\n\nHere\n${text}`);
}

test("a chat answer pasted as text becomes a heading, lists and styles; one undo gives the text back", async ({ page }) => {
  const box = await openNotes(page);
  await paste(page, "## แผนงาน\n\n• **ซื้อ** นม\n• อ่าน `log`\n\n1) First\n2) Second\n\n- [ ] ส่ง #งานที่บ้าน\n- [x] Done");
  await expect(box.getByRole("heading", { name: "แผนงาน" })).toBeVisible();
  await expect(box.locator("strong")).toHaveText("ซื้อ");
  await expect(box.locator("ol > li")).toHaveCount(2);
  await expect(box.locator('input[type="checkbox"]')).toHaveCount(2);
  await expect(box.locator(".tag-pill")).toHaveText("#งานที่บ้าน");
  const axe = await new AxeBuilder({ page }).include(".prose").withRules(["color-contrast"]).analyze();
  expect(axe.violations).toEqual([]);
  await saved(page, "\n## แผนงาน\n\n- **ซื้อ** นม\n- อ่าน `log`\n\n1. First\n2. Second\n\n- [ ] ส่ง #งานที่บ้าน\n- [x] Done\n");

  await page.keyboard.press("ControlOrMeta+z");
  await expect(box.getByRole("heading", { name: "แผนงาน" })).toHaveCount(0);
  await expect(box).toContainText("## แผนงาน");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(box.getByRole("heading", { name: "แผนงาน" })).toBeVisible();
});

test("the same typed by hand", async ({ page }) => {
  const box = await openNotes(page);
  await page.keyboard.type("• one");
  await page.keyboard.press("Enter");
  await page.keyboard.type("**two** and #work");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("see https://example.com now, 2*3*4 and __init__");
  await expect(box.locator("ul > li")).toHaveCount(2);
  await expect(box.locator("strong")).toHaveText("two");
  await expect(box.locator(".tag-pill")).toHaveText("#work");
  await expect(box.locator("a")).toHaveText("https://example.com");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => readFile(join(vault, "Notes.md"), "utf8")).toContain("- one\n- **two** and #work\n\nsee <https://example.com> now, ");
  await expect(box).toContainText("2*3*4 and __init__");
});

test("a web page's bold and checkboxes are kept, and code, Plain mode and a plain paste are left alone", async ({ page }) => {
  const box = await openNotes(page);
  await paste(page, "Buy milk", '<ul><li><input type="checkbox" checked> Buy <b>milk</b></li></ul>');
  await expect(box.locator('input[type="checkbox"]')).toBeChecked();
  await expect(box.locator("strong")).toHaveText("milk");
  await saved(page, "\n- [x] Buy **milk**\n");

  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("```");
  await page.keyboard.press("Enter");
  await paste(page, "- not a list #nottag");
  await expect(box.locator("pre")).toContainText("- not a list #nottag");
  await expect(box.locator(".tag-pill")).toHaveCount(0);

  await page.getByRole("button", { name: "Plain", exact: true }).or(page.getByRole("radio", { name: "Plain" })).first().click();
  const plain = page.locator(".cm-content");
  await expect(plain).toBeFocused();
  await page.keyboard.press("ControlOrMeta+End");
  await paste(page, "\n• stays");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => readFile(join(vault, "Notes.md"), "utf8")).toContain("• stays");
});
