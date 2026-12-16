/**
 * ADR-0056 on the real desktop UI (Chromium, real Rust host, the e2e bridge): the Board opens from the sidebar on the
 * Overview, which shows every page of the Private Space as a sticky note and its links as string; New board makes a
 * `.canvas` file; Add note pins pages; string drawn from one note's pin onto another adds one link line at the end of the
 * source page (never a canvas edge); a moved note keeps its place on disk and after a reload; a drag cancelled by Esc
 * or a tab switch moves nothing. It passes the accessibility check.
 */
import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { startBridge, type Bridge } from "./bridge.ts";
import { settled } from "./settled.ts";
import { buildAll } from "./setup.ts";
import { pickSpace } from "./pick-space.ts";

let built: { dist: string; bridgeDir: string; binary: string };
let scratch: string;
let vault: string;
let bridge: Bridge;

const FILES: Record<string, string> = {
  "Plan.md": "---\ntags: [work]\n---\n# Plan\n\nSee [[Notes]].\n",
  "Notes.md": "# Notes\n\nThe notes.\n",
  "Ideas.md": "# Ideas\n\nAbout #idea.\n",
  "Work/Trip.md": "# Trip\n\nBack to [[Plan]].\n",
};

test.beforeAll(async () => {
  built = await buildAll();
});

test.beforeEach(async ({ page, context }) => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), "thoth-e2e-board-")));
  vault = join(scratch, "Vault");
  for (const [path, text] of Object.entries(FILES)) {
    await mkdir(dirname(join(vault, path)), { recursive: true });
    await writeFile(join(vault, path), text);
  }
  bridge = await startBridge({ dist: built.dist, bridgeDir: built.bridgeDir, host: { binary: built.binary, pickVault: vault, dataDir: join(scratch, "data") } });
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

async function axe(page: Page, ...selectors: string[]) {
  await settled(page);
  let builder = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]);
  for (const s of selectors) builder = builder.include(s);
  const results = await builder.analyze();
  return results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

type Canvas = { nodes: { id: string; type: string; file?: string; x: number; y: number }[]; edges: unknown[] };
const canvas = async (): Promise<Canvas> => JSON.parse(await readFile(join(vault, "Case.canvas"), "utf8")) as Canvas;
const nodeOf = (c: Canvas, file: string) => c.nodes.find((n) => n.file === file);
/** A note's place on the board, in board units (its inline left/top). */
const placeOf = (note: Locator) => note.evaluate((el) => ({ x: parseFloat((el as HTMLElement).style.left), y: parseFloat((el as HTMLElement).style.top) }));

/** The string between two notes (strings have no direction: drawn from the path that sorts first). */
const string = (within: Locator, a: string, b: string) => {
  const [from, to] = a < b ? [a, b] : [b, a];
  return within.locator(`.board-strings path[data-from="${from}"][data-to="${to}"]`);
};

async function centre(target: Locator): Promise<{ x: number; y: number }> {
  const box = await target.boundingBox();
  if (!box) throw new Error("not on screen");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** A hand's drag: press at `from`, move there in small steps, release. */
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
}

