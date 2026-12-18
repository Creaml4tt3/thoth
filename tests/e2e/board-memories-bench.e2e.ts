/**
 * The Memory layer's budget (spec 2026-11-25, "Left to the builder"), in Chromium on the real host: 5,000 pages and 500
 * memories add under 300 ms to the first Overview, and a live memory costs under 16 ms of UI-thread work. Numbers, not
 * a pass/fail gate on shared CI runners: run with BOARD_BENCH=1; it prints what it measured.
 */
import { expect, test, type Page } from "@playwright/test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { startBridge, type Bridge } from "./bridge.ts";
import { buildAll } from "./setup.ts";
import { pickSpace } from "./pick-space.ts";

test.skip(!process.env.BOARD_BENCH, "set BOARD_BENCH=1 to measure the Memory layer");
test.setTimeout(600_000);

const PAGES = Number(process.env.BENCH_PAGES ?? 5000);
const MEMORIES = Number(process.env.BENCH_MEMORIES ?? 500);
const words = ["Roadmap", "Budget", "Hiring", "Launch", "Research", "Design", "Travel", "Garden", "Reading", "Health"];
const title = (i: number) => `${words[i % words.length]} ${Math.floor(i / words.length)}`;

async function space(dir: string, memories: boolean) {
  const put = async (path: string, text: string) => {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), text);
  };
  for (let i = 0; i < PAGES; i++) await put(`F${i % 50}/${title(i)}.md`, `# ${title(i)}\n\nSee [[${title((i * 7 + 1) % PAGES)}]].\n`);
  if (memories)
    for (let i = 0; i < MEMORIES; i++)
      await put(`Memory/m${i}.md`, `---\nkind: note\ntitle: Memory ${i}\ntopic: area${i % 12}/x\nsource: Claude Code\n---\nAbout ${title(i * 3)} and [[${title(i * 11)}]].\n`);
}

/** From the Board button to the Overview drawn (its first note, and a memory card when there are memories). */
async function firstOverview(page: Page, memories: boolean): Promise<number> {
  const start = Date.now();
  await page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Board", exact: true }).click();
  await page.getByRole("group", { name: "Overview view" }).getByRole("button", { name: "Notes" }).click(); // the desk (the Sky is the default)
  const overview = page.getByRole("application", { name: "Overview" });
  // Notes, or squares when it opens below 40 %.
  await expect(overview.locator(".board-note, .board-squares rect").first()).toBeAttached({ timeout: 120_000 });
  console.log(`[bench] pages drawn after ${Date.now() - start} ms`);
  if (memories) {
    // The layer is ready when its toggle shows; its cards may lie outside the first view, so fit everything to see them.
    await expect(page.getByRole("button", { name: "Memories", exact: true })).toBeVisible({ timeout: 120_000 });
    const ready = Date.now() - start;
    await page.getByRole("button", { name: "Zoom to fit" }).click();
    await expect(overview.locator(".board-squares rect[data-kind]").first()).toBeAttached({ timeout: 120_000 });
    return ready;
  }
  return Date.now() - start;
}

async function run(page: Page, memories: boolean, live?: (vault: string, page: Page) => Promise<void>): Promise<number> {
  const built = await buildAll();
  const scratch = await realpath(await mkdtemp(join(tmpdir(), "thoth-e2e-bench-")));
  const vault = join(scratch, "Vault");
  await space(vault, memories);
  let bridge: Bridge | undefined;
  try {
    bridge = await startBridge({ dist: built.dist, bridgeDir: built.bridgeDir, host: { binary: built.binary, pickVault: vault, dataDir: join(scratch, "data") } });
    await page.context().route((url) => !url.href.startsWith(bridge!.url), (route) => route.abort());
    await page.addInitScript(bridge.initScript);
    await page.setViewportSize({ width: 1200, height: 800 });
    await page.goto(bridge.url);
    await pickSpace(page);
    await expect(page.getByRole("tree", { name: "Pages in this Private Space" })).toBeVisible({ timeout: 300_000 });
    // The Shell's sidebar, not the Getting ready view's tree (same name): the clock starts once the space is ready.
    await expect(page.getByRole("complementary", { name: "Sidebar" })).toBeVisible({ timeout: 300_000 });
    const ms = await firstOverview(page, memories);
    await live?.(vault, page);
    return ms;
  } finally {
    await bridge?.close();
    await rm(scratch, { recursive: true, force: true });
  }
}

async function longTasks(p: Page, change: () => Promise<void>, shown: () => Promise<void>): Promise<number> {
  await p.evaluate(() => {
    const w = window as unknown as { __long: number; __obs?: PerformanceObserver };
    w.__long = 0;
    w.__obs?.disconnect();
    w.__obs = new PerformanceObserver((list) => list.getEntries().forEach((e) => (w.__long += e.duration)));
    w.__obs.observe({ type: "longtask" });
  });
  await change();
  await shown();
  await p.waitForTimeout(Number(process.env.BENCH_SETTLE ?? 3000)); // work after the change shows counts too (the index refresh, its re-render)
  return Math.round(await p.evaluate(() => (window as unknown as { __long: number }).__long));
}

test("pages only: the first Overview, then live page edits (the baseline)", async ({ page }) => {
  const ms = await run(page, false, async (vault, p) => {
    for (let i = 0; i < 3; i++) {
      const file = join(vault, `F0/${title(0)}.md`);
      const long = await longTasks(
        p,
        () => writeFile(file, `# ${title(0)}\n\nEdit ${i}.\n`),
        () => p.waitForTimeout(5000),
      );
      console.log(`[bench] live page edit ${i}: long tasks ${long} ms`);
    }
  });
  console.log(`[bench] first Overview, ${PAGES} pages: ${ms} ms`);
});

test("pages and memories: the first Overview, then live memories", async ({ page }) => {
  const ms = await run(page, true, async (vault, p) => {
    // UI-thread work per live memory: long tasks (>50 ms) and total script time while one card appears.
    for (let i = 0; i < 5; i++) {
      // Nothing polls the page while long tasks are counted: counting 5,500 squares from the test is itself a long task
      // in the page (Playwright's query runs there). The card is checked once the window has closed.
      const squares = p.locator(".board-squares rect[data-kind], .board-memory");
      const before = await squares.count();
      const long = await longTasks(
        p,
        () => writeFile(join(vault, `Memory/live${i}.md`), `---\nkind: note\ntitle: Live ${i}\nsource: Codex\n---\nAbout ${title(i)}.\n`),
        () => p.waitForTimeout(5000),
      );
      await expect.poll(() => squares.count(), { timeout: 60_000 }).toBe(before + 1);
      console.log(`[bench] live memory ${i}: long tasks ${long} ms`);
    }
  });
  console.log(`[bench] first Overview, ${PAGES} pages + ${MEMORIES} memories: ${ms} ms`);
});
