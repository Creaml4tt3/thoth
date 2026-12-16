/**
 * The sidebar and the tab bar on the real desktop UI (Chromium, real Rust host, the e2e bridge): the drag handle on the
 * sidebar's edge, the tooltip for text that is cut off, icon buttons with names, tooltips and shortcuts, the tab width,
 * an accessibility check in both themes, and pictures of the sidebar and tab bar in light and dark.
 *
 * SHOTS=<dir> changes where the pictures go (default tests/.tmp/screens, which git ignores).
 */
import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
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
const SHOTS = process.env["SHOTS"] ?? join(REPO, "tests", ".tmp", "screens");
const LONG = "A very long page title that certainly will not fit in the sidebar or in a tab";
const DEEP_PAGE = "Birds seen near the river mouth";
const DEEP = ["Research notes", "Field trips in the northern hills", "Second season", DEEP_PAGE] as const;

test.beforeAll(async () => {
  built = await buildAll();
});

const put = async (path: string, text = `# ${path}\n`) => {
  await mkdir(dirname(join(vault, path)), { recursive: true });
  await writeFile(join(vault, path), text);
};

test.beforeEach(async ({ page, context }) => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), "thoth-e2e-ui-")));
  vault = join(scratch, "Vault");
  await mkdir(vault);
  await put("Alpha.md");
  await put("Beta.md");
  await put("Gamma.md");
  await put(`${LONG}.md`, `# ${LONG}\n`);
  await put("Docs/One.md");
  await put("Docs/Two.md");
  await put(`${DEEP.join("/")}.md`, `# ${DEEP_PAGE}\n`);
  bridge = await startBridge({ dist: built.dist, bridgeDir: built.bridgeDir, host: { binary: built.binary, pickVault: vault, pickSource: join(scratch, "source"), dataDir: join(scratch, "data") } });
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

const isMac = (page: Page) => page.evaluate(() => /Mac OS X|Macintosh/.test(navigator.userAgent));
/** The key that moves focus to the next control. WebKit on macOS, like Safari, skips buttons on Tab unless Option is held. */
const nextKey = async (page: Page, browserName: string) => (browserName === "webkit" && (await isMac(page)) ? "Alt+Tab" : "Tab");
const handle = (page: Page) => page.getByRole("separator", { name: "Resize sidebar" });
const sidebarWidth = (page: Page) => page.locator(".sidebar").evaluate((el) => Math.round(el.getBoundingClientRect().width));
const tip = (page: Page) => page.getByRole("tooltip");

test("the drag handle resizes the sidebar by pointer and keyboard, is remembered, and resets", async ({ page }) => {
  await expect(handle(page)).toHaveAttribute("aria-orientation", "vertical");
  await expect(handle(page)).toHaveAttribute("aria-valuemin", "200");
  await expect(handle(page)).toHaveAttribute("aria-valuemax", "480"); // 40% of 1200 is exactly 480
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "260");
  expect(await sidebarWidth(page)).toBe(260);

  // A real pointer drag: the width follows, the shell is marked while it runs, and the choice is kept at the end.
  const box = (await handle(page).boundingBox())!;
  const y = box.y + 300;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await expect(page.locator(".shell")).toHaveAttribute("data-resizing", "");
  await page.mouse.move(box.x + box.width / 2 + 50, y, { steps: 5 });
  await page.mouse.move(box.x + box.width / 2 + 100, y, { steps: 5 });
  await expect.poll(() => sidebarWidth(page)).toBe(360);
  await page.mouse.up();
  await expect(page.locator(".shell")).not.toHaveAttribute("data-resizing");
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "360");

  // Too far either way stops at the limits.
  const at = (await handle(page).boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(1190, y, { steps: 8 });
  await page.mouse.up();
  expect(await sidebarWidth(page)).toBe(480);
  const wide = (await handle(page).boundingBox())!;
  await page.mouse.move(wide.x + wide.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(5, y, { steps: 8 });
  await page.mouse.up();
  expect(await sidebarWidth(page)).toBe(200);

  // The keyboard: arrows (Shift for more), Home, End.
  await handle(page).focus();
  await page.keyboard.press("ArrowRight");
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "216");
  await page.keyboard.press("Shift+ArrowRight");
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "280");
  await page.keyboard.press("ArrowLeft");
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "264");
  expect(await sidebarWidth(page)).toBe(264);
  await page.keyboard.press("End");
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "480");
  await page.keyboard.press("Home");
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "200");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight"); // 232

  // Remembered per Private Space: it is still there after a reload, and only the width is stored.
  await page.reload();
  await pickSpace(page);
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "232");
  expect(await sidebarWidth(page)).toBe(232);
  const stored = await page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith("thoth.desktop.sidebar.")));
  expect(stored).toHaveLength(1);
  expect(JSON.parse(stored[0]![1])).toEqual({ v: 2, width: 232 }); // the sidebar's layout (ADR-0019 amendment), versioned

  // A double-click brings the default back and forgets the choice.
  const now = (await handle(page).boundingBox())!;
  await page.mouse.dblclick(now.x + now.width / 2, now.y + 300);
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "260");
  expect(await sidebarWidth(page)).toBe(260);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("thoth.desktop.sidebar.")))).toEqual([]);
});