test("the Overview opens in the Sky (ADR-0066): stars are real buttons, the canvas draws, search selects and Enter opens, a second click opens, axe light and dark", async ({ page }) => {
  await page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Board", exact: true }).click();
  const sky = page.getByRole("application", { name: "Overview" });
  await expect(sky.getByRole("button", { name: "Plan, See [[Notes]]., #work, 2 links, edited today" })).toBeAttached();
  for (const title of ["Notes", "Ideas", "Trip"]) await expect(sky.getByRole("button", { name: new RegExp(`^${title},`) })).toBeAttached();
  await expect(page.getByRole("group", { name: "Overview view" }).getByRole("button", { name: "Sky" })).toHaveAttribute("aria-pressed", "true");
  // The Moon in the middle is painted (the canvas is not blank there).
  await expect.poll(() => sky.locator("canvas").evaluate((c: HTMLCanvasElement) => c.getContext("2d")!.getImageData(c.width / 2, c.height / 2, 1, 1).data[3])).toBeGreaterThan(0);
  if (process.env["THOTH_SHOTS"]) await page.screenshot({ path: join(process.env["THOTH_SHOTS"], "board-sky.jpg"), type: "jpeg" });
  expect(await axe(page, ".board-tab")).toEqual([]);
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "night"));
  if (process.env["THOTH_SHOTS"]) await page.screenshot({ path: join(process.env["THOTH_SHOTS"], "board-sky-night.jpg"), type: "jpeg" });
  expect(await axe(page, ".board-tab")).toEqual([]);
  const search = page.getByRole("combobox", { name: "Find a page" });
  await search.fill("tri");
  await expect(page.getByRole("listbox", { name: "Pages found" }).getByRole("option")).toHaveCount(1);
  // Enter selects the page and puts focus on its card's Open; Enter there opens it.
  await search.press("Enter");
  const open = page.getByRole("group", { name: "Trip" }).getByRole("button", { name: "Open" });
  await expect(open).toBeFocused();
  await expect(page.getByRole("tab", { selected: true })).toHaveText("Overview");
  await open.press("Enter");
  await expect(page.getByRole("tab", { selected: true })).toHaveText("Trip");

  // Back on the Board: a click selects a star and flies there; a second click on it, once it has landed, opens it.
  await page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Board", exact: true }).click();
  // The Sky is where it was left (on Trip); the whole sky first, so Ideas is in view.
  await page.getByRole("group", { name: "Zoom level" }).getByRole("button", { name: "Whole sky" }).click();
  const ideas = sky.getByRole("button", { name: /^Ideas,/ });
  const centre = async () => {
    const b = (await ideas.boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  let at = await centre();
  await page.mouse.click(at.x, at.y);
  // The pointer still on it shows its hover card; the status says it is selected.
  await expect(page.locator(".board-sky .board-status")).toHaveText("Ideas selected. Press Enter or click again to open.");
  await expect(page.getByRole("tab", { selected: true })).not.toHaveText("Ideas");
  await expect
    .poll(async () => {
      const a = await centre();
      await page.waitForTimeout(200);
      const c = await centre();
      return Math.hypot(a.x - c.x, a.y - c.y);
    })
    .toBeLessThan(0.5);
  await page.waitForTimeout(550); // past a slow double-click: this is a second click on the selected star
  at = await centre();
  await page.mouse.click(at.x, at.y);
  await expect(page.getByRole("tab", { selected: true })).toHaveText("Ideas");
});

