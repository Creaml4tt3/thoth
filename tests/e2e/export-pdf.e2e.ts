/**
 * Export as PDF (0.19.0), the export window's page in Chromium. A browser has no second native window, so this opens
 * `export.html` the way the shell's `export_open` does and hands it a page through the hooks the window uses
 * (`window.__THOTH_EXPORT__`, the seam the Tauri hooks fill in the app): the page renders the title and a Thai
 * paragraph, prints (`export_print` says "web", so `window.print()`) only once its image decoded, then reports and
 * closes itself. Making the window, its label and its refusal during a Quit are the shell's unit tests (lib.rs); the
 * print dialog itself is checked by hand on macOS. The window is shown: the view on screen is the print preview.
 */
import { expect, test } from "@playwright/test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startBridge, type Bridge } from "./bridge.ts";
import { buildAll } from "./setup.ts";

// A 2×2 PNG as a data URL: what the opener turns an image into before it sends the page.
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";
const THAI = "สวัสดีครับ วันนี้อากาศดี เราไปเที่ยวทะเลกัน";
const PAYLOAD = { title: "Trip notes", markdown: `${THAI}\n\n![Beach](beach.png)\n\nLast line.\n`, media: { "beach.png": PNG } };

let built: { dist: string; bridgeDir: string; binary: string };
let scratch: string;
let bridge: Bridge;

test.beforeAll(async () => {
  built = await buildAll();
});

test.beforeEach(async () => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), "thoth-e2e-export-pdf-")));
  bridge = await startBridge({ dist: built.dist, bridgeDir: built.bridgeDir, host: { binary: built.binary, dataDir: join(scratch, "data") } });
});

test.afterEach(async () => {
  await bridge?.close();
  await rm(scratch, { recursive: true, force: true });
});

test("the export window prints the page once its image decoded, then closes", async ({ page }) => {
  await page.addInitScript((payload) => {
    const log: unknown[][] = [];
    (window as unknown as { __exportLog: unknown[][] }).__exportLog = log;
    const image = () => document.querySelector<HTMLImageElement>(".export-view img");
    window.print = () => void log.push(["print", image()?.complete === true && (image()?.naturalWidth ?? 0) > 0]);
    (window as unknown as { __THOTH_EXPORT__: unknown }).__THOTH_EXPORT__ = {
      receive: async () => {
        log.push(["ready"]);
        return payload;
      },
      print: async () => {
        log.push(["export_print"]);
        return "web";
      },
      done: async (error: string | null) => void log.push(["done", error]),
      close: async () => void log.push(["close"]),
    };
  }, PAYLOAD);
  await page.goto(`${bridge.url}/export.html?window=export-1&opener=main`);

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Trip notes");
  await expect(page.getByText(THAI)).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __exportLog: unknown[][] }).__exportLog)).toEqual([["ready"], ["export_print"], ["print", true], ["done", null], ["close"]]);
  // The page sets its own title, which the print dialog offers as the PDF's name.
  expect(await page.title()).toBe("Trip notes");
  // Printing never clips to the view's on-screen width.
  await page.emulateMedia({ media: "print" });
  expect(await page.locator(".export-view").evaluate((el) => getComputedStyle(el).width === `${el.parentElement!.clientWidth}px`)).toBe(true);
});