test("a window that gets smaller keeps the sidebar under 40% of it, and gives the width back when it grows", async ({ page }) => {
  await handle(page).focus();
  await page.keyboard.press("End");
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "480");
  await page.setViewportSize({ width: 800, height: 800 });
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "320");
  expect(await sidebarWidth(page)).toBe(320);
  await page.setViewportSize({ width: 1200, height: 800 });
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "480");
});

test("icon buttons are named, show their name and shortcut in a tooltip, and have a focus ring and a 28 to 32px target", async ({ page, browserName }) => {
  const mac = await isMac(page);
  const keys = (mac: boolean, symbol: string, text: string) => (mac ? symbol : text);
  const cases: { name: string; shortcut: string | null }[] = [
    { name: "New page", shortcut: keys(mac, "⌘N", "Ctrl+N") },
    { name: "Settings", shortcut: keys(mac, "⌘,", "Ctrl+,") },
    { name: "New tab", shortcut: keys(mac, "⌘T", "Ctrl+T") },
  ];
  for (const c of cases) {
    const button = page.getByRole("button", { name: c.name, exact: true });
    const box = (await button.boundingBox())!;
    expect(box.width, c.name).toBeGreaterThanOrEqual(28);
    expect(box.width, c.name).toBeLessThanOrEqual(32);
    expect(box.height, c.name).toBeGreaterThanOrEqual(28);
    expect(box.height, c.name).toBeLessThanOrEqual(32);
    await button.hover();
    await expect(tip(page)).toBeVisible(); // after the pause
    await expect(tip(page)).toContainText(c.name);
    if (c.shortcut) await expect(tip(page)).toContainText(c.shortcut);
    await page.mouse.move(600, 400);
    await expect(tip(page)).toBeHidden();
  }

  // Keyboard focus shows it at once, with a visible ring; Escape hides it and it stays hidden.
  await page.getByRole("button", { name: "New page", exact: true }).focus();
  const tab = await nextKey(page, browserName);
  await page.keyboard.press(`Shift+${tab}`);
  await page.keyboard.press(tab);
  const newPage = page.getByRole("button", { name: "New page", exact: true });
  await expect(newPage).toBeFocused();
  await expect(tip(page)).toBeVisible();
  await expect(tip(page)).toContainText("New page");
  expect(await newPage.evaluate((el) => `${getComputedStyle(el).outlineStyle} ${getComputedStyle(el).outlineWidth}`)).toBe("solid 2px");
  await expect(newPage).toHaveAttribute("aria-describedby", /.+/);
  await page.keyboard.press("Escape");
  await expect(tip(page)).toBeHidden();
  await expect(newPage).not.toHaveAttribute("aria-describedby");
});

