/**
 * Phase 1c acceptance (docs/architecture/implementation-plan.md): the real UI in
 * Chromium, on the real Rust host ports, through the e2e bridge.
 *
 * 1. Create a note offline → edit → edit externally → conflict prompt → keep both.
 * 2. Import wizard: Obsidian ZIP happy path, then cancel and resume.
 * 3. Plain mode: real keystrokes, mode switching, exact bytes.
 * 4. `[[` autocomplete in both modes, and `@` to a folder.
 * 5. Blocks mode: `/` menu, toggle and to-do, drag with the handle, fold, exact bytes on disk.
 */
import { expect, test, type Page } from "@playwright/test";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REPO } from "../ports/harness.ts";
import { writeZip } from "../helpers/zip.ts";
import { startBridge, type Bridge } from "./bridge.ts";
import { buildAll } from "./setup.ts";
import { welcomeDone } from "./welcome.ts";
import { newPrivatePage } from "./new-page.ts";
import { pickSpace } from "./pick-space.ts";

let built: { dist: string; bridgeDir: string; binary: string };
let scratch: string;
let vault: string;
let bridge: Bridge;

test.beforeAll(async () => {
  built = await buildAll();
});

test.beforeEach(async ({ page, context }) => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), "thoth-e2e-")));
  vault = join(scratch, "Vault");
  await mkdir(vault);
  await welcomeDone(vault);
  bridge = await startBridge({ dist: built.dist, bridgeDir: built.bridgeDir, host: { binary: built.binary, pickVault: vault, pickSource: join(scratch, "source"), dataDir: join(scratch, "data") } });
  // No network: only the bridge origin is reachable.
  await context.route((url) => !url.href.startsWith(bridge.url), (route) => route.abort());
  await page.addInitScript(bridge.initScript);
  await page.goto(bridge.url);
  await pickSpace(page);
});

test.afterEach(async ({ page }) => {
  await page.close();
  await bridge.close();
  await rm(scratch, { recursive: true, force: true });
});

async function editor(page: Page) {
  const box = page.getByRole("textbox", { name: /page content/i });
  await expect(box).toBeVisible();
  return box;
}

test("create a note offline, edit it, edit it externally, resolve the conflict", async ({ page }) => {
  await page.getByRole("button", { name: /start writing/i }).click();
  await newPrivatePage(page, "Today", "Journal");

  const box = await editor(page);
  await box.click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Written in Thoth.");
  await page.keyboard.press("ControlOrMeta+s");
  const file = join(vault, "Journal/Today.md");
  await expect.poll(() => readFile(file, "utf8")).toContain("Written in Thoth.");
  const saved = await readFile(file, "utf8");
  expect(saved).toMatch(/^---\nthoth_id: [0-9a-f-]{36}\n---\n/);

  // Unsaved edit in the app, then another program rewrites the file; the Rust watcher notices.
  await page.keyboard.type(" Unsaved line.");
  const external = saved.replace("Written in Thoth.", "Rewritten by another editor.");
  await writeFile(file, external);
  const later = new Date(Date.now() + 5000);
  await utimes(file, later, later);

  const conflict = page.getByRole("dialog", { name: /changed on disk/i });
  await expect(conflict).toBeVisible({ timeout: 15_000 });
  await expect(conflict.getByText("Rewritten by another editor.")).toBeVisible();
  expect(await readFile(file, "utf8")).toBe(external); // never silently overwritten
  await conflict.getByRole("button", { name: /keep both/i }).click();
  await expect(conflict).toBeHidden();

  expect(await readFile(file, "utf8")).toBe(external);
  const copies = (await readdir(join(vault, "Journal"))).filter((n) => n.includes("(conflict "));
  expect(copies).toHaveLength(1);
  expect(await readFile(join(vault, "Journal", copies[0]!), "utf8")).toContain("Written in Thoth. Unsaved line.");
  await expect(box).toContainText("Rewritten by another editor.");
});

