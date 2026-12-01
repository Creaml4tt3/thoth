/**
 * Page history and backups on a large Private Space (spec 2026-12-01, "Performance"): the first open's baseline, a
 * later open's sweep, the cost a save pays for history, the store's size, History for a page with 1,000 versions, and
 * a Back up now. Numbers, not a pass/fail gate on shared CI runners: run with HISTORY_BENCH=1 (BENCH_PAGES=50000 for
 * the large run, BENCH_HOST=target/release/thoth-host-stdio for a release host); it prints what it measured.
 */
import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { StdioTransport } from "@thoth/platform/stdio";
import { startBridge, type Bridge } from "./bridge.ts";
import { buildAll } from "./setup.ts";
import { pickSpace } from "./pick-space.ts";

test.skip(!process.env.HISTORY_BENCH, "set HISTORY_BENCH=1 to measure page history and backups");
test.setTimeout(3_600_000);

const PAGES = Number(process.env.BENCH_PAGES ?? 10_000);
const SAVES = Number(process.env.BENCH_SAVES ?? 100);
const VERSIONS = 1000;
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const enc = new TextEncoder();
/** About `kb` KB of Markdown that changes with `n`; each line differs, so it compresses like notes do, not like one line repeated. */
const text = (title: string, kb: number, n = 0) =>
  `# ${title}\n\n${Array.from({ length: Math.ceil((kb * 1024) / 72) }, (_, j) => `Line ${j} (${n}) of ${title}: ${sha(`${title} ${n} ${j}`).slice(0, 32)}.\n`).join("")}`;
const p95 = (ms: number[]) => [...ms].sort((a, b) => a - b)[Math.floor(ms.length * 0.95)]!;
const elapsed = (start: bigint) => Number(process.hrtime.bigint() - start) / 1e6;
const log = (what: string) => console.log(`[bench] ${what}`);

async function put(root: string, path: string, body: string) {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), body);
}

async function until<T>(read: () => Promise<T>, done: (value: T) => boolean, what: string): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = await read();
    if (done(value)) return value;
    if (Date.now() - start > 3_000_000) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** A Space's open handle on `transport` with its watcher on, and a save as the window makes it (staged file, then a renaming swap). */
async function open(transport: StdioTransport, root: string) {
  const { vault } = await transport.call("vault.open", { root });
  // The window starts the watcher once its index is ready; the history's worker (sweep, baseline) starts with it.
  await transport.call("watch.start", { vault });
  let staged = 0;
  const save = async (path: string, body: string, before: string | null, by?: { kind: "you" } | { kind: "import" }): Promise<number> => {
    const from = `.thoth/tmp/bench-${staged++}.tmp`;
    await transport.call("fs.write", { vault, path: from, exclusive: true }, enc.encode(body));
    const start = process.hrtime.bigint();
    await transport.call("fs.rename", { vault, from, to: path, ...(before === null ? { noReplace: true } : { noReplace: false, replaceHash: sha(before) }), ...(by ? { by } : {}) });
    return elapsed(start);
  };
  return { vault, save };
}

/** `SAVES` saves of a 20 KB page; their times. */
async function saves(transport: StdioTransport, root: string, path: string): Promise<number[]> {
  const { save } = await open(transport, root);
  let before: string | null = null;
  const times: number[] = [];
  for (let i = 0; i <= SAVES; i++) {
    const body = text("Saved", 20, i);
    const ms = await save(path, body, before);
    if (i > 0) times.push(ms); // the first one creates the page
    before = body;
  }
  return times;
}

async function sizeOf(dir: string): Promise<number> {
  let total = 0;
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) if (entry.isFile()) total += (await stat(join(entry.parentPath, entry.name))).size;
  return total;
}