test("the sidebar's layout (spec 5.2): the space button, 32px Search, the view switch, Pages with one New page, 28px rows, and the bell and gear", async ({ page }) => {
  const side = page.getByRole("complementary", { name: "Sidebar" });
  const box = async (locator: ReturnType<Page["locator"]>) => (await locator.boundingBox())!;
  await expect(side.getByRole("button", { name: /, Private Space: switch spaces$/ })).toHaveText("Vault Private Space");
  expect(Math.round((await box(side.locator(".search-trigger"))).height)).toBe(32);
  const views = side.getByRole("group", { name: "Views" });
  await expect(views.getByRole("button")).toHaveText(["Home", "Timeline", "Board", "Tasks"]);
  await expect(side.getByRole("button", { name: "New page", exact: true })).toHaveCount(1);
  await expect(side.getByRole("button", { name: "New folder", exact: true })).toHaveCount(0);
  // The bell, the gear and the Assistant (spec 5.11).
  await expect(side.locator(".side-actions").getByRole("button")).toHaveCount(3);
  await expect(side.locator(".side-actions [data-assistant-button]")).toHaveAccessibleName(/^Assistant, /);
  for (const name of ["Alpha", "Docs"]) expect(Math.round((await box(side.getByRole("treeitem", { name, exact: true }))).height), name).toBe(28);
  // Search, the space mark and the tree's carets line up on one 16px edge.
  const edge = async (selector: string) => Math.round((await box(side.locator(selector).first())).x);
  expect([await edge(".search-trigger .icon"), await edge(".ws-home .mark"), await edge(".private-tree .tree-caret")]).toEqual([16, 16, 16]);

  // The switch: a pointer click moves the raised pill under Timeline with the spring, and Home shows Home in this tab.
  await views.getByRole("button", { name: "Timeline" }).click();
  await expect(views.getByRole("button", { name: "Timeline" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { level: 1, name: "Timeline" })).toBeVisible();
  await settled(page);
  const pill = await views.locator(".views-pill").boundingBox();
  const timeline = await views.getByRole("button", { name: "Timeline" }).boundingBox();
  expect(Math.abs(pill!.x - timeline!.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(pill!.width - timeline!.width)).toBeLessThanOrEqual(1);
  await views.getByRole("button", { name: "Home" }).click();
  await expect(views.getByRole("button", { name: "Home" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("tab", { selected: true })).toHaveText("New tab");
  // Home's filled ibis is Moon while Home is current.
  const moon = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--thoth-accent").trim());
  expect(await views.locator("button[aria-pressed='true'] .mark").evaluate((el) => getComputedStyle(el).color)).toBe(await page.evaluate((hex) => {
    const probe = document.createElement("i");
    probe.style.color = hex;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, moon));
});

test("text that is cut off shows in full in a tooltip, text that fits shows none", async ({ page }) => {
  const long = page.getByRole("treeitem", { name: LONG, exact: true });
  const short = page.getByRole("treeitem", { name: "Alpha", exact: true });
  await short.hover();
  await page.waitForTimeout(900);
  await expect(tip(page)).toHaveCount(0);
  await long.hover();
  await expect(tip(page)).toBeVisible();
  await expect(tip(page)).toHaveText(LONG);
  // On screen and inside the window.
  const t = (await tip(page).boundingBox())!;
  expect(t.x).toBeGreaterThanOrEqual(0);
  expect(t.x + t.width).toBeLessThanOrEqual(1200);
  await page.mouse.move(700, 500);
  await expect(tip(page)).toBeHidden();

  // The keyboard: focusing the row shows it, and so does the tab.
  await long.focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowUp");
  await expect(tip(page)).toHaveText(LONG);
  await page.keyboard.press("Escape");
  await expect(tip(page)).toBeHidden();

  await long.click();
  await expect(page.getByRole("tab", { name: LONG })).toBeVisible();
  await page.getByRole("tab", { name: LONG }).hover();
  await expect(tip(page)).toHaveText(LONG);
  await page.mouse.move(700, 500);
  await expect(tip(page)).toBeHidden();
});

test("a breadcrumb too long for the page scrolls sideways on its own row: it starts at the page's crumb, a wheel and a focused crumb move only that row", async ({ page }) => {
  for (const name of DEEP.slice(0, -1)) await page.getByRole("treeitem", { name, exact: true }).click();
  await page.getByRole("treeitem", { name: DEEP_PAGE, exact: true }).click();
  await page.setViewportSize({ width: 760, height: 700 });
  const trail = page.getByRole("navigation", { name: "Breadcrumb" });
  const current = trail.locator('[aria-current="page"]');
  await expect(current).toHaveText(DEEP_PAGE); // the page's own crumb drops ".md"
  // No room for the clock at this width: History is in the "…" menu instead, and the clock is not in the page at all.
  await expect(page.getByRole("button", { name: "More actions" })).toBeVisible();
  await expect(page.getByRole("button", { name: "History", exact: true })).toHaveCount(0);
  // Blocks / Plain show only their icons too: their names would take the crumb's room (Linux fonts run wider).
  await expect(page.locator(".mode-option-label").first()).toBeHidden();
  await settled(page);
  const row = () => trail.evaluate((el) => ({ scroll: el.scrollWidth - el.clientWidth, left: Math.round(el.scrollLeft), height: Math.round(el.getBoundingClientRect().height) }));
  const first = await row();
  expect(first.scroll, "the trail is wider than its row").toBeGreaterThan(0);
  expect(first.height, "one line").toBeLessThan(40);
  // Starts scrolled to its end: the page's own crumb is in full view, nothing cut.
  expect(first.left).toBeGreaterThanOrEqual(first.scroll - 1);
  const inRow = (el: Element) => {
    const nav = el.closest("nav")!.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return r.left >= nav.left - 1 && r.right <= nav.right + 1;
  };
  expect(await current.evaluate(inRow)).toBe(true);
  expect(await page.locator(".crumb-text").evaluateAll((els) => els.every((el) => el.scrollWidth <= el.clientWidth))).toBe(true);
  expect(await trail.evaluate((el) => getComputedStyle(el).scrollbarWidth)).toBe("thin");
  // A plain (vertical) wheel over the trail scrolls it sideways.
  const box = (await trail.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -2000);
  await expect.poll(async () => (await row()).left).toBe(0);
  await page.mouse.wheel(0, 2000);
  await expect.poll(async () => (await row()).left).toBeGreaterThanOrEqual(first.scroll - 1);
  // Keyboard: a focused crumb scrolls into view, and only the trail moves.
  const folder = trail.getByRole("button", { name: DEEP[0], exact: true });
  await folder.focus();
  await settled(page);
  expect(await folder.evaluate(inRow)).toBe(true);
  const moved = await trail.evaluate((el) => {
    const out: string[] = [];
    for (let p = el.parentElement; p; p = p.parentElement) if (p.scrollTop || p.scrollLeft) out.push(p.className || p.tagName);
    return out;
  });
  expect(moved).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(page.locator(".tabstrip").first()).toBeInViewport();
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await settled(page);
    await page.locator("header.crumbs").screenshot({ path: join(SHOTS, `breadcrumb-scroll-${scheme}.png`) });
  }
});

test("a tooltip never gets in the way of a drag", async ({ page }) => {
  const long = page.getByRole("treeitem", { name: LONG, exact: true });
  await long.hover();
  await expect(tip(page)).toBeVisible();
  const box = (await page.getByRole("treeitem", { name: "Gamma", exact: true }).boundingBox())!;
  const docs = (await page.getByRole("treeitem", { name: "Docs", exact: true }).boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 46, box.y + 8, { steps: 4 });
  await page.mouse.move(docs.x + 60, docs.y + docs.height / 2, { steps: 10 });
  await expect(tip(page)).toHaveCount(0);
  await expect(page.locator("[data-drop]")).toHaveCount(1);
  await page.mouse.up();
});

test("tabs are as wide as their title up to 190px, shrink to their title or 96px when there are many, then scroll, and still close (spec 5.3)", async ({ page }) => {
  await page.getByRole("treeitem", { name: "Alpha", exact: true }).click();
  await settled(page);
  const width = async (name: string | RegExp) => Math.round((await page.getByRole("tab", { name }).locator("xpath=..").boundingBox())!.width);
  const alpha = await width("Alpha");
  expect(alpha).toBeGreaterThanOrEqual(64); // never under 64px
  expect(alpha).toBeLessThan(120);
  for (const name of ["Beta", LONG]) await page.getByRole("treeitem", { name, exact: true }).click({ modifiers: ["ControlOrMeta"] });
  await settled(page);
  expect(await width(LONG)).toBe(190); // a long title stops at the most
  expect(await page.getByRole("tab", { name: LONG }).evaluate((el) => getComputedStyle(el.parentElement!).maxWidth)).toBe("190px");
  const beta = await width("Beta");

  // Many tabs in a narrow window: the long one gives way down to 96px, a short one keeps its title; then the list scrolls.
  await page.getByRole("treeitem", { name: "Gamma", exact: true }).click({ modifiers: ["ControlOrMeta"] });
  await page.getByRole("treeitem", { name: "Docs", exact: true }).click();
  for (const name of ["One", "Two"]) await page.getByRole("treeitem", { name, exact: true }).click({ modifiers: ["ControlOrMeta"] });
  await page.setViewportSize({ width: 820, height: 800 });
  await settled(page);
  const shrunk = await width(LONG);
  expect(shrunk).toBeLessThan(190);
  expect(shrunk).toBeGreaterThanOrEqual(96);
  expect(await width("Beta")).toBe(beta);
  await page.setViewportSize({ width: 640, height: 800 });
  await settled(page);
  expect(await width(LONG)).toBe(96);
  expect(await width("Beta")).toBe(beta);
  expect(await page.locator(".tablist").evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  await page.setViewportSize({ width: 1200, height: 800 });

  // The close button is there on hover, 20px to see and 28px to hit, and closes the tab.
  const box = page.getByRole("tab", { name: "Beta" }).locator("xpath=..");
  await box.hover();
  const close = box.locator(".tab-close");
  const c = (await close.boundingBox())!;
  expect([c.width, c.height]).toEqual([20, 20]);
  expect(await close.evaluate((el) => { const s = getComputedStyle(el, "::after"); return [s.top, s.left]; })).toEqual(["-4px", "-4px"]);
  await close.hover();
  await expect(tip(page)).toContainText("Close tab");
  await close.click();
  await expect(page.getByRole("tab", { name: "Beta" })).toHaveCount(0);
});

test("in Thai at 13px a tab's marks are not clipped, and the close button sits over its end (spec 3.8, 5.3)", async ({ page }) => {
  await put("ผักสวนครัวที่ปลูกง่าย.md", "# ผักสวนครัวที่ปลูกง่าย\n");
  await page.evaluate(() => localStorage.setItem("thoth.desktop.lang", "th"));
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "th");
  const tree = page.locator(".sidebar [role=tree]");
  await expect(tree).toBeVisible({ timeout: 20_000 });
  await tree.getByRole("treeitem", { name: "Alpha", exact: true }).click();
  await tree.getByRole("treeitem", { name: "ผักสวนครัวที่ปลูกง่าย", exact: true }).click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press("ControlOrMeta+t");
  await expect(page.getByRole("tab", { selected: true })).toHaveText("แท็บใหม่");
  await settled(page);
  // Each label is one line inside its 28px tab: nothing above or below is cut.
  const labels = await page.locator(".tablist .tab-label").evaluateAll((els) => els.map((el) => ({ fits: el.scrollHeight <= el.clientHeight, height: Math.round(el.getBoundingClientRect().height) })));
  expect(labels).toEqual(labels.map(() => ({ fits: true, height: 28 })));
  await page.getByRole("tab", { name: "ผักสวนครัวที่ปลูกง่าย" }).hover();
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await settled(page);
    await page.screenshot({ path: join(SHOTS, `tabbar-th-${scheme}.png`), clip: { x: 260, y: 0, width: 940, height: 60 } });
  }
});

for (const scheme of ["light", "dark"] as const) {
  test(`the sidebar and the tab bar pass the accessibility check and are shown in ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.getByRole("treeitem", { name: "Alpha", exact: true }).click();
    await page.getByRole("treeitem", { name: "Beta", exact: true }).click({ modifiers: ["ControlOrMeta"] });
    await page.getByRole("treeitem", { name: LONG, exact: true }).click({ modifiers: ["ControlOrMeta"] });
    await page.getByRole("treeitem", { name: "Docs", exact: true }).click();
    await settled(page);
    const bad = (await new AxeBuilder({ page }).include(".sidebar").include(".tabstrip").include(".sidebar-resizer").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze()).violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ") + " " + JSON.stringify(n.any.map((a) => a.data))).join(", ")}`)).toEqual([]);

    // Pictures for people: the sidebar, the tab bar, and a tooltip.
    await mkdir(SHOTS, { recursive: true });
    await page.mouse.move(700, 600);
    await page.screenshot({ path: join(SHOTS, `sidebar-${scheme}.png`), clip: { x: 0, y: 0, width: 420, height: 800 } });
    await page.screenshot({ path: join(SHOTS, `tabbar-${scheme}.png`), clip: { x: 260, y: 0, width: 940, height: 60 } });
    const newPage = page.getByRole("button", { name: "New page", exact: true });
    await newPage.hover();
    await expect(tip(page)).toBeVisible();
    const at = (await newPage.boundingBox())!;
    await page.screenshot({ path: join(SHOTS, `tooltip-${scheme}.png`), clip: { x: 0, y: Math.max(0, at.y - 60), width: 420, height: 160 } });
    await page.mouse.move(700, 600);
  });
}

