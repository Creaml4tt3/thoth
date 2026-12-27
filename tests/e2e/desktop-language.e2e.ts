/**
 * The desktop UI's language, fonts and Private Space folder, in Chromium on the real Rust host (the e2e bridge):
 *
 * 1. A Thai system (`locale: th-TH`) gets the Thai UI; Settings → Language switches to English and back to System.
 * 2. The bundled Inter and Noto Sans Thai load from the app itself, with every other request blocked.
 * 3. Settings shows the folder shortened, with the full path as a tooltip, and Show in Finder reaches the host.
 */
import { expect, test } from "@playwright/test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startBridge, type Bridge } from "./bridge.ts";
import { buildAll } from "./setup.ts";
import { settled } from "./settled.ts";
import { START, pickSpace } from "./pick-space.ts";
import { choose } from "./select.ts";

let built: { dist: string; bridgeDir: string; binary: string };
let scratch: string;
let vault: string;
let bridge: Bridge;
const revealed: unknown[] = [];
const blocked: string[] = [];

test.use({ locale: "th-TH" });

test.beforeAll(async () => {
  built = await buildAll();
});

test.beforeEach(async ({ page, context }) => {
  revealed.length = 0;
  blocked.length = 0;
  scratch = await realpath(await mkdtemp(join(tmpdir(), "thoth-e2e-lang-")));
  vault = join(scratch, "Vault");
  await mkdir(vault);
  bridge = await startBridge({
    dist: built.dist,
    bridgeDir: built.bridgeDir,
    host: { binary: built.binary, pickVault: vault, dataDir: join(scratch, "data"), onHostEvent: (event, payload) => event === "vault.revealed" && revealed.push(payload) },
  });
  // No network: only the bridge origin is reachable, so fonts can only come from the app.
  await context.route(
    (url) => !url.href.startsWith(bridge.url),
    (route) => {
      blocked.push(route.request().url());
      return route.abort();
    },
  );
  await page.addInitScript(bridge.initScript);
  await page.goto(bridge.url);
});

test.afterEach(async ({ page }) => {
  await page.close();
  await bridge.close();
  await rm(scratch, { recursive: true, force: true });
});

test("a Thai system gets the Thai UI with the bundled fonts, and Settings changes the language", async ({ page }) => {
  await expect(page.locator("html")).toHaveAttribute("lang", "th");
  await page.getByRole("button", { name: "เริ่ม Private Space ใหม่" }).click();
  await page.getByRole("button", { name: "เริ่มเขียน" }).click();
  await page.getByRole("button", { name: "ยังไม่ทำตอนนี้" }).click();
  // Since 0.2.6 New page makes "ไม่มีชื่อ" (Untitled) and starts its rename in the tree.
  await page.getByRole("button", { name: "หน้าใหม่", exact: true }).click();
  const field = page.getByRole("textbox", { name: /^เปลี่ยนชื่อ ไม่มีชื่อ/ });
  await expect(field).toBeFocused();
  await field.fill("บันทึก");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tab", { selected: true })).toHaveText("บันทึก");
  await expect(page.getByRole("group", { name: "โหมดแก้ไข" })).toBeVisible();

  // Both bundled faces are loaded from the app, for Latin and for Thai text, and nothing was fetched elsewhere.
  const fonts = await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([document.fonts.load('16px "Inter Variable"', "Thoth"), document.fonts.load('16px "Noto Sans Thai"', "บันทึก")]);
    return [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replace(/"/g, ""));
  });
  expect(fonts).toEqual(expect.arrayContaining(["Inter Variable", "Noto Sans Thai"]));
  const families = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
  expect(families).toMatch(/^"Inter Variable", "Noto Sans Thai"/);
  expect(blocked.filter((u) => /font|woff/i.test(u))).toEqual([]);

  // Settings → Language: English now, remembered after a reload, then back to the system's Thai.
  await page.getByRole("button", { name: "การตั้งค่า" }).click();
  await page.getByRole("tablist", { name: "หัวข้อการตั้งค่า" }).getByRole("tab", { name: "หน้าตา" }).click();
  const language = page.getByRole("combobox", { name: "ภาษา" });
  await expect(language).toHaveAttribute("data-value", "system");
  await choose(language, "English");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page.reload();
  await pickSpace(page);
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("tablist", { name: "Settings sections" }).getByRole("tab", { name: "Appearance" }).click();
  await choose(page.getByRole("combobox", { name: "Language" }), "System");
  await expect(page.getByRole("heading", { level: 1, name: "การตั้งค่า" })).toBeVisible();
});

