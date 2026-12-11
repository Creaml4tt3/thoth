/**
 * A large Private Space in the real UI (0.17.0 speed work): the first open (indexing every page), a later open, search
 * in the palette, opening a page from the tree, typing in a long page, and a save. Numbers, not a pass/fail gate on
 * shared CI runners: run with SPACE_BENCH=1 (BENCH_PAGES=N, default 10,000; BENCH_HOST=target/release/thoth-host-stdio
 * for a release host); it prints what it measured as `[bench] name value unit`.
 */
import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { startBridge, type Bridge } from "./bridge.ts";
import { buildAll } from "./setup.ts";
import { pickSpace } from "./pick-space.ts";

test.skip(!process.env.SPACE_BENCH, "set SPACE_BENCH=1 to measure a large Private Space");

const PAGES = Number(process.env.BENCH_PAGES ?? 10_000);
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

async function put(root: string, path: string, body: string) {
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
    for (let i = 0; i < PAGES; i++) await put(root, `F${i % 100}/Page ${i}.md`, note(i, 3));
    await put(root, "Long.md", note(-1, 300));

    // 1. The first open: from the click to the tree, and to the index ready (search finds a word in the last page).
    await start();
    await page.goto(bridge!.url);
    let t0 = Date.now();
    await pickSpace(page);
    await expect(page.getByRole("tree", { name: "Pages in this Private Space" })).toBeVisible({ timeout: 600_000 });
    log("first_open_tree", Date.now() - t0);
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
    // The index is ready once a word only the newest pages hold is found.
    t0 = Date.now();
    for (;;) {
      await page.keyboard.press("ControlOrMeta+k");
      const palette = page.getByRole("dialog", { name: "Search" });
      await palette.getByRole("combobox").fill(`Page ${PAGES - 1}`);
      // waitFor, not isVisible: isVisible ignores its timeout and answers before the palette's 80 ms search delay.
      const found = await palette.getByRole("option", { name: new RegExp(`^Page ${PAGES - 1}\\b`) }).first().waitFor({ timeout: 2_000 }).then(() => true, () => false);
      await page.keyboard.press("Escape");
      if (found) break;
      if (Date.now() - t0 > 1_800_000) throw new Error("the index never finished");
    }
    log("first_open_index_ready", Date.now() - t0);

    // 2. Search: five queries, each timed from the input to the first result drawn.
    const searches: number[] = [];
    for (const words of ["harbour7", lastWord, "Section 3", "topic12", "Page 4242"]) searches.push(await search(words));
    log("search_median", median(searches));
    log("search_max", Math.max(...searches));

    // 3. Opening pages from the palette: to the editor showing the page's heading.
    const opens: number[] = [];
    // shortcut: 3+ digit numbers, because "Page 1" ranks below "Page 1xx" today (exact titles are not boosted); use 1 once they are.
    for (const n of [123, PAGES / 2, PAGES - 2]) {
      await page.keyboard.press("ControlOrMeta+k");
      const palette = page.getByRole("dialog", { name: "Search" });
      await palette.getByRole("combobox").fill(`Page ${n}`);
      const option = palette.getByRole("option", { name: new RegExp(`^Page ${n}\\b`) }).first();
      await expect(option).toBeVisible();
      t0 = Date.now();
      await option.click(); // not Enter: the highlighted first row can be another page that mentions the number
      await expect(page.getByRole("textbox", { name: /page content/i })).toContainText(`Line 0 of page ${n}:`);
      opens.push(Date.now() - t0);
    }
    log("open_page_median", median(opens));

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
    await pickSpace(second);
    await expect(second.getByRole("tree", { name: "Pages in this Private Space" })).toBeVisible({ timeout: 600_000 });
    log("later_open", Date.now() - t0);
  } finally {
    await bridge?.close();
    await rm(scratch, { recursive: true, force: true });
  }
});