test("the window never scrolls as a whole, even on a long Settings section: only the page area scrolls", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 400 });
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("tablist", { name: "Settings sections" }).getByRole("tab", { name: "Thoth assistant" }).click();
  const scroller = page.locator(".page-scroll").first();
  await expect(scroller).toBeVisible();
  // The section is longer than the window, and its own area scrolls to its end.
  expect(await scroller.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await scroller.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  // A wheel over the sidebar and a scroll asked of the document (what a focus or scrollIntoView does) move nothing.
  await page.mouse.move(100, 300);
  await page.mouse.wheel(0, 2000);
  await page.evaluate(() => {
    window.scrollTo(0, 10_000);
    document.scrollingElement?.scrollTo(0, 10_000);
    document.querySelector(".shell")?.scrollTo(0, 10_000);
  });
  await settled(page);
  const where = await page.evaluate(() => ({
    scrolled: window.scrollY,
    tall: (document.scrollingElement?.scrollHeight ?? 0) - window.innerHeight,
    shellTop: document.querySelector(".shell")!.getBoundingClientRect().top,
    shellScrolled: document.querySelector(".shell")!.scrollTop,
    mainScrolled: document.querySelector(".main")!.scrollTop,
    sidebarBottom: document.querySelector(".sidebar")!.getBoundingClientRect().bottom,
  }));
  expect(where).toEqual({ scrolled: 0, tall: 0, shellTop: 0, shellScrolled: 0, mainScrolled: 0, sidebarBottom: 400 });
  // The tab bar is still at the top of the page panel, 8px under the window's edge (ADR-0063).
  expect(await page.locator(".tabstrip").evaluate((el) => el.getBoundingClientRect().top)).toBe(8);
});