test("import an Obsidian ZIP through the wizard, cancel a second import and resume it", async ({ page }) => {
  // The fixture vault, zipped with a wrapper folder like a real download.
  const fixture = join(REPO, "tests/fixtures/obsidian-vault");
  const entries: { name: string; data: Uint8Array }[] = [];
  const walk = async (dir: string, rel: string): Promise<void> => {
    for (const d of await readdir(dir, { withFileTypes: true })) {
      if (d.isDirectory()) await walk(join(dir, d.name), `${rel}${d.name}/`);
      else entries.push({ name: `My Vault/${rel}${d.name}`, data: await readFile(join(dir, d.name)) });
    }
  };
  await walk(fixture, "");
  // Padding attachments, so files are still left to import (and to resume) after the cancelled run's first one. The
  // cancel itself does not race the import: the run is held on its first write below until Cancel is clicked.
  for (let i = 0; i < 40; i++) entries.push({ name: `My Vault/padding/blob-${i}.bin`, data: new Uint8Array(64 * 1024).fill(i % 251) });
  await writeZip(join(scratch, "source"), entries);
  const sourceBefore = await readFile(join(scratch, "source"));

  // A step's button takes the keyboard at once; a pointer click waits out its repeat guard (500 ms, pointer left).
  const wizard = page.getByRole("region", { name: "Import" });
  const runWizardToStart = async (destination: string, beforeStart?: () => void) => {
    await wizard.getByRole("radio", { name: /obsidian/i }).click();
    await wizard.getByRole("button", { name: /choose zip file/i }).press("Enter");
    await expect(wizard.getByRole("group", { name: "Import contents" })).toBeVisible({ timeout: 30_000 });
    await wizard.getByRole("button", { name: "Continue" }).press("Enter");
    await wizard.getByRole("textbox", { name: "Folder name" }).fill(destination);
    const start = wizard.getByRole("button", { name: `Import into “${destination.split("/").pop()}”` });
    await expect(start).toBeVisible();
    beforeStart?.();
    await start.press("Enter");
  };

  await page.getByRole("button", { name: /import from notion or obsidian/i }).filter({ hasText: /import/i }).click();
  await runWizardToStart("Imports/First");
  await expect(wizard.getByRole("heading", { name: "Import done" })).toBeVisible({ timeout: 60_000 });
  expect((await readdir(join(vault, "Imports/First"))).length).toBeGreaterThan(0);
  await wizard.getByRole("button", { name: "Close" }).click();

  // Second import: cancel mid-run, then resume from "Unfinished imports".
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("tablist", { name: "Settings sections" }).getByRole("tab", { name: "Import notes" }).click();
  await page.getByRole("tabpanel", { name: "Settings" }).getByRole("button", { name: "Import from Notion or Obsidian" }).click(); // the sidebar's empty-state button may still show until the tree sees the import
  // The first file landing in the destination (only the run phase writes there) is held, so the import is
  // provably still running when Cancel is clicked; without this a fast machine could finish first.
  let held: ReturnType<Bridge["holdNext"]> | undefined;
  await runWizardToStart("Imports/Second", () => (held = bridge.holdNext("fs.rename", (a) => String(a["to"]).startsWith("Imports/Second/"))));
  await held!.reached;
  await wizard.getByRole("button", { name: "Stop" }).press("Enter", { timeout: 30_000 });
  held!.release();
  // Stop keeps what came in and says how many: the held first file was on its way, so one came in.
  await expect(wizard.getByRole("heading", { name: /^Imported \d+ of \d+ items$/ })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("import-report").getByRole("button", { name: /^Import the other \d+$/ })).toBeVisible();
  await wizard.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("tablist", { name: "Settings sections" }).getByRole("tab", { name: "Import notes" }).click();
  await page.getByRole("tabpanel", { name: "Settings" }).getByRole("button", { name: "Import from Notion or Obsidian" }).click(); // the sidebar's empty-state button may still show until the tree sees the import
  await expect(page.getByText("Unfinished imports")).toBeVisible();
  await page.getByRole("button", { name: /resume import of/i }).first().press("Enter");
  await expect(wizard.getByRole("heading", { name: "Import done" })).toBeVisible({ timeout: 60_000 });

  // Resumed import has the same files as the first one, with no duplicates; the source is untouched.
  const list = async (root: string): Promise<string[]> => {
    const out: string[] = [];
    const go = async (dir: string, rel: string) => {
      for (const d of await readdir(dir, { withFileTypes: true })) d.isDirectory() ? await go(join(dir, d.name), `${rel}${d.name}/`) : out.push(rel + d.name);
    };
    await go(root, "");
    return out.sort();
  };
  expect(await list(join(vault, "Imports/Second"))).toEqual(await list(join(vault, "Imports/First")));
  expect(Buffer.compare(await readFile(join(scratch, "source")), sourceBefore)).toBe(0);

  // One Undo takes out the whole second import, both its runs, through the host: its folder goes, the first stays.
  const first = await list(join(vault, "Imports/First"));
  await page.locator(".toast", { hasText: "Second" }).getByRole("button", { name: "Undo" }).click(); // the first import's 8 s Undo toast can still be up on a fast machine
  await expect(page.getByText(/^Took out \d+ imported items\.$/)).toBeVisible({ timeout: 30_000 });
  expect((await readdir(join(vault, "Imports"))).sort()).toEqual(["First"]);
  expect(await list(join(vault, "Imports/First"))).toEqual(first);
  expect(Buffer.compare(await readFile(join(scratch, "source")), sourceBefore)).toBe(0);
});

