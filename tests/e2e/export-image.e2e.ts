/**
 * Share as image (0.19.0) on the real desktop UI (Chromium, real Rust host, the e2e bridge): a Thai page of 2 to 4
 * pictures, "Share as image…" from the tree's menu, previews, then Save into the folder the host's picker answers
 * (`--pick-save`, the harness's stand-in for the folder dialog). The files are new, named after the page, and each one a
 * real 1080 × 1350 PNG (read from its IHDR; laid out at 540 × 675 CSS px, drawn at 2×). Closing the dialog takes the
 * off-screen layout away with it. A page past 10 pictures gets the PDF offered instead.
 */
import { expect, test, type Page } from "@playwright/test";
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
const revealed: unknown[] = [];

test.beforeAll(async () => {
  built = await buildAll();
});

test.beforeEach(async ({ page, context }) => {
  revealed.length = 0;
  scratch = await realpath(await mkdtemp(join(tmpdir(), "thoth-e2e-export-image-")));
  const vault = join(scratch, "Vault");
  saved = join(scratch, "Pictures");
  await mkdir(vault);
  await mkdir(saved);
  const body = (n: number) => Array.from({ length: n }, (_, i) => `${i + 1}. ${THAI}`).join("\n\n");
  await writeFile(join(vault, "Trip notes.md"), `# Trip notes\n\n${body(12)}\n`);
  await writeFile(join(vault, "Long trip.md"), `# Long trip\n\n${body(120)}\n`);
  bridge = await startBridge({ dist: built.dist, bridgeDir: built.bridgeDir, host: { binary: built.binary, pickVault: vault, pickSave: saved, dataDir: join(scratch, "data"), onHostEvent: (event, payload) => event === "vault.revealed" && revealed.push(payload) } });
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

const share = async (page: Page, name: string) => {
  await page.getByRole("tree", { name: "Pages in this Private Space" }).getByRole("treeitem", { name, exact: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Share as image…" }).click();
  const dialog = page.getByRole("dialog", { name: "Share as image" });
  await expect(dialog).toBeVisible();
  return dialog;
};

test("a Thai page shared as pictures: previews, then 1080 × 1350 PNGs saved as new files named after the page", async ({ page }) => {
  const dialog = await share(page, "Trip notes");
  const previews = dialog.getByRole("img", { name: /^Picture \d+ of \d+$/ });
  await expect(previews.first()).toBeVisible({ timeout: 20_000 });
  const n = await previews.count();
  expect(n >= 2 && n <= 4).toBe(true);
  await expect(dialog.getByText(`1/${n}`, { exact: true })).toBeVisible();
  // The off-screen layout is never on screen.
  expect(await page.locator(".export-offscreen").evaluate((el) => el.getBoundingClientRect().right <= 0)).toBe(true);

  // A click shows a preview large, big enough to read; Esc goes back to the previews.
  const small = (await previews.first().boundingBox())!;
  await dialog.getByRole("button", { name: `Picture 1 of ${n}` }).click();
  const large = page.getByRole("dialog", { name: `Picture 1 of ${n}` });
  const shown = (await large.getByRole("img").boundingBox())!;
  expect(shown.width).toBeGreaterThan(2 * small.width);
  expect(Math.abs(shown.height / shown.width - 1350 / 1080)).toBeLessThan(0.01);
  expect(await large.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(large).toBeHidden();
  await expect(dialog.getByRole("button", { name: `Picture 1 of ${n}` })).toBeFocused();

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

  // The first picture, selected in the file manager.
  await dialog.getByRole("button", { name: /^Show in/ }).click();
  await expect.poll(() => revealed).toEqual([{ root: saved, entry: join(saved, "Trip notes 1.png") }]);

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.locator(".export-offscreen")).toHaveCount(0);
});

test("a page that needs more than 10 pictures offers a PDF instead, and saves nothing", async ({ page }) => {
  const dialog = await share(page, "Long trip");
  await expect(dialog.getByRole("alert")).toHaveText("This page needs more than 10 pictures. Export it as a PDF instead?", { timeout: 20_000 });
  await expect(dialog.getByRole("button", { name: "Export as PDF" })).toBeVisible();
  await expect(dialog.getByRole("img")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Save…" })).toHaveCount(0);
  expect(await readdir(saved)).toEqual([]);
});