const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

test("the frame: the page floats as one panel 8px from the window's edges, from 1280px to 400px and at 200% zoom; the window never scrolls", async ({ page }) => {
  await page.getByRole("treeitem", { name: "Alpha", exact: true }).click();
  await page.getByRole("treeitem", { name: LONG, exact: true }).click({ modifiers: ["ControlOrMeta"] });
  // 640 × 400 CSS px is a 1280 × 800 window at 200% zoom (WCAG 1.4.10); 400 × 800 is an 800px window at 200%.
  for (const [width, height] of [[1280, 800], [1024, 800], [860, 800], [720, 600], [640, 400], [600, 800], [520, 800], [400, 800]] as const) {
    await page.setViewportSize({ width, height });
    await settled(page);
    const at = `${width}×${height}`;
    const frame = await page.evaluate(() => {
      const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
      const panel = box(".main");
      const side = box(".sidebar");
      return {
        scrollsX: document.documentElement.scrollWidth > innerWidth,
        scrollsY: document.documentElement.scrollHeight > innerHeight,
        right: Math.round(innerWidth - panel.right),
        bottom: Math.round(innerHeight - panel.bottom),
        top: Math.round(panel.top - (side.bottom <= panel.top + 1 ? side.bottom : 0)),
        left: Math.round(panel.left - (side.bottom <= panel.top + 1 ? 0 : side.right)),
        radius: getComputedStyle(document.querySelector(".main")!).borderTopLeftRadius,
        shadow: getComputedStyle(document.querySelector(".main")!).boxShadow !== "none",
        hairline: getComputedStyle(document.querySelector(".sidebar")!).borderRightWidth,
        bar: Math.round(box(".tabstrip").height),
      };
    });
    const narrow = width <= 600;
    expect(frame, at).toEqual({ scrollsX: false, scrollsY: false, right: 8, bottom: 8, top: narrow ? 0 : 8, left: narrow ? 8 : 0, radius: "12px", shadow: true, hairline: "0px", bar: 44 });
    await expect(page.locator(".tabstrip").first(), at).toBeInViewport();
  }
  // The sidebar hidden: the panel keeps its 8px on the left too, and the sky line goes with the sidebar.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("button", { name: "Hide sidebar" }).click();
  await expect(page.getByRole("button", { name: "Show sidebar" })).toBeVisible();
  await settled(page);
  expect(await page.locator(".main").evaluate((el) => Math.round(el.getBoundingClientRect().left))).toBe(8);
  await expect(page.locator(".sky-line")).toBeHidden();
  await page.getByRole("button", { name: "Show sidebar" }).click();
  await expect(page.locator(".sky-line")).toBeVisible();
});

