/**
 * A large Private Space in the real UI (0.17.0 speed work): the first open (indexing every page), a later open, search
 * in the palette, opening a page from the tree, typing in a long page, and a save. Numbers, not a pass/fail gate on
 * shared CI runners: run with SPACE_BENCH=1 (BENCH_PAGES=N, default 10,000; BENCH_HOST=target/release/thoth-host-stdio
 * for a release host); it prints what it measured as `[bench] name value unit`. BENCH_TASKS=1 (0.18.0) gives every fifth
 * page 1 to 10 tasks, a third of them dated around today, and times the Tasks view: opening it, and a tick.
 */
import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { appendFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { startBridge, type Bridge } from "./bridge.ts";
import { buildAll } from "./setup.ts";
import { pickSpace, START } from "./pick-space.ts";
import { newStableId } from "../../packages/domain/src/ids.ts";

test.skip(!process.env.SPACE_BENCH, "set SPACE_BENCH=1 to measure a large Private Space");

const PAGES = Number(process.env.BENCH_PAGES ?? 10_000);
const TASKS = Boolean(process.env.BENCH_TASKS);
const pad = (n: number) => String(n).padStart(2, "0");
/** The local day `offset` days from today, YYYY-MM-DD. */
const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
/** BENCH_TASKS: page `i` ends with `1 + (i % 10)` tasks when `i % 5 === 0`, every third dated within 3 days of today. */
const tasks = (i: number) =>
  !TASKS || i % 5 !== 0 ? "" : Array.from({ length: 1 + (i % 10) }, (_, k) => `- [ ] Task ${i}.${k}${k % 3 === 0 ? ` 📅 ${day(((i + k) % 7) - 3)}` : ""}\n`).join("");
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const median = (ms: number[]) => [...ms].sort((a, b) => a - b)[Math.floor(ms.length / 2)]!;
const log = (name: string, value: number, unit = "ms") => console.log(`[bench] ${name} ${value.toFixed(unit === "ms" ? 0 : 1)} ${unit}`);
/** About `kb` KB of notes: headings, a link to another page, a tag, lines that differ (so search has real words). */
const note = (i: number, kb: number) => {
  const lines = [`# Page ${i}`, "", `Tags: #topic${i % 50}`, "", `See [[Page ${(i * 7) % PAGES}]] and [[Page ${(i * 13) % PAGES}]].`, ""];
  for (let j = 0; lines.join("\n").length < kb * 1024; j++) {
    if (j % 20 === 0) lines.push("", `## Section ${j / 20}`, "");
    lines.push(`Line ${j} of page ${i}: ${sha(`${i} ${j}`).slice(0, 24)} river${i % 97} harbour${j % 31}.`);
  }
  return lines.join("\n") + "\n";
};

async function put(root: string, path: string, body: string | Buffer) {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), body);
}