test("Plain mode: type real keystrokes, switch modes, save exact bytes", async ({ page }) => {
  // CRLF, a BOM and odd spacing: Plain mode must change only what is typed.
  const source = "﻿# Plain\r\n\r\n* star   bullet\r\n\r\nSee [[Plain]] here.\r\n";
  await page.getByRole("button", { name: /start writing/i }).click();
  await writeFile(join(vault, "Plain.md"), source); // the Rust watcher picks it up
  await page.getByRole("treeitem", { name: "Plain" }).click({ timeout: 15_000 });

  const modes = page.getByRole("group", { name: "Editor mode" });
  await modes.getByRole("button", { name: "Plain" }).click();
  const box = await editor(page);
  await expect(box).toHaveClass(/cm-content/);
  // The line with the cursor shows its exact source; other lines show the live preview.
  await expect(box.getByText("# Plain")).toBeVisible();
  await box.getByText("star   bullet").click();
  await expect(box.getByText("# Plain")).toHaveCount(0);
  await expect(box.locator(".md-line-h1")).toHaveText("Plain");
  await expect(box.locator(".wikilink", { hasText: "Plain" })).toBeVisible();

  await page.keyboard.press("End");
  await page.keyboard.type(" typed");
  await page.keyboard.press("Enter");
  await page.keyboard.type("new item");
  // Switch back to Blocks with the edit unsaved: nothing is written, the edit is kept.
  await page.keyboard.press("ControlOrMeta+Shift+E");
  await expect(modes.getByRole("button", { name: "Blocks" })).toHaveAttribute("aria-pressed", "true");
  expect(await readFile(join(vault, "Plain.md"), "utf8")).toBe(source);
  await page.keyboard.press("ControlOrMeta+Shift+E");
  await expect(modes.getByRole("button", { name: "Plain" })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("ControlOrMeta+s");

  // Enter continued the list with the file's own CRLF; nothing else changed.
  const expected = source.replace("* star   bullet\r\n", "* star   bullet typed\r\n* new item\r\n");
  await expect.poll(() => readFile(join(vault, "Plain.md"), "utf8")).toBe(expected);
});

test("the caret stays where it was across a mode switch and a tab switch, in both modes", async ({ page }) => {
  const source = "# Caret\n\nFirst para.\n\nSecond para here.\n";
  await page.getByRole("button", { name: /start writing/i }).click();
  await writeFile(join(vault, "Caret.md"), source);
  await page.getByRole("treeitem", { name: "Caret" }).click({ timeout: 15_000 });
  const box = await editor(page);
  const modes = page.getByRole("group", { name: "Editor mode" });
  const tab = page.getByRole("tablist", { name: "Open pages" }).getByRole("tab", { selected: true });

  // Type in the first paragraph, then put the caret after "Second" in the second.
  await box.getByText("First para.").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Typed.");
  await box.getByText("Second para here.").click();
  await page.keyboard.press("Home");
  for (let i = 0; i < "Second".length; i++) await page.keyboard.press("ArrowRight");

  // To Plain and back, then to a new tab and back with the keys: the caret comes back with focus, and a key lands there.
  await page.keyboard.press("ControlOrMeta+Shift+E");
  await expect(modes.getByRole("button", { name: "Plain" })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("ControlOrMeta+Shift+E");
  await expect(modes.getByRole("button", { name: "Blocks" })).toHaveAttribute("aria-pressed", "true");
  const away = async () => {
    await page.keyboard.press("ControlOrMeta+t");
    await expect(tab).toHaveText("New tab");
    await page.keyboard.press("Control+Shift+Tab");
    await expect(tab).toHaveText("Caret");
    await expect(box).toBeFocused();
  };
  await away();
  await page.keyboard.type("X");

  // The same in Plain: switched to, left for a tab and come back to.
  await page.keyboard.press("ControlOrMeta+Shift+E");
  await expect(modes.getByRole("button", { name: "Plain" })).toHaveAttribute("aria-pressed", "true");
  await away();
  await page.keyboard.type("Y");
  await page.keyboard.press("ControlOrMeta+s");

  await expect.poll(() => readFile(join(vault, "Caret.md"), "utf8")).toBe("# Caret\n\nFirst para. Typed.\n\nSecondXY para here.\n");
});

test("[[ autocomplete in both modes, with real keystrokes", async ({ page }) => {
  await page.getByRole("button", { name: /start writing/i }).click();
  await mkdir(join(vault, "Projects"));
  await writeFile(join(vault, "Projects/Roadmap.md"), "# Roadmap\n");
  await writeFile(join(vault, "Linking.md"), "# Linking\n\nBlocks:\n\nPlain:\n");
  await page.getByRole("treeitem", { name: "Linking" }).click({ timeout: 15_000 });
  const box = await editor(page);
  const menu = page.getByRole("listbox", { name: "Link to page" });

  // Blocks: type, pick with Enter.
  await box.getByText("Blocks:").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" [[road");
  await expect(menu.getByRole("option", { name: /Roadmap/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(menu).toBeHidden();
  await expect(box.locator('.wikilink[data-target="Projects/Roadmap.md"]')).toBeVisible();

  // Plain: same page, same menu, plain text result.
  await page.getByRole("group", { name: "Editor mode" }).getByRole("button", { name: "Plain" }).click();
  await expect(box).toHaveClass(/cm-content/); // a click before the switch lands in the Blocks editor
  await box.getByText("Plain:").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" [[road");
  await expect(menu.getByRole("option", { name: /Roadmap/ })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(menu).toBeHidden();
  await page.keyboard.press("ControlOrMeta+s");

  await expect.poll(() => readFile(join(vault, "Linking.md"), "utf8")).toBe("# Linking\n\nBlocks: [[Roadmap]]\n\nPlain: [[Roadmap]]\n");
});

test("@ links a folder (ADR-0049): the chip shows the folder in the sidebar; no menu inside an email address", async ({ page }) => {
  await page.getByRole("button", { name: /start writing/i }).click();
  await mkdir(join(vault, "Projects"));
  await writeFile(join(vault, "Projects/Roadmap.md"), "# Roadmap\n");
  await writeFile(join(vault, "Mention.md"), "# Mention\n\nSee:\n");
  await page.getByRole("treeitem", { name: "Mention" }).click({ timeout: 15_000 });
  const box = await editor(page);
  const menu = page.getByRole("listbox", { name: "Link to a page or folder" });

  await box.getByText("See:").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" mail@proj");
  await expect(menu).toBeHidden();
  await page.keyboard.type(" @proj");
  await expect(menu.getByRole("option", { name: "Projects Folder" })).toBeVisible();
  await expect(box).toHaveAttribute("aria-activedescendant", /.+/);
  await page.keyboard.press("Enter");
  await expect(menu).toBeHidden();
  const chip = box.locator('.wikilink[data-kind="folder"][data-target="Projects/"]');
  await expect(chip).toBeVisible();
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => readFile(join(vault, "Mention.md"), "utf8")).toBe("# Mention\n\nSee: mail@proj [[Projects/]]\n");

  await chip.click();
  await expect(page.locator('.private-tree [data-tree-id="Projects"]')).toBeFocused();
});

test("Blocks mode: / menu, drag a block by its handle, fold a toggle, exact bytes on disk", async ({ page }) => {
  // Odd formatting that Blocks must not touch: double spaces, a `*` bullet, trailing spaces.
  const source = "# Blocks\n\nalpha  para\n\n* star   bullet\n\nomega para   \n";
  await page.getByRole("button", { name: /start writing/i }).click();
  await writeFile(join(vault, "Blocks.md"), source); // the Rust watcher picks it up
  await page.getByRole("treeitem", { name: "Blocks" }).click({ timeout: 15_000 });
  const box = await editor(page);
  await expect(box).toContainText("omega para");
  const menu = page.getByRole("listbox", { name: "Insert block" });
  // ProseMirror reads a click's selection a tick later: wait until the caret is in the block, as a person would see it.
  const clickBlock = async (text: string) => {
    await box.getByText(text).click();
    await expect.poll(() => box.evaluate((el) => (el as unknown as { editor: { state: { selection: { $from: { parent: { textContent: string } } } } } }).editor.state.selection.$from.parent.textContent)).toBe(text);
  };

  // 1. A to-do after the last paragraph and a toggle after the first, both from the `/` menu.
  await clickBlock("omega para");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/todo");
  await expect(menu.getByRole("option", { name: /To-do list/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(menu).toBeHidden();
  await page.keyboard.type("buy milk");
  // Enter continues the to-do list (a new unchecked item, not a paragraph nested in the first).
  await page.keyboard.press("Enter");
  await page.keyboard.type("bread");
  await expect(box.locator('li[data-checked="false"]')).toHaveCount(2);

  await clickBlock("alpha  para");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/tog");
  await expect(menu.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Tab");
  await page.keyboard.type("Fold me");
  await page.keyboard.press("Enter"); // title to body
  await page.keyboard.type("hidden line");
  const toggle = box.locator('.callout[data-callout="toggle"]');
  await expect(toggle).toHaveAttribute("data-collapsed", "false");
  await expect(toggle.locator(".callout-title")).toHaveText("Fold me");

  // 2. Drag "omega para" above the toggle by its gutter handle (real mouse, real drag events).
  const omega = box.locator("p", { hasText: "omega para" });
  await omega.hover();
  const handle = page.locator(".block-handle");
  await expect(handle).toBeVisible();
  const from = (await handle.boundingBox())!;
  const target = (await toggle.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, from.y - 10, { steps: 4 });
  await page.mouse.move(target.x + 60, target.y + 2, { steps: 10 });
  await expect(page.locator(".block-drop-indicator")).toBeVisible();
  await page.mouse.up();
  await expect(page.locator(".block-drop-indicator")).toBeHidden();
  await expect(box.locator("p, .callout").filter({ hasText: /omega para|Fold me/ }).first()).toContainText("omega para");

  // 3. Collapse the toggle: view only, nothing becomes unsaved by it. (The page is already dirty from typing; save first.)
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => readFile(join(vault, "Blocks.md"), "utf8")).not.toBe(source);
  await expect(page.locator(".save-status")).toHaveText("Saved");
  await expect(page.getByRole("status").filter({ hasText: /^Saved$/ })).toHaveCount(1); // an explicit save is spoken
  const saved = await readFile(join(vault, "Blocks.md"), "utf8");
  await toggle.getByRole("button", { name: /collapse toggle/i }).click();
  await expect(toggle).toHaveAttribute("data-collapsed", "true");
  await expect(toggle.getByText("hidden line")).toBeHidden();
  await page.waitForTimeout(500);
  expect(await readFile(join(vault, "Blocks.md"), "utf8")).toBe(saved);
  await expect(page.locator(".save-status")).not.toHaveText(/Unsaved/);

  // 4. Save and check the file: new blocks canonical, every untouched line byte-identical.
  await page.keyboard.press("ControlOrMeta+s");
  const expected = "# Blocks\n\nalpha  para\n\nomega para   \n\n> [!toggle]+ Fold me\n> hidden line\n\n* star   bullet\n\n- [ ] buy milk\n- [ ] bread\n";
  await expect.poll(() => readFile(join(vault, "Blocks.md"), "utf8")).toBe(expected);
});

test("Blocks mode: select text, highlight with Ctrl/Cmd+Shift+H, colour it from the toolbar, exact bytes on disk", async ({ page }) => {
  // Phase 3b AC 3 and 4 (ADR-0016): highlight is `==x==`, colour is a named span; untouched blocks keep their bytes.
  const source = "# Styles\n\nalpha  para\n\nomega para   \n";
  await page.getByRole("button", { name: /start writing/i }).click();
  await writeFile(join(vault, "Styles.md"), source); // the Rust watcher picks it up
  await page.getByRole("treeitem", { name: "Styles" }).click({ timeout: 15_000 });
  const box = await editor(page);
  await expect(box).toContainText("omega para");
  const toolbar = page.getByRole("toolbar", { name: "Text formatting" });
  await expect(toolbar).toBeHidden(); // nothing selected yet

  // Select the first paragraph with a triple click, as a person would.
  await box.getByText("alpha  para").click({ clickCount: 3 });
  await expect
    .poll(() =>
      box.evaluate((el) => {
        const { state } = (el as unknown as { editor: { state: { selection: { from: number; to: number }; doc: { textBetween(from: number, to: number, sep: string): string } } } }).editor;
        return state.doc.textBetween(state.selection.from, state.selection.to, "|");
      }),
    )
    .toBe("alpha  para");
  await expect(toolbar).toBeVisible();
  // It floats next to the selection, inside the window.
  const selected = (await box.locator("p", { hasText: "alpha  para" }).boundingBox())!;
  const bar = (await toolbar.boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(bar.x).toBeGreaterThanOrEqual(0);
  expect(bar.x + bar.width).toBeLessThanOrEqual(viewport.width);
  expect(bar.y).toBeGreaterThanOrEqual(0);
  expect(Math.abs(bar.y + bar.height - selected.y) < 80 || Math.abs(bar.y - (selected.y + selected.height)) < 80).toBe(true);

  // Highlight by shortcut: the button shows it, the page shows a <mark> in the accent tint.
  await page.keyboard.press("ControlOrMeta+Shift+H");
  await expect(toolbar.getByRole("button", { name: "Highlight" })).toHaveAttribute("aria-pressed", "true");
  const mark = box.locator("mark");
  await expect(mark).toHaveText("alpha  para");
  expect(await mark.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");

  // Colour from the toolbar with the real mouse: the text stays selected and focused.
  await toolbar.getByRole("button", { name: "Text colour" }).click();
  await page.getByRole("menuitemradio", { name: /Red/ }).click();
  const colored = box.locator('span.text-color[data-color="red"]');
  await expect(colored).toHaveText("alpha  para");
  expect(await colored.evaluate((el) => getComputedStyle(el).color)).not.toBe(await box.locator("p", { hasText: "omega para" }).evaluate((el) => getComputedStyle(el).color));
  await expect(box).toBeFocused();

  // Escape from the toolbar returns to the text.
  await page.keyboard.press("Alt+F10"); // focus lands on the first style that is on (Highlight), else on Bold
  await expect(toolbar.getByRole("button", { name: "Highlight" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(box).toBeFocused();

  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => readFile(join(vault, "Styles.md"), "utf8")).toMatch(/^# Styles\n\n.*==.*alpha {2}para.*==.*\n\nomega para {3}\n$/s);
  const saved = await readFile(join(vault, "Styles.md"), "utf8");
  expect(saved).toContain('<span data-color="red">');
  expect(saved).toContain("==");
  // The same shortcut again takes the highlight off; the colour stays, and so does everything else in the file.
  await page.keyboard.press("ControlOrMeta+Shift+H");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => readFile(join(vault, "Styles.md"), "utf8")).toBe('# Styles\n\n<span data-color="red">alpha  para</span>\n\nomega para   \n');
});