for (const scheme of ["light", "dark"] as const) {
  test(`the frame passes the accessibility check in ${scheme}, at full width and at 200% zoom`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.getByRole("treeitem", { name: "Alpha", exact: true }).click();
    for (const [width, height] of [[1280, 800], [640, 400]] as const) {
      await page.setViewportSize({ width, height });
      await settled(page);
      const bad = (await new AxeBuilder({ page }).include(".shell").exclude(".tab-panel").withTags(AXE_TAGS).analyze()).violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), `${width}`).toEqual([]);
    }
  });
}

test("with the macOS overlay title bar, a press on empty bar space or the window buttons' row moves the window; dragging a tab never does", async ({ page }) => {
  // As main.tsx marks the macOS app's window, and Tauri's drag script (tauri 2.12 src/window/scripts/drag.js, its rules
  // copied here) would answer a press: it records a window drag instead of starting one.
  await page.addInitScript(() => {
    // Before the app's scripts run: the <html> element exists only once the parser has made it.
    const mark = new MutationObserver(() => {
      if (!document.documentElement) return;
      document.documentElement.setAttribute("data-titlebar", "overlay");
      mark.disconnect();
    });
    mark.observe(document, { childList: true });
    const CLICKABLE = new Set(["A", "BUTTON", "INPUT", "SELECT", "TEXTAREA", "LABEL", "SUMMARY"]);
    const ROLES = new Set(["button", "link", "menuitem", "tab", "checkbox", "radio", "switch", "option"]);
    const clickable = (el: HTMLElement) =>
      CLICKABLE.has(el.tagName) || (el.hasAttribute("contenteditable") && el.getAttribute("contenteditable") !== "false") || (el.hasAttribute("tabindex") && el.getAttribute("tabindex") !== "-1") || ROLES.has(el.getAttribute("role") ?? "");
    const isDragRegion = (path: EventTarget[]) => {
      for (const el of path) {
        if (!(el instanceof HTMLElement)) continue;
        const attr = el.getAttribute("data-tauri-drag-region");
        if (clickable(el) && attr === null) return false;
        if (attr === null) continue;
        if (attr === "false") return false;
        if (attr === "deep") return true;
        if (attr === "" || attr === "true") return el === path[0];
      }
      return false;
    };
    const starts: string[] = [];
    (window as unknown as { __windowDrags: string[] }).__windowDrags = starts;
    document.addEventListener("mousedown", (e) => {
      if (e.button === 0 && (e.detail === 1 || e.detail === 2) && isDragRegion(e.composedPath())) starts.push((e.target as Element).className);
    });
  });
  await page.reload();
  await pickSpace(page);
  await page.getByRole("treeitem", { name: "Alpha", exact: true }).click();
  await page.getByRole("treeitem", { name: "Beta", exact: true }).click({ modifiers: ["ControlOrMeta"] });
  await settled(page);
  const drags = () => page.evaluate(() => (window as unknown as { __windowDrags: string[] }).__windowDrags.slice());

  // The sidebar starts under the window buttons' row and the sky line runs under them.
  const side = (await page.locator(".sidebar").evaluate((el) => parseFloat(getComputedStyle(el).paddingTop)));
  expect(side).toBe(60);
  expect(await page.locator(".sky-line").evaluate((el) => Math.round(el.getBoundingClientRect().top))).toBe(48);

  // A real pointer drag of a tab along the bar reorders it and never moves the window.
  const alpha = (await page.getByRole("tab", { name: "Alpha" }).boundingBox())!;
  const beta = (await page.getByRole("tab", { name: "Beta" }).boundingBox())!;
  await page.mouse.move(alpha.x + 20, alpha.y + alpha.height / 2);
  await page.mouse.down();
  await page.mouse.move(alpha.x + 40, alpha.y + alpha.height / 2, { steps: 4 });
  await page.mouse.move(beta.x + beta.width - 10, beta.y + beta.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect(page.getByRole("tab")).toHaveText(["Beta", "Alpha"]);
  // Clicks on a tab and on the new-tab button do not either.
  await page.getByRole("tab", { name: "Beta" }).click();
  await page.getByRole("button", { name: "New tab" }).hover();
  await page.mouse.down();
  await page.mouse.up();
  await page.keyboard.press("ControlOrMeta+w");
  expect(await drags()).toEqual([]);

  // The empty bar after the new-tab button, and the window buttons' row over the sidebar, do.
  const fill = (await page.locator(".tab-fill").boundingBox())!;
  await page.mouse.click(fill.x + fill.width / 2, fill.y + fill.height / 2);
  await page.mouse.click(120, 20);
  expect(await drags()).toEqual(["tab-fill", "frame-top"]);

  // With the sidebar hidden, the first bar keeps the window buttons' room before its first button.
  await page.keyboard.press("ControlOrMeta+Backslash");
  const show = page.getByRole("button", { name: "Show sidebar" });
  await expect(show).toBeVisible();
  await settled(page);
  expect((await show.boundingBox())!.x).toBeGreaterThanOrEqual(84);
  await page.keyboard.press("ControlOrMeta+Backslash");
});

test("Settings: one section at a time, chosen from its tab by pointer or arrow keys, in both themes; the shell stays put", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 600 });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const list = page.getByRole("tablist", { name: "Settings sections" });
  await expect(list).toHaveAttribute("aria-orientation", "vertical");
  await expect(list.getByRole("tab", { name: "Appearance" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name: "Appearance" })).toBeVisible();
  for (const name of ["Connected apps", "Notifications", "Help and feedback"]) {
    await list.getByRole("tab", { name }).click();
    await expect(list.getByRole("tab", { name }), name).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tabpanel", { name }), name).toBeVisible();
    await expect(page.getByRole("tabpanel", { name: "Appearance" }), name).toBeHidden();
    expect(await page.evaluate(() => window.scrollY), name).toBe(0);
    expect(await page.locator(".shell").evaluate((el) => [el.scrollTop, (el.querySelector(".main") as HTMLElement).scrollTop]), name).toEqual([0, 0]);
    await expect(page.locator(".tabstrip").first(), name).toBeInViewport();
  }
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await settled(page);
    await page.screenshot({ path: join(SHOTS, `settings-tabs-${scheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
  // The keyboard: arrows move and choose, Home goes to the first.
  // The tab before Help and feedback in the App group (this build has no Updates section).
  const names = await list.getByRole("tab").allTextContents();
  const before = names[names.indexOf("Help and feedback") - 1]!;
  await list.getByRole("tab", { name: "Help and feedback" }).focus();
  await page.keyboard.press("ArrowUp");
  await expect(list.getByRole("tab", { name: before })).toBeFocused();
  await expect(page.getByRole("tabpanel", { name: before })).toBeVisible();
  await page.keyboard.press("Home");
  await expect(list.getByRole("tab", { name: "Appearance" })).toBeFocused();
  await expect(page.getByRole("tabpanel", { name: "Appearance" })).toBeVisible();
  await settled(page); // the section fades in; axe reads colours mid-fade as too faint
  expect((await new AxeBuilder({ page }).include(".settings-layout").analyze()).violations.map((v) => v.id)).toEqual([]);
});

test("Settings: the search box filters the page to the matching settings, in both themes, and Escape clears it", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 700 });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const search = page.getByRole("searchbox", { name: "Find a setting" });
  const nav = page.getByRole("tablist", { name: "Settings sections" });
  await search.fill("rebuild");
  await expect(nav.getByRole("tab")).toHaveText(["Private Space"]);
  await expect(page.getByRole("button", { name: "Rebuild index" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Switch Private Space" })).toBeHidden();
  await search.fill("language");
  await expect(nav.getByRole("tab")).toHaveText(["Appearance"]);
  await expect(page.getByRole("combobox", { name: "Language" })).toBeVisible();
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await settled(page);
    await page.screenshot({ path: join(SHOTS, `settings-search-${scheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
  await settled(page); // the section fades in; axe reads colours mid-fade as too faint
  expect((await new AxeBuilder({ page }).include(".settings-layout").analyze()).violations.map((v) => v.id)).toEqual([]);
  await search.fill("qqqq");
  await expect(page.getByText("No setting matches “qqqq”")).toBeVisible();
  await search.press("Escape");
  await expect(search).toHaveValue("");
  // Back to the section chosen before the search.
  await expect(page.getByRole("combobox", { name: "Theme" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Switch Private Space" })).toBeHidden();
});

test("Settings: a row's controls sit right of its name, and below it from the same edge at 600px; nothing overflows (spec 6.1)", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const list = page.getByRole("tablist", { name: "Settings sections" });
  await expect(list.locator(".settings-group")).toHaveText(["You", "This Private Space", "Connections", "App"]);
  const row = page.locator(".set-row").filter({ has: page.getByRole("combobox", { name: "Theme" }) });
  const parts = () => row.evaluate((el) => {
    const [text, controls] = [el.querySelector(".set-row-text")!, el.querySelector(".set-row-controls")!].map((x) => x.getBoundingClientRect());
    return { below: controls!.top >= text!.bottom - 1, sameLeft: Math.abs(controls!.left - text!.left) < 1 };
  });
  expect(await parts()).toEqual({ below: false, sameLeft: false });
  const overflows = () =>
    page.evaluate(() => {
      const box = document.querySelector(".settings")!.getBoundingClientRect();
      // 4px: a switch's 3px transparent border, its larger hit target (settings.css), may reach past the edge.
      const out = [...document.querySelectorAll<HTMLElement>(".settings > section:not([hidden]) *")].filter((el) => el.getClientRects().length > 0 && el.getBoundingClientRect().right > box.right + 4);
      return { scrolls: document.querySelector(".settings-scroll")!.scrollWidth > document.querySelector(".settings-scroll")!.clientWidth, out: out.map((el) => el.className || el.tagName) };
    });
  expect(await overflows()).toEqual({ scrolls: false, out: [] });
  await page.setViewportSize({ width: 600, height: 800 });
  await settled(page);
  for (const name of ["Appearance", "Private Space", "Notifications", "Thoth assistant"]) {
    await list.getByRole("tab", { name }).click();
    await settled(page);
    expect(await overflows(), name).toEqual({ scrolls: false, out: [] });
    if (name === "Appearance") expect(await parts()).toEqual({ below: true, sameLeft: true });
  }
  await page.screenshot({ path: join(SHOTS, "settings-600.png") });
});

test("a section's drag grip is hidden and takes no room until the pointer is over its header; the name does not move", async ({ page, browserName }) => {
  const section = page.locator('.side-section[data-section="private"]');
  const header = section.locator(":scope > .sec");
  const grip = section.getByRole("button", { name: /^Section options: / });
  const name = section.locator(".sec-name");
  const width = () => grip.evaluate((el) => Math.round(el.getBoundingClientRect().width));
  await page.mouse.move(700, 500);
  await settled(page);
  expect(await width()).toBe(0);
  const nameX = (await name.boundingBox())!.x;
  await header.hover();
  await expect.poll(width).toBe(24);
  await expect(grip).toHaveCSS("opacity", "1");
  expect((await name.boundingBox())!.x).toBe(nameX);
  // A mouse click on the name folds the section and leaves the grip hidden once the pointer leaves.
  await section.locator(".sec-toggle").click();
  await page.mouse.move(700, 500);
  await expect.poll(width).toBe(0);
  await section.locator(".sec-toggle").click();
  // The keyboard still reaches it: Tab from the name shows it, and its menu opens.
  await section.locator(".sec-toggle").focus();
  await page.keyboard.press(await nextKey(page, browserName));
  await expect(grip).toBeFocused();
  await expect.poll(width).toBe(24);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
});