test(`a Private Space of ${PAGES.toLocaleString()} pages`, async ({ page }) => {
  test.setTimeout(3_600_000); // inside the test: at the top of the file it does not apply
  const built = await buildAll();
  const binary = process.env.BENCH_HOST ?? built.binary;
  const scratch = await realpath(await mkdtemp(join(tmpdir(), "thoth-e2e-space-bench-")));
  const root = join(scratch, "Big");
  const data = join(scratch, "data");
  let bridge: Bridge | undefined;
  const start = async () => {
    bridge = await startBridge({ dist: built.dist, bridgeDir: built.bridgeDir, host: { binary, allowRoots: [root], pickVault: root, dataDir: data } });
    const served = bridge.url;
    await page.context().route((url) => !url.href.startsWith(served), (route) => route.abort());
    await page.addInitScript(bridge.initScript);
    await page.setViewportSize({ width: 1200, height: 800 });
  };
  try {
    // Realistic pages: 90% carry a thoth_id in frontmatter, every 20th shows a 2 KB image. Written 500 at a time.
    const png = Buffer.concat([Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"), Buffer.alloc(2048 - 70)]);
    const write = async (i: number) => {
      const image = i % 20 === 0;
      const id = i % 10 === 9 ? "" : `---\nthoth_id: ${newStableId()}\n---\n`;
      await put(root, `F${i % 100}/Page ${i}.md`, id + note(i, 3) + (image ? `\n![](img-${i}.png)\n` : "") + tasks(i));
      if (image) await put(root, `F${i % 100}/img-${i}.png`, png);
    };
    for (let i = 0; i < PAGES; i += 500) await Promise.all(Array.from({ length: Math.min(500, PAGES - i) }, (_, k) => write(i + k)));
    await put(root, "Long.md", note(-1, 300));

    // 1. The first open: from the click to the tree, and to the index ready (search finds a word in the last page).
    await start();
    await page.goto(bridge!.url);
    let t0 = Date.now();
    await pickSpace(page);
    // The first real row (the getting-ready view's rows use the same role), not just the empty tree.
    const tree = page.getByRole("tree", { name: "Pages in this Private Space" });
    await expect(tree.getByRole("treeitem").first()).toBeVisible({ timeout: 1_800_000 });
    const visible = Date.now() - t0;
    log("first_open_visible", visible);
    log("first_open_tree", visible);
    // The index is ready once a word only the newest pages hold is found (one probe: the palette, up to 400 ms).
    const probe = async () => {
      await page.keyboard.press("ControlOrMeta+k");
      const palette = page.getByRole("dialog", { name: "Search" });
      // While the Getting ready view shows, the palette does not open (it says why instead): not ready yet. Escape all
      // the same, so a palette that opened late is not closed by the next probe's Cmd+K.
      if (!(await palette.getByRole("combobox").fill(`Page ${PAGES - 1}`, { timeout: 1_000 }).then(() => true, () => false))) {
        await page.keyboard.press("Escape");
        return false;
      }
      // waitFor, not isVisible: isVisible ignores its timeout and answers before the palette's 80 ms search delay.
      const found = await palette.getByRole("option", { name: new RegExp(`^Page ${PAGES - 1}\\b`) }).first().waitFor({ timeout: 400 }).then(() => true, () => false);
      await page.keyboard.press("Escape");
      return found;
    };
    // Smoothness while indexing: up to five 1 s slices of mouse-wheel scrolling over the tree, a probe after each, so the
    // ready clock has about 1 s resolution and stops the scroll once the index is done. The longest frame (rAF delta,
    // in the slices only) is what a user feels. A slice counts only when the Getting ready view (its progress bar) shows
    // at both its ends: a probe can miss after the Shell is up, and that is not indexing. scroll_during_indexing: false
    // when no slice counted (nothing was measured while indexing).
    const box = (await tree.boundingBox())!;
    const gettingReady = page.getByRole("progressbar");
    let scrollMax = 0;
    let building = !(await probe());
    let scrollDuringIndexing = false;
    let ready = building ? 0 : Date.now() - t0;
    for (let slice = 0; building && slice < 5 && (await gettingReady.isVisible()); slice++) {
      const frames = page.evaluate(
        () =>
          new Promise<number>((resolve) => {
            const begin = performance.now();
            let last = begin;
            let max = 0;
            const tick = (now: number) => {
              max = Math.max(max, now - last);
              last = now;
              if (now - begin < 1_000) requestAnimationFrame(tick);
              else resolve(max);
            };
            requestAnimationFrame(tick);
          }),
      );
      await page.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height, 400) / 2);
      for (const end = Date.now() + 1_000; Date.now() < end; ) {
        await page.mouse.wheel(0, 300);
        await new Promise((r) => setTimeout(r, 50));
      }
      const frame = await frames;
      if (await gettingReady.isVisible()) {
        scrollMax = Math.max(scrollMax, frame);
        scrollDuringIndexing = true;
      }
      building = !(await probe());
      if (!building) ready = Date.now() - t0;
    }
    log("scroll_max_frame", scrollMax);
    console.log(`[bench] scroll_during_indexing ${scrollDuringIndexing}`);
    const lastWord = `river${(PAGES - 1) % 97}`;
    const search = async (words: string, expectOption = true) => {
      await page.keyboard.press("ControlOrMeta+k");
      const palette = page.getByRole("dialog", { name: "Search" });
      const field = palette.getByRole("combobox");
      await expect(field).toBeFocused();
      const ms = await page.evaluate(
        (words) =>
          new Promise<number>((resolve) => {
            const field = document.querySelector<HTMLInputElement>('[role="dialog"] [role="combobox"]')!;
            const start = performance.now();
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
            setter.call(field, words);
            field.dispatchEvent(new Event("input", { bubbles: true }));
            const look = () => {
              const first = document.querySelector('[role="dialog"] [role="option"]');
              if (first && first.textContent && !first.textContent.includes("Loading")) resolve(performance.now() - start);
              else requestAnimationFrame(look);
            };
            look();
          }),
        words,
      );
      if (expectOption) await expect(palette.getByRole("option").first()).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(palette).toBeHidden();
      return ms;
    };
    while (building) {
      if (Date.now() - t0 > 1_800_000) throw new Error("the index never finished");
      if (await probe()) {
        ready = Date.now() - t0; // the same t0 as first_open_visible
        building = false;
      }
    }
    log("first_open_ready", ready);
    log("first_open_index_ready", ready);
    // Compared with first_open_ready of a run without BENCH_TASKS (budget: at most 10 % more).
    if (TASKS) log("rebuild-with-tasks", ready);

    if (TASKS) {
      // The Tasks view: from the click on the sidebar's switch to its first row (budget: under 150 ms).
      const views = page.getByRole("group", { name: "Views" });
      const firstRow = page.getByTestId("tasks").getByRole("listitem").first();
      // Timed in the page, to the frame the first row is drawn in (expect's polling would round it up to 100 ms steps).
      const openTasks = async () => {
        const ms = await page.evaluate(
          () =>
            new Promise<number>((resolve) => {
              const button = [...document.querySelectorAll<HTMLElement>('[role="group"][aria-label="Views"] button')].find((b) => b.textContent === "Tasks")!;
              const start = performance.now();
              button.click();
              const look = () => (document.querySelector('[data-testid="tasks"] .tasks-row') ? resolve(performance.now() - start) : requestAnimationFrame(look));
              look();
            }),
        );
        await expect(firstRow).toBeVisible();
        return ms;
      };
      log("tasks-open-cold", await openTasks());
      await views.getByRole("button", { name: "Timeline" }).click();
      await expect(page.getByTestId("tasks")).toBeHidden();
      log("tasks-open-warm", await openTasks());
      // A tick: from Space to the file holding [x] (polled every 5 ms; budget: under 100 ms), and to the row gone.
      const text = (await firstRow.locator(".tasks-text").textContent())!;
      const where = (await firstRow.locator(".tasks-page").textContent())!.split(" › ")[0]!;
      const file = join(root, `${where.split(" / ").join("/")}.md`);
      await firstRow.focus();
      const start = Date.now();
      await page.keyboard.press("Space");
      while (!(await readFile(file, "utf8")).includes(`- [x] ${text}`)) {
        if (Date.now() - start > 30_000) throw new Error(`the tick never reached ${file}`);
        await new Promise((r) => setTimeout(r, 5));
      }
      log("tick-to-file", Date.now() - start);
      await expect(page.getByTestId("tasks").locator(".tasks-text", { hasText: new RegExp(`^${text.replace(/\./g, "\\.")}$`) })).toHaveCount(0, { timeout: 30_000 }); // no budget: a number, not a gate
      log("tick-to-list", Date.now() - start);
    }

    // 2. Search: five queries, each timed from the input to the first result drawn.
    const searches: number[] = [];
    for (const words of ["harbour7", lastWord, "Section 3", "topic12", "Page 4242"]) searches.push(await search(words));
    const searchMedian = median(searches);
    log("search_median", searchMedian);
    log("search_max", Math.max(...searches));

    // 3. Opening pages from the palette: to the editor showing the page's heading.
    const opens: number[] = [];
    // shortcut: 3+ digit numbers, because "Page 1" ranks below "Page 1xx" today (exact titles are not boosted); use 1 once they are.
    for (const n of [123, PAGES / 2, PAGES - 2]) {
      await page.keyboard.press("ControlOrMeta+k");
      const palette = page.getByRole("dialog", { name: "Search" });
      await palette.getByRole("combobox").fill(`Page ${n}`);
      const option = palette.getByRole("option", { name: new RegExp(`^Page ${n}\\b`) }).first();
      // shortcut: at 50,000 pages "Page 25000" is not among the palette's results (found in the 0.19.0 run); logged, not a failure, until exact titles rank first.
      if (!(await option.waitFor({ timeout: 5_000 }).then(() => true, () => false))) {
        log("open_page_not_found", n, "page");
        await page.keyboard.press("Escape");
        continue;
      }
      t0 = Date.now();
      await option.click(); // not Enter: the highlighted first row can be another page that mentions the number
      await expect(page.getByRole("textbox", { name: /page content/i })).toContainText(`Line 0 of page ${n}:`);
      opens.push(Date.now() - t0);
    }
    if (opens.length) log("open_page_median", median(opens));

    // 4. A 300 KB page: open it, then type 40 characters at its end; each keystroke timed to the next frame.
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("dialog", { name: "Search" }).getByRole("combobox").fill("Long");
    const long = page.getByRole("dialog", { name: "Search" }).getByRole("option", { name: /^Long\b/ }).first();
    await expect(long).toBeVisible();
    t0 = Date.now();
    await long.click();
    const editor = page.getByRole("textbox", { name: /page content/i });
    await expect(editor).toContainText("Line 0 of page -1:");
    log("open_long_page", Date.now() - t0);
    await editor.click();
    await page.keyboard.press("ControlOrMeta+End");
    const keys = await page.evaluate(
      () =>
        new Promise<number[]>((resolve) => {
          const box = document.querySelector<HTMLElement>('[role="textbox"][contenteditable="true"]')!;
          const times: number[] = [];
          let n = 0;
          const one = () => {
            const start = performance.now();
            box.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data: "x", bubbles: true, cancelable: true }));
            requestAnimationFrame(() => {
              times.push(performance.now() - start);
              if (++n < 40) setTimeout(one, 30);
              else resolve(times);
            });
          };
          one();
        }),
    );
    log("type_long_page_median", median(keys), "ms");
    log("type_long_page_max", Math.max(...keys), "ms");

    // 5. A later open: close the bridge and come back; the same data folder, so the index is reused.
    await page.close();
    await bridge!.close();
    bridge = undefined;
    await page.context().unrouteAll(); // the first bridge's rule would block the new port
    const second = await page.context().newPage();
    bridge = await startBridge({ dist: built.dist, bridgeDir: built.bridgeDir, host: { binary, allowRoots: [root], pickVault: root, dataDir: data } });
    const served = bridge.url;
    await second.context().route((url) => !url.href.startsWith(served), (route) => route.abort());
    await second.addInitScript(bridge.initScript);
    await second.setViewportSize({ width: 1200, height: 800 });
    t0 = Date.now();
    await second.goto(bridge.url);
    // Not pickSpace: its 20 s wait for the first screen is too short once 50,000 pages are scanned. A host that lists recent spaces shows "Where to next?".
    const again = second.getByRole("button", { name: START });
    const rows = second.getByRole("tree", { name: "Pages in this Private Space" }).getByRole("treeitem").first();
    await expect(again.or(rows)).toBeVisible({ timeout: 1_800_000 });
    if (await again.isVisible()) await again.click();
    await expect(second.getByRole("tree", { name: "Pages in this Private Space" }).getByRole("treeitem").first()).toBeVisible({ timeout: 1_800_000 });
    const laterOpen = Date.now() - t0;
    log("later_open", laterOpen);
    if (process.env.BENCH_OUT)
      await appendFile(
        process.env.BENCH_OUT,
        JSON.stringify({ pages: PAGES, date: new Date().toISOString(), host: basename(binary), first_open_visible: visible, first_open_ready: ready, search_median: searchMedian, scroll_max_frame: scrollMax, scroll_during_indexing: scrollDuringIndexing, later_open: laterOpen }) + "\n",
      );
  } finally {
    await bridge?.close();
    await rm(scratch, { recursive: true, force: true });
  }
});