test(`history and backups on ${PAGES.toLocaleString()} pages`, async ({ page }) => {
  const built = await buildAll();
  const scratch = await realpath(await mkdtemp(join(tmpdir(), "thoth-e2e-history-bench-")));
  const root = join(scratch, "Big");
  const small = join(scratch, "Small");
  const data = join(scratch, "data");
  const dest = join(scratch, "Backups");
  await mkdir(dest);
  // BENCH_HOST: a release build of thoth-host-stdio (`cargo build --release -p thoth-host --bin thoth-host-stdio`), so
  // the numbers are the app's; the e2e harness is a debug build, several times slower at deflate and SQLite.
  const binary = process.env.BENCH_HOST ?? built.binary;
  const transport = (withData: boolean) => new StdioTransport({ binary, allowRoots: [root, small], ...(withData ? { dataDir: data } : {}), pickSource: dest });
  let bridge: Bridge | undefined;
  try {
    // History opens once the window has written the Space's config (its stable id); write it as the window would.
    for (const [dir, id] of [[root, "bench-big"], [small, "bench-small"]] as const) {
      await put(dir, ".thoth/config.json", JSON.stringify({ configVersion: 1, vaultId: id, createdAt: new Date().toISOString() }));
      await mkdir(join(dir, ".thoth", "tmp"));
    }
    for (let i = 0; i < PAGES; i++) await put(root, `F${i % 100}/Page ${i}.md`, text(`Page ${i}`, 5, i));
    const markdown = await sizeOf(root);
    log(`${PAGES.toLocaleString()} pages, ${(markdown / 1048576).toFixed(1)} MB of Markdown`);

    // The first open: the baseline (a first version of every page) in the background.
    let t = transport(true);
    let start = process.hrtime.bigint();
    let { vault } = await open(t, root);
    log(`vault.open: ${elapsed(start).toFixed(0)} ms`);
    const baseline = await until(() => t.call("history.status", { vault }), (s) => s.baseline === null && s.versions >= PAGES, "the baseline");
    log(`baseline: ${(elapsed(start) / 1000).toFixed(1)} s; store ${(baseline.bytes / 1048576).toFixed(1)} MB (${((baseline.bytes / markdown) * 100).toFixed(0)} % of the Markdown)`);

    const on = await saves(t, root, "Saved.md");
    log(`save of a 20 KB page, history on: p95 ${p95(on).toFixed(2)} ms`);

    // A page with 1,000 versions (writers alternate, so every save is its own version), in a small Space for the window.
    const many = await open(t, small);
    let before: string | null = null;
    // Each version adds a line to the same 50 KB, as edits do (a compare of two unrelated texts is not what History shows).
    const manyBase = text("Many", 50);
    for (let i = 0; i < VERSIONS; i++) {
      const body = `${manyBase}Edit ${i}.\n`;
      await many.save("Many.md", body, before, i % 2 ? { kind: "import" } : { kind: "you" });
      before = body;
    }
    const lists: number[] = [];
    for (let i = 0; i < 5; i++) {
      start = process.hrtime.bigint();
      const list = await t.call("history.list", { vault: many.vault, path: "Many.md" });
      lists.push(elapsed(start));
      expect(list.versions.length).toBeGreaterThanOrEqual(VERSIONS);
    }
    log(`history.list of ${VERSIONS} versions: median ${[...lists].sort((a, b) => a - b)[2]!.toFixed(1)} ms`);
    const atClose = (await t.call("history.status", { vault })).versions;
    await t.close();

    // History in the window: from the clock to the list, and to the first compare.
    bridge = await startBridge({ dist: built.dist, bridgeDir: built.bridgeDir, host: { binary, allowRoots: [small], pickVault: small, dataDir: data } });
    const served = bridge.url;
    await page.context().route((url) => !url.href.startsWith(served), (route) => route.abort());
    await page.addInitScript(bridge.initScript);
    await page.setViewportSize({ width: 1200, height: 800 });
    await page.goto(bridge.url);
    await pickSpace(page);
    await page.getByRole("treeitem", { name: "Many", exact: true }).click({ timeout: 60_000 });
    await expect(page.getByRole("button", { name: "History", exact: true })).toBeVisible();
    // Timed in the page (frames, not Playwright's polling): from the click to the first version listed, and to its compare.
    const shown = await page.evaluate(async () => {
      const start = performance.now();
      const until = (selector: string) =>
        new Promise<number>((resolve) => {
          const look = () => (document.querySelector(selector) ? resolve(performance.now() - start) : requestAnimationFrame(look));
          look();
        });
      document.querySelector<HTMLElement>('button[aria-label="History"]')!.click();
      const listed = await until('[role="dialog"] [role="option"]');
      return { listed, compared: await until('[role="dialog"] [role="region"]') };
    });
    await expect(page.getByRole("dialog", { name: "History of Many" }).getByRole("region", { name: "Changes from this version to the page now" })).toBeVisible();
    log(`History dialog, ${VERSIONS} versions of a 50 KB page: list ${shown.listed.toFixed(0)} ms, first compare ${shown.compared.toFixed(0)} ms`);
    await page.close();
    await bridge.close();
    bridge = undefined;

    // A later open after 10 pages changed while Thoth was closed: the sweep stats every file, reads only those.
    for (let i = 0; i < 10; i++) await put(root, `F${i % 100}/Page ${i}.md`, text(`Page ${i}`, 5, i + 1));
    t = transport(true);
    start = process.hrtime.bigint();
    ({ vault } = await open(t, root));
    await until(() => t.call("history.status", { vault }), (s) => s.versions >= atClose + 10, "the sweep");
    log(`a later open's sweep (${PAGES.toLocaleString()} files, 10 changed): ${elapsed(start).toFixed(0)} ms`);

    // Back up now.
    await t.call("backup.choose", { vault });
    start = process.hrtime.bigint();
    const backup = await t.call("backup.run", { vault, auto: false });
    expect(backup.last?.ok).toBe(true);
    log(`Back up now: ${(elapsed(start) / 1000).toFixed(1)} s, ${backup.lastGood!.files.toLocaleString()} files, ${(backup.lastGood!.bytes / 1048576).toFixed(1)} MB`);

    // The same saves after Delete page history, and with history off (no app data folder).
    await t.call("history.clear", { vault });
    const cleared = await saves(t, root, "Cleared.md");
    log(`save of a 20 KB page, after history.clear: p95 ${p95(cleared).toFixed(2)} ms`);
    await t.close();
    t = transport(false);
    const off = await saves(t, root, "Off.md");
    log(`save of a 20 KB page, history off: p95 ${p95(off).toFixed(2)} ms (on adds ${(p95(on) - p95(off)).toFixed(2)} ms)`);
    await t.close();
  } finally {
    await bridge?.close();
    await rm(scratch, { recursive: true, force: true });
  }
});
