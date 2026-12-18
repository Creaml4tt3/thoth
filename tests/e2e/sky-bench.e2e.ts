/**
 * Thoth's Sky at 10,000 pages (ADR-0066, release gate 5), in Chromium on the real host: the time from the Board button to
 * the first Sky frame, the frame intervals while the sky is panned and zoomed, about 30 frames a second while it is
 * still and only its own motion runs, and no frame at all while it is still with reduced motion (gate 4). Numbers, not a pass/fail gate on shared CI runners: run with SKY_BENCH=1; it prints what it measured.
 * Chromium only: Tauri's WKWebView and WebView2 are not measured here.
 */
import { expect, test } from "@playwright/test";
import { mkdir, mkdtemp, realpath, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { startBridge, type Bridge } from "./bridge.ts";
import { buildAll } from "./setup.ts";
import { pickSpace } from "./pick-space.ts";

test.skip(!process.env.SKY_BENCH, "set SKY_BENCH=1 to measure the Sky at 10,000 pages");
test.setTimeout(900_000);

const PAGES = Number(process.env.BENCH_PAGES ?? 10_000);
const DAY = 86_400_000;
const words = ["Roadmap", "Budget", "Hiring", "Launch", "Research", "Design", "Travel", "Garden", "Reading", "Health"];
const title = (i: number) => `${words[i % words.length]} ${Math.floor(i / words.length)}`;

async function space(dir: string) {
  const now = Date.now();
  let seed = 20261215;
  const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
  for (let i = 0; i < PAGES; i++) {
    const file = join(dir, `F${i % 12}/${title(i)}.md`);
    await mkdir(dirname(file), { recursive: true });
    const tags = i % 4 ? "" : "---\ntags: [work]\n---\n";
    await writeFile(file, `${tags}# ${title(i)}\n\nSee [[${title((i * 7 + 1) % PAGES)}]] and [[${title(Math.floor(rand() * PAGES))}]].\n`);
    const when = new Date(now - rand() * 3 * 365 * DAY);
    await utimes(file, when, when);
  }
}

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]! : NaN;
};

test("10,000 pages: the first Sky frame, frames while moving, about 30 a second while still, none with reduced motion", async ({ page }) => {
  const built = await buildAll();
  const scratch = await realpath(await mkdtemp(join(tmpdir(), "thoth-e2e-sky-bench-")));
  const vault = join(scratch, "Vault");
  await space(vault);
  let bridge: Bridge | undefined;
  try {
    bridge = await startBridge({ dist: built.dist, bridgeDir: built.bridgeDir, host: { binary: built.binary, pickVault: vault, dataDir: join(scratch, "data") } });
    await page.context().route((url) => !url.href.startsWith(bridge!.url), (route) => route.abort());
    await page.addInitScript(bridge.initScript);
    // Each Sky frame starts with one setTransform on the Sky's own canvas (SkyView's step): count those.
    await page.addInitScript(() => {
      const w = window as unknown as { __skyFrames: number[] };
      w.__skyFrames = [];
      const proto = CanvasRenderingContext2D.prototype;
      const set = proto.setTransform as (...a: unknown[]) => void;
      proto.setTransform = function (this: CanvasRenderingContext2D, ...a: unknown[]) {
        if (this.canvas instanceof HTMLCanvasElement && this.canvas.classList.contains("board-sky-canvas")) w.__skyFrames.push(performance.now());
        return set.apply(this, a);
      } as typeof proto.setTransform;
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(bridge.url);
    await pickSpace(page);
    await expect(page.getByRole("tree", { name: "Pages in this Private Space" })).toBeVisible({ timeout: 300_000 });
    // The Shell's sidebar, not the Getting ready view's tree (same name): the clock starts once the space is ready.
    await expect(page.getByRole("complementary", { name: "Sidebar" })).toBeVisible({ timeout: 300_000 });
    const frames = () => page.evaluate(() => (window as unknown as { __skyFrames: number[] }).__skyFrames.slice());

    const clicked = await page.evaluate(() => performance.now());
    await page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Board", exact: true }).click();
    const sky = page.getByRole("application", { name: "Overview" });
    await expect(sky.locator(".board-sky-star").first()).toBeAttached({ timeout: 300_000 });
    const buttonAt = await page.evaluate(() => performance.now());
    await expect.poll(async () => (await frames()).length, { timeout: 60_000 }).toBeGreaterThan(0);
    const first = (await frames())[0]!;
    const stars = await sky.locator(".board-sky-star").count();
    console.log(`[sky-bench] ${PAGES} pages: first Sky frame ${Math.round(first - clicked)} ms, first star button ${Math.round(buttonAt - clicked)} ms after the Board button (${stars} buttons in view)`);

    await page.waitForTimeout(2500); // the intro ends
    const box = (await sky.boundingBox())!;
    const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
    const start = await page.evaluate(() => performance.now());
    // About 3 s of input: drag around, wheel in to the Stars and out again, drag at that zoom.
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 0; i < 60; i++) await page.mouse.move(cx + Math.sin(i / 9) * 300, cy + Math.cos(i / 9) * 200);
    await page.mouse.up();
    for (let i = 0; i < 15; i++) (await page.mouse.wheel(0, -120), await page.waitForTimeout(40));
    await page.mouse.down();
    for (let i = 0; i < 40; i++) await page.mouse.move(cx + Math.sin(i / 7) * 250, cy + Math.cos(i / 7) * 150);
    await page.mouse.up();
    for (let i = 0; i < 15; i++) (await page.mouse.wheel(0, 120), await page.waitForTimeout(40));
    const end = await page.evaluate(() => performance.now());
    const moving = (await frames()).filter((t) => t >= start && t <= end);
    const gaps = moving.slice(1).map((t, i) => t - moving[i]!);
    console.log(
      `[sky-bench] moving for ${Math.round(end - start)} ms: ${moving.length} frames, interval p50 ${pct(gaps, 50).toFixed(1)} ms, p95 ${pct(gaps, 95).toFixed(1)} ms, max ${Math.max(...gaps).toFixed(1)} ms`,
    );

    await page.mouse.move(box.x + 4, box.y + box.height - 4); // off the stars, so no hover changes
    await page.waitForTimeout(1500); // the zoom eases out
    // Still for longer than STILL_MS: the sky's own motion runs at about 30 fps (a hidden or unfocused window runs none).
    await page.waitForTimeout(2000);
    const before = (await frames()).length;
    await page.waitForTimeout(2000);
    const idle = (await frames()).slice(before);
    const idleGaps = idle.slice(1).map((t, i) => t - idle[i]!);
    console.log(`[sky-bench] frames drawn in 2 s with no input: ${idle.length} (interval p50 ${pct(idleGaps, 50).toFixed(1)} ms)`);
    expect(idle.length).toBeLessThanOrEqual(2 * 31 + 3);
    // The loop was running (else "none with reduced motion" below proves nothing): then reduced motion stops it.
    expect(idle.length).toBeGreaterThan(20);
    // Reduced motion: no frame at all while nothing changes.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForTimeout(300);
    const reducedBefore = (await frames()).length;
    await page.waitForTimeout(2000);
    const reducedIdle = (await frames()).length - reducedBefore;
    console.log(`[sky-bench] frames drawn in 2 s with no input, reduced motion: ${reducedIdle}`);
    expect(reducedIdle).toBe(0);
  } finally {
    await bridge?.close();
    await rm(scratch, { recursive: true, force: true });
  }
});
