/**
 * Share as image (0.19.0) on the real desktop UI (Chromium, real Rust host, the e2e bridge): a Thai page about three
 * screens long, "Share as image…" from the tree's menu, previews, then Save into the folder the host's picker answers
 * (`--pick-save`, the harness's stand-in for the folder dialog). The files are new, named after the page, and each one a
 * real 1080 × 1350 PNG (read from its IHDR). Closing the dialog takes the off-screen layout away with it.
 */
import { expect, test } from "@playwright/test";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startBridge, type Bridge } from "./bridge.ts";
import { buildAll } from "./setup.ts";
import { pickSpace } from "./pick-space.ts";

const THAI = "วันนี้เราไปเที่ยวทะเลกับเพื่อน ๆ อากาศดีมาก ท้องฟ้าสดใส น้ำทะเลใส เราเดินเล่นริมหาด เก็บเปลือกหอย และกินอาหารทะเลอร่อย ๆ ด้วยกันจนถึงเย็น";

let built: { dist: string; bridgeDir: string; binary: string };
let scratch: string;
let saved: string;
let bridge: Bridge;

test.beforeAll(async () => {
  built = await buildAll();
});

test.beforeEach(async ({ page, context }) => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), "thoth-e2e-export-image-")));
  const vault = join(scratch, "Vault");
  saved = join(scratch, "Pictures");
  await mkdir(vault);
  await mkdir(saved);
  const body = Array.from({ length: 34 }, (_, i) => `${i + 1}. ${THAI}`).join("\n\n");
  await writeFile(join(vault, "Trip notes.md"), `# Trip notes\n\n${body}\n`);
  bridge = await startBridge({ dist: built.dist, bridgeDir: built.bridgeDir, host: { binary: built.binary, pickVault: vault, pickSave: saved, dataDir: join(scratch, "data") } });
  await context.route((url) => !url.href.startsWith(bridge.url), (route) => route.abort());
  await page.addInitScript(bridge.initScript);
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.goto(bridge.url);
  await pickSpace(page);
});

test.afterEach(async ({ page }) => {
  await page.close();
  await bridge?.close();
  await rm(scratch, { recursive: true, force: true });
});

function pngSize(bytes: Buffer): { width: number; height: number } {
  expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  expect(bytes.subarray(12, 16).toString("ascii")).toBe("IHDR");
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

test("a Thai page shared as pictures: previews, then 1080 × 1350 PNGs saved as new files named after the page", async ({ page }) => {
  const tree = page.getByRole("tree", { name: "Pages in this Private Space" });
  await tree.getByRole("treeitem", { name: "Trip notes", exact: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Share as image…" }).click();
  const dialog = page.getByRole("dialog", { name: "Share as image" });
  await expect(dialog).toBeVisible();
  const previews = dialog.getByRole("img", { name: /^Picture \d+ of \d+$/ });
  await expect(previews.first()).toBeVisible({ timeout: 20_000 });
  const n = await previews.count();
  expect(n === 2 || n === 3).toBe(true);
  await expect(dialog.getByText(`1/${n}`, { exact: true })).toBeVisible();
  // The off-screen layout is never on screen.
  expect(await page.locator(".export-offscreen").evaluate((el) => el.getBoundingClientRect().right <= 0)).toBe(true);

  await dialog.getByRole("button", { name: "Save…" }).click();
  await expect(dialog.getByRole("status")).toHaveText(`Saved ${n} pictures.`);
  const names = (await readdir(saved)).sort();
  expect(names).toEqual(Array.from({ length: n }, (_, i) => `Trip notes ${i + 1}.png`));
  for (const name of names) {
    const bytes = await readFile(join(saved, name));
    expect(pngSize(bytes)).toEqual({ width: 1080, height: 1350 });
    // Text was drawn: a blank 1080 × 1350 picture compresses to a few kB.
    expect(bytes.length).toBeGreaterThan(20_000);
  }

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.locator(".export-offscreen")).toHaveCount(0);
});
