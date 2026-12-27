/**
 * Tasks across pages (0.18.0) on the real desktop UI (Chromium, the real Rust host through the bridge): the Tasks view
 * from the sidebar, a tick with Space that changes exactly one byte of a CRLF file, and Undo that puts the file back.
 */
import { expect, test } from "@playwright/test";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { startBridge, type Bridge } from "./bridge.ts";
import { buildAll } from "./setup.ts";
import { pickSpace } from "./pick-space.ts";

let built: { dist: string; bridgeDir: string; binary: string };
let scratch: string;
let vault: string;
let bridge: Bridge;

const pad = (n: number) => String(n).padStart(2, "0");
const now = new Date();
const TODAY = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const DAILY = "Daily/2026-12-16.md";
const SEED = `# 2026-12-16\r\n\r\n- [ ] Call the bank 📅 ${TODAY}\r\n- [ ] Water the plants\r\n`;

test.use({ viewport: { width: 1280, height: 900 } });

test.beforeAll(async () => {
  built = await buildAll();
});

test.beforeEach(async ({ page, context }) => {
  scratch = await realpath(await mkdtemp("/tmp/thoth-e2e-tasks-"));
  vault = join(scratch, "Notes");
  await mkdir(dirname(join(vault, DAILY)), { recursive: true });
  await writeFile(join(vault, DAILY), SEED);
  bridge = await startBridge({ dist: built.dist, bridgeDir: built.bridgeDir, host: { binary: built.binary, pickVault: vault, dataDir: join(scratch, "data") } });
  await context.route((url) => !url.href.startsWith(bridge.url), (route) => route.abort());
  await page.addInitScript(bridge.initScript);
  await page.goto(bridge.url);
  await pickSpace(page);
});

test.afterEach(async () => {
  await bridge?.close();
  await rm(scratch, { recursive: true, force: true });
});

const onDisk = () => readFile(join(vault, DAILY), "utf8");

test("tick a task with Space, then Undo: one byte changes, CRLF kept, and the file comes back", async ({ page }) => {
  await page.getByRole("group", { name: "Views" }).getByRole("button", { name: "Tasks" }).click();
  const today = page.getByRole("list", { name: "Today, 1 task" });
  await expect(today).toBeVisible();
  const row = today.getByRole("listitem").filter({ hasText: "Call the bank" });
  await row.focus();
  await page.keyboard.press("Space");
  await expect(page.getByText("Ticked “Call the bank”")).toBeVisible();

  await expect.poll(onDisk).not.toBe(SEED);
  const ticked = await onDisk();
  expect(ticked).toBe(SEED.replace("- [ ] Call", "- [x] Call"));
  const diff = [...SEED].filter((c, i) => c !== [...ticked][i]).length;
  expect(diff).toBe(1);
  expect(ticked.split("\r\n")).toHaveLength(SEED.split("\r\n").length);
  await expect(today).toBeHidden();

  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(onDisk).toBe(SEED);
  await expect(page.getByRole("list", { name: "Today, 1 task" })).toBeVisible();
  await expect(row.getByRole("checkbox")).not.toBeChecked();
});

test("beside the sidebar in a small window, a task keeps its name: the page goes on a line of its own", async ({ page }) => {
  await writeFile(join(vault, DAILY), SEED.replace("Call the bank", "Buy green tea for the team"));
  await page.setViewportSize({ width: 690, height: 800 });
  await page.getByRole("group", { name: "Views" }).getByRole("button", { name: "Tasks" }).click();
  const row = page.getByRole("list", { name: "Today, 1 task" }).getByRole("listitem");
  const name = row.locator(".tasks-text");
  await expect(name).toHaveText("Buy green tea for the team");
  await expect.poll(async () => (await name.boundingBox())!.width).toBeGreaterThan(140);
  const [text, where] = [(await name.boundingBox())!, (await row.locator(".tasks-page").boundingBox())!];
  expect(where.y).toBeGreaterThanOrEqual(text.y + text.height - 1);
});