test("the Board shows the Overview, builds a board, draws string into a link, and keeps a board's places after a reload", async ({ page }) => {
  // The sidebar's Board entry opens the Overview: every page is a note, every link a string.
  await page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Board", exact: true }).click();
  await expect(page.getByRole("tab", { selected: true })).toHaveText("Overview");
  await page.getByRole("group", { name: "Overview view" }).getByRole("button", { name: "Notes" }).click(); // the desk (the Sky is the default)
  const overview = page.getByRole("application", { name: "Overview" });
  for (const title of ["Plan", "Notes", "Ideas", "Trip"]) await expect(overview.getByRole("button", { name: new RegExp(`^${title},`) })).toBeVisible();
  await expect(overview.getByRole("button", { name: "Plan, See [[Notes]]., #work, 2 links" })).toBeVisible();
  await expect(string(overview, "Plan.md", "Notes.md")).toHaveCount(1);
  await expect(string(overview, "Work/Trip.md", "Plan.md")).toHaveCount(1);
  expect(await axe(page, ".board-tab")).toEqual([]);

  // New board: a `.canvas` file at the top level (nothing chosen in the sidebar), opened in this tab.
  await page.getByRole("button", { name: "New board" }).click();
  const named = page.getByRole("dialog", { name: "New board" });
  await named.getByRole("textbox", { name: "Board name" }).fill("Case");
  await named.getByRole("button", { name: "Create" }).click();
  await expect(named).toBeHidden();
  await expect(page.getByRole("tab", { selected: true })).toHaveText("Case");
  const board = page.getByRole("application", { name: "Case" });
  await expect(board).toBeVisible();
  expect(await canvas()).toEqual({ nodes: [], edges: [] });

  // Add note, twice.
  for (const title of ["Ideas", "Notes"]) {
    await page.getByRole("button", { name: "Add note" }).click();
    const add = page.getByRole("dialog", { name: "Add note" });
    await add.getByRole("listbox", { name: "Pages not on this board" }).getByRole("option", { name: new RegExp(`^${title}`) }).click();
    await expect(add).toBeHidden();
    await expect(board.getByRole("button", { name: new RegExp(`^${title},`) })).toBeVisible();
  }
  const ideas = board.getByRole("button", { name: /^Ideas,/ });
  const notes = board.getByRole("button", { name: /^Notes,/ });
  // Each note's "…" is 28 px on screen at the board's zoom; the toast slot and Thoth sit above the zoom bar.
  for (const title of ["Ideas", "Notes"]) {
    const more = (await board.getByRole("button", { name: `Note: ${title}` }).boundingBox())!;
    expect([Math.round(more.width), Math.round(more.height)]).toEqual([28, 28]);
  }
  const zoomTop = (await page.getByRole("group", { name: "Zoom" }).boundingBox())!.y;
  expect(await page.locator(".panel-stack").evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(zoomTop);
  // Thoth is at home in the sidebar footer unless it was asked for; when out, it sits above the zoom bar too.
  const thoth = (await page.getByTestId("mascot").count()) ? await page.getByTestId("mascot").locator(".mascot").boundingBox() : null;
  if (thoth) expect(thoth.y + thoth.height).toBeLessThanOrEqual(zoomTop);
  // Saved after a short pause; pinned pages only, no edges.
  await expect.poll(async () => (await canvas()).nodes.map((n) => n.file)).toEqual(["Ideas.md", "Notes.md"]);

  // String from Ideas' pin onto Notes: one link line at the end of Ideas.md, never a canvas edge.
  await drag(page, await centre(ideas.locator(".board-pin")), await centre(notes));
  await expect(page.locator(".board-tab .board-status")).toHaveText("Linked.");
  await expect.poll(() => readFile(join(vault, "Ideas.md"), "utf8")).toBe(`${FILES["Ideas.md"]}[[Notes]]\n`);
  await expect(string(board, "Ideas.md", "Notes.md")).toHaveCount(1);
  expect((await canvas()).edges).toEqual([]);
  expect(await axe(page, ".board-tab")).toEqual([]);

  // String dropped on the zoom bar over the canvas: what shows there is not a note, so nothing is linked, and it says so.
  await drag(page, await centre(notes.locator(".board-pin")), await centre(page.getByRole("group", { name: "Zoom" })));
  await expect(page.locator(".board-tab .board-status")).toHaveText("Nothing to link here.");
  expect(await readFile(join(vault, "Notes.md"), "utf8")).toBe(FILES["Notes.md"]);

  // Move Notes down and right; the board saves its new place.
  const before = await placeOf(notes);
  const start = await centre(notes);
  await drag(page, start, { x: start.x + 120, y: start.y + 160 });
  await expect.poll(async () => {
    const node = nodeOf(await canvas(), "Notes.md");
    return node ? { x: node.x, y: node.y } : null;
  }).not.toEqual(before);
  const saved = await canvas();
  const moved = nodeOf(saved, "Notes.md")!;
  expect(moved.x).toBeGreaterThan(before.x);
  expect(moved.y).toBeGreaterThan(before.y);

  // After a reload the board shows every note where the file has it, and the file is unchanged.
  await page.reload();
  await pickSpace(page);
  await page.getByRole("tree", { name: "Pages in this Private Space" }).getByRole("treeitem", { name: "Case" }).click();
  const again = page.getByRole("application", { name: "Case" });
  for (const file of ["Ideas.md", "Notes.md"]) {
    const node = nodeOf(saved, file)!;
    await expect.poll(() => placeOf(again.locator(`.board-note[data-path="${file}"]`))).toEqual({ x: node.x, y: node.y });
  }
  expect(await canvas()).toEqual(saved);
  // Nothing else was written: only Ideas.md got its link line.
  for (const [path, text] of Object.entries(FILES)) if (path !== "Ideas.md") expect(await readFile(join(vault, path), "utf8"), path).toBe(text);
});

test("the Overview's tag filter takes typing: a search narrows the list, no match changes nothing (0.12.4)", async ({ page }) => {
  await page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Board", exact: true }).click();
  await page.getByRole("group", { name: "Overview view" }).getByRole("button", { name: "Notes" }).click(); // the desk (the Sky is the default)
  const overview = page.getByRole("application", { name: "Overview" });
  await expect(overview.getByRole("button", { name: /^Plan,/ })).toBeVisible();
  const tag = page.getByRole("combobox", { name: "Tag" }).first();
  await tag.click();
  const search = page.getByRole("combobox", { name: "Search tags" });
  await expect(search).toBeFocused();
  await search.fill("#ID");
  const list = page.locator(`[id="${await tag.getAttribute("aria-controls")}"]`);
  await expect(list.getByRole("option")).toHaveText(["All tags", "#idea"]);
  await search.press("Enter");
  await expect(list).toHaveCount(0);
  await expect(tag).toBeFocused();
  await expect(tag).toHaveText(/#idea/);
  await expect(overview.getByRole("button", { name: /^Ideas,/ })).toBeVisible();
  await expect(overview.getByRole("button", { name: /^Plan,/ })).toHaveCount(0);
  if (process.env["THOTH_SHOTS"]) await page.screenshot({ path: join(process.env["THOTH_SHOTS"], "board-tag-filter.png") });
  expect(await axe(page, ".board-tab")).toEqual([]);

  // A letter on the closed filter opens it searching; a search with no match leaves the filter as it was.
  await tag.press("z");
  await expect(search).toHaveValue("z");
  await expect(page.locator(".select-list .select-empty")).toHaveText("No matches");
  await search.press("Enter");
  await expect(tag).toHaveText(/#idea/);
});

test("a note drag cancelled by Esc or by switching tabs mid-drag leaves the note where it was", async ({ page }) => {
  await page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Board", exact: true }).click();
  await page.getByRole("button", { name: "New board" }).click();
  const named = page.getByRole("dialog", { name: "New board" });
  await named.getByRole("textbox", { name: "Board name" }).fill("Case");
  await named.getByRole("button", { name: "Create" }).click();
  const board = page.getByRole("application", { name: "Case" });
  await page.getByRole("button", { name: "Add note" }).click();
  await page.getByRole("dialog", { name: "Add note" }).getByRole("listbox", { name: "Pages not on this board" }).getByRole("option", { name: /^Notes/ }).click();
  const notes = board.getByRole("button", { name: /^Notes,/ });
  await expect(notes).toBeVisible();
  await expect.poll(async () => nodeOf(await canvas(), "Notes.md")).toBeTruthy();
  const saved = await canvas();
  const before = await placeOf(notes);

  /** Presses on Notes and drags it away, then `interrupt`s before the button is let go. */
  const interrupted = async (interrupt: () => Promise<void>) => {
    const start = await centre(notes);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 120, start.y + 160, { steps: 12 });
    expect(await placeOf(notes)).not.toEqual(before);
    await interrupt();
    await page.mouse.up();
  };

  await interrupted(() => page.keyboard.press("Escape"));
  expect(await placeOf(notes)).toEqual(before);

  // Plan in a second tab, then back to the board; Ctrl+Tab mid-drag shows Plan.
  await page.getByRole("tree", { name: "Pages in this Private Space" }).getByRole("treeitem", { name: "Plan" }).click({ modifiers: ["ControlOrMeta"] });
  await page.getByRole("tab", { name: "Case" }).click();
  await expect(notes).toBeVisible();
  await interrupted(() => page.keyboard.press("Control+Tab"));
  await expect(page.getByRole("tab", { selected: true })).not.toHaveText("Case");
  await page.getByRole("tab", { name: "Case" }).click();
  await expect.poll(() => placeOf(page.getByRole("application", { name: "Case" }).getByRole("button", { name: /^Notes,/ }))).toEqual(before);

  // Past the save pause, the board file has not changed.
  await page.waitForTimeout(1000);
  expect(await canvas()).toEqual(saved);
});