test("Settings shows the folder shortened with the full path as a tooltip, and Show in reaches the host", async ({ page }) => {
  await page.getByRole("button", { name: "เริ่ม Private Space ใหม่" }).click();
  await page.getByRole("button", { name: "เริ่มเขียน" }).click();
  await page.getByRole("button", { name: "ยังไม่ทำตอนนี้" }).click();
  await page.getByRole("button", { name: "การตั้งค่า" }).click();
  await page.getByRole("tablist", { name: "หัวข้อการตั้งค่า" }).getByRole("tab", { name: "Private Space" }).click();
  const location = page.getByTestId("vault-location");
  await expect(location).toHaveAttribute("title", vault);
  const shown = (await location.textContent()) ?? "";
  expect([...shown].length).toBeLessThanOrEqual(48);
  expect(shown.endsWith("Vault")).toBe(true);
  await page.getByRole("button", { name: /^แสดงใน/ }).click();
  await expect.poll(() => revealed).toEqual([{ root: vault }]);
});

test("Thai at 13px fits the sidebar's rows: a tree row with stacked marks, the Pages label, the view switch, the space button and its menu (spec 3.8, 5.4)", async ({ page }) => {
  await page.getByRole("button", { name: "เริ่ม Private Space ใหม่" }).click();
  await page.getByRole("button", { name: "เริ่มเขียน" }).click();
  await page.getByRole("button", { name: "ยังไม่ทำตอนนี้" }).click();
  await page.getByRole("button", { name: "หน้าใหม่", exact: true }).click();
  const field = page.getByRole("textbox", { name: /^เปลี่ยนชื่อ ไม่มีชื่อ/ });
  await expect(field).toBeFocused();
  // Marks above and below the line: the hardest Thai for a 28px row.
  await field.fill("ผู้ใหญ่ปู่ย่าน้ำพุร้อนที่ฤๅษีชี้ทุ่งกุลา");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tab", { selected: true })).toHaveText("ผู้ใหญ่ปู่ย่าน้ำพุร้อนที่ฤๅษีชี้ทุ่งกุลา");
  await page.keyboard.press("Escape"); // the first-run tour
  await page.mouse.move(700, 500);
  await page.evaluate(() => document.fonts.ready);
  const side = page.getByRole("complementary", { name: "แถบด้านข้าง" });
  const overflow = await side.evaluate((root) =>
    [...root.querySelectorAll<HTMLElement>(".tree-label, .sec-name, .views > button > span, .ws-space, .ws-kind")]
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => {
        const box = el.getBoundingClientRect();
        const row = (el.closest(".tree-item, .sec, .views > button, .ws-home") ?? el).getBoundingClientRect();
        return { text: el.textContent, clipped: el.scrollHeight > el.clientHeight + 1, outside: box.top < row.top - 0.5 || box.bottom > row.bottom + 0.5, cut: el.closest(".views") ? el.scrollWidth > el.clientWidth : false };
      })
      .filter((r) => r.clipped || r.outside || r.cut),
  );
  expect(overflow).toEqual([]);
  const rowHeight = await side.getByRole("treeitem", { name: "ผู้ใหญ่ปู่ย่าน้ำพุร้อนที่ฤๅษีชี้ทุ่งกุลา" }).evaluate((el) => el.getBoundingClientRect().height);
  expect(rowHeight).toBeGreaterThanOrEqual(28);
  // No uppercase and no tracking for the Thai group label.
  const label = await side.locator(".sec-toggle").first().evaluate((el) => [getComputedStyle(el).textTransform, getComputedStyle(el).letterSpacing]);
  expect(label[0]).toBe("none");
  expect(label[1]).toMatch(/^(normal|0px)$/);
  if (process.env["SHOTS"]) await page.screenshot({ path: join(process.env["SHOTS"], "sidebar-thai.png"), clip: { x: 0, y: 0, width: 420, height: 720 } });

  // The space switcher (spec 5.4): its rows and group label fit, and the Thai group label is not uppercased or tracked.
  await side.getByRole("button", { name: /, Private Space: สลับพื้นที่$/ }).click();
  const menu = page.getByRole("menu", { name: "สลับพื้นที่" });
  await expect(menu.getByRole("menuitemradio", { checked: true })).toBeFocused();
  await expect(menu).toContainText("พิมพ์เพื่อค้นหา");
  await settled(page); // the pop-in fades it
  const menuOverflow = await menu.evaluate((root) =>
    [...root.querySelectorAll<HTMLElement>(".ctx-text, .ctx-sub, .ctx-label-name, .ctx-note")]
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => {
        const box = el.getBoundingClientRect();
        const row = (el.closest(".ctx-item, .ctx-label") ?? el).getBoundingClientRect();
        return { text: el.textContent, clipped: el.scrollHeight > el.clientHeight + 1, outside: box.top < row.top - 0.5 || box.bottom > row.bottom + 0.5 || box.right > row.right + 0.5 };
      })
      .filter((r) => r.clipped || r.outside),
  );
  expect(menuOverflow).toEqual([]);
  expect(await menu.locator(".ctx-label").first().evaluate((el) => [getComputedStyle(el).textTransform, getComputedStyle(el).letterSpacing])).toEqual(["none", expect.stringMatching(/^(normal|0px)$/)]);
  if (process.env["SHOTS"]) await page.screenshot({ path: join(process.env["SHOTS"], "switcher-thai.png"), clip: { x: 0, y: 0, width: 420, height: 400 } });
  await page.keyboard.press("Escape");
});
