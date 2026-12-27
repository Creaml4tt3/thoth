/**
 * Cross-screen QA for the 0.15.0 redesign (plan Task 25) on the real desktop UI (the real Rust host through the e2e
 * bridge, and the real `thoth-mcp` for the waiting card). One walk through every Level 1 and Level 2 screen, in light,
 * night and Thai: the first-run tour, the frame (sidebar, footer with the Assistant button, tabs), the space switcher,
 * Home, Timeline, ⌘K, the Templates picker, the Assistant's Ask box, History, Deleted pages, the Board, Settings
 * (Appearance, the Private Space, Backups with Stop backing up and Turn back on, Modules, the assistant, Connected
 * apps), Import, the waiting card, the bell and a toast. axe checks each screen; in Thai each screen is also checked for
 * clipped marks, tracking and uppercase (spec 3.8).
 *
 * Then once each: reduced motion, reduced transparency, more contrast and forced colours on the frame, a card, a toast,
 * the Board, Settings and Import; and the widths 1280, 1024, 860, 600, 400 px and 200% zoom on the frame, Settings and
 * the Board.
 *
 * Pictures go to tests/.tmp/qa-0.15/<browser>/ (git-ignored) for the owner's review; SHOTS=<dir> moves them.
 */
import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { en as enDesktop } from "../../apps/desktop/src/strings/en.ts";
import { th as thDesktop } from "../../apps/desktop/src/strings/th.ts";
import { en as enShared } from "../../packages/app-ui/src/strings/en.ts";
import { th as thShared } from "../../packages/app-ui/src/strings/th.ts";
import { McpClient } from "../helpers/mcp-client.ts";
import { REPO, buildMcpServer } from "../ports/harness.ts";
import { startBridge, type Bridge } from "./bridge.ts";
import { connectGo, pickSpace } from "./pick-space.ts";
import { settled } from "./settled.ts";
import { buildAll } from "./setup.ts";
import { welcomeDone } from "./welcome.ts";

const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const VARIANTS = [
  { id: "light", scheme: "light", lang: "en" },
  { id: "dark", scheme: "dark", lang: "en" },
  { id: "th", scheme: "light", lang: "th" },
] as const;
type Variant = (typeof VARIANTS)[number];

let built: { dist: string; bridgeDir: string; binary: string };
let mcp: string;
let scratch: string;
let vault: string;
let data: string;
let bridge: Bridge;
let shots: string;

test.use({ viewport: { width: 1280, height: 800 } });

test.beforeAll(async () => {
  built = await buildAll();
  mcp = await buildMcpServer();
});

test.beforeEach(async ({ context }, info) => {
  shots = join(process.env["SHOTS"] ?? join(REPO, "tests", ".tmp", "qa-0.15"), info.project.name || "chromium");
  await mkdir(shots, { recursive: true });
  // Under /tmp: the connected apps' Unix socket path must stay short (104 bytes on macOS).
  scratch = await realpath(await mkdtemp("/tmp/thoth-e2e-qa-"));
  vault = join(scratch, "Vault");
  data = join(scratch, "data");
  const home = join(scratch, "home"); // the host's home folder: never the real one
  await mkdir(vault);
  await mkdir(home);
  // The folder picker's answer: Settings → Backups chooses it.
  await mkdir(join(scratch, "Backups"));
  bridge = await startBridge({ dist: built.dist, bridgeDir: built.bridgeDir, host: { binary: built.binary, pickVault: vault, pickSource: join(scratch, "Backups"), dataDir: data, env: { HOME: home } } });
  await context.route((url) => !url.href.startsWith(bridge.url) && !url.href.startsWith("blob:") && !url.href.startsWith("data:"), (route) => route.abort());
});

test.afterEach(async ({ page }) => {
  await page.close();
  await bridge.close();
  await rm(scratch, { recursive: true, force: true });
});

const strings = (lang: "en" | "th") => ({ d: lang === "th" ? thDesktop : enDesktop, u: lang === "th" ? thShared : enShared });

async function launch(page: Page, variant: Variant) {
  await page.emulateMedia({ colorScheme: variant.scheme });
  if (variant.lang === "th") await page.addInitScript(() => localStorage.setItem("thoth.desktop.lang", "th"));
  await page.addInitScript(bridge.initScript);
  await page.goto(bridge.url);
}

/** A space with a few pages and no Welcome pages or tour, open on Alpha. */
async function openSpace(page: Page, variant: Variant = VARIANTS[0]) {
  for (const name of ["Alpha", "Beta", "Gamma"]) await writeFile(join(vault, `${name}.md`), `# ${name}\n\nSome text about ${name}.\n`);
  await welcomeDone(vault);
  await launch(page, variant);
  await pickSpace(page);
  await pages(page).first().click();
  await expect(page.locator(".tablist [role=tab][aria-selected=true]")).toBeVisible();
}

/** Every serious or critical axe violation inside `selector`, as "screen: rule: targets". */
async function axe(page: Page, selector: string, screen: string): Promise<string[]> {
  await settled(page);
  const results = await new AxeBuilder({ page }).include(selector).withTags(AXE_TAGS).analyze();
  return results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${screen}: ${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

/**
 * Thai at 13 px (spec 3.8): text with Thai letters is never uppercased or tracked, and its line's box (the font's ascent
 * and descent, where the stacked marks are) is never cut by an element that clips it. Text cut on purpose (an ellipsis,
 * sr-only text, a row scrolled out of view) is not counted.
 */
const thaiProblems = (page: Page, screen: string) =>
  page.evaluate((screen) => {
    const out: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? "";
      if (!/[\u0E00-\u0E7F]/.test(text)) continue;
      const el = node.parentElement!;
      const range = document.createRange();
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      if (box.width === 0 || box.height === 0 || el.closest("[hidden], [inert], .sr-only")) continue;
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none") continue;
      const name = `${screen}: <${el.tagName.toLowerCase()} class="${el.className}"> “${text.trim().slice(0, 24)}”`;
      if (style.textTransform === "uppercase") out.push(`uppercase ${name}`);
      if (style.letterSpacing !== "normal" && parseFloat(style.letterSpacing) !== 0) out.push(`tracking ${style.letterSpacing} ${name}`);
      for (let p: HTMLElement | null = el; p && p !== document.body; p = p.parentElement) {
        const ps = getComputedStyle(p);
        if (ps.overflowX === "visible" && ps.overflowY === "visible") continue;
        const clip = p.getBoundingClientRect();
        if (clip.width <= 2 || clip.height <= 2) break; // sr-only
        const scrollsY = (ps.overflowY === "auto" || ps.overflowY === "scroll") && p.scrollHeight > p.clientHeight;
        // Line by line: a line mostly out of the box is one cut off on purpose (a clamp after its last line).
        for (const line of range.getClientRects()) {
          const shown = Math.min(line.bottom, clip.bottom) - Math.max(line.top, clip.top);
          const cut = line.top < clip.top - 0.5 || line.bottom > clip.bottom + 0.5;
          if (!scrollsY && cut && shown > line.height / 2) {
            out.push(`clipped ${Math.round(line.height)}px line in a ${Math.round(clip.height)}px <${p.tagName.toLowerCase()} class="${p.className}"> ${name}`);
            break;
          }
        }
        break;
      }
    }
    return [...new Set(out)];
  }, screen);

/** The pages in the tree (folders have aria-expanded). Home, Timeline and the Board open in the current tab, so this goes back to a page. */
const pages = (page: Page) => page.locator(".private-tree [role=treeitem]:not([aria-expanded])");
/** The views switch in the sidebar: Home, Timeline, Board. */
const view = (page: Page, i: 0 | 1 | 2) => page.locator(".sidebar .views > button").nth(i);
const settingsTab = (page: Page, id: string) => page.locator(`#${id}-tab`);
const settingsButton = (page: Page, lang: "en" | "th") => page.locator(".side-actions").getByRole("button", { name: strings(lang).d.shell.settings, exact: true });

async function openSettings(page: Page, lang: "en" | "th", section?: string) {
  await settingsButton(page, lang).click();
  await expect(page.locator(".settings-layout")).toBeVisible();
  if (section) {
    await settingsTab(page, section).click();
    await expect(page.locator(`[id="${section}"]`)).toBeVisible();
  }
}

/** Connected apps on for this space, an app connected, and a read waiting on the card. */
async function waitingCard(page: Page, lang: "en" | "th") {
  const { d } = strings(lang);
  await openSettings(page, lang, "set-connected-apps");
  const section = page.getByTestId("connected-apps-settings");
  await section.getByRole("switch", { name: d.connectedApps.enable }).click();
  await section.getByRole("checkbox", { name: /^Vault/ }).click();
  await expect(section.getByRole("checkbox", { name: /^Vault/ })).toBeChecked();
  await expect.poll(async () => (await readdir(join(data, "mcp")).catch((): string[] => [])).includes("thoth.sock")).toBe(true);
  const client = new McpClient(mcp, join(data, "mcp", "thoth.sock"));
  await client.initialize("Claude Desktop");
  const reading = client.request(1, "tools/call", { name: "search", arguments: { query: "text" } });
  // Back on a page: the card waits at the bottom of its panel.
  await page.locator(".tablist [role=tab]").first().click();
  const card = page.getByRole("region", { name: d.waiting.region }).getByRole("group").first();
  await expect(card).toBeVisible({ timeout: 10_000 });
  return { client, reading, card };
}

for (const variant of VARIANTS) {
  test(`the walk through every Level 1 and Level 2 screen, ${variant.id}`, async ({ page }) => {
    test.setTimeout(240_000);
    const { d, u } = strings(variant.lang);
    const problems: string[] = [];
    const shoot = async (screen: string, selector: string) => {
      problems.push(...(await axe(page, selector, screen)));
      if (variant.lang === "th") problems.push(...(await thaiProblems(page, screen)));
      await page.screenshot({ path: join(shots, `${screen}-${variant.id}.png`) });
    };

    // First run: a new Private Space, its Welcome pages and the tour.
    await launch(page, variant);
    await expect(page.getByRole("button", { name: d.onboarding.startNew })).toBeVisible({ timeout: 20_000 });
    await shoot("first-run", ".onboarding");
    await page.getByRole("button", { name: d.onboarding.startNew }).click();
    await expect(page.getByRole("button", { name: d.onboarding.startWriting })).toBeVisible({ timeout: 20_000 });
    await shoot("first-run-ready", ".onboarding");
    await page.getByRole("button", { name: d.onboarding.startWriting }).click();
    await expect(connectGo(page)).toHaveText(d.aiApps.first.notNow, { timeout: 20_000 });
    await shoot("first-run-connect", ".onboarding");
    await connectGo(page).click();
    const tour = page.locator(".tour");
    await expect(tour).toBeVisible({ timeout: 20_000 });
    await shoot("first-run-tour", ".tour");
    await page.keyboard.press("Escape");
    await expect(tour).toHaveCount(0);

    // The frame: the sidebar, its footer with the bell, gear and Assistant, and a few tabs.
    await expect(pages(page).first()).toBeVisible();
    await pages(page).nth(1).click({ modifiers: ["ControlOrMeta"] });
    await page.keyboard.press("ControlOrMeta+t");
    await expect(page.locator(".tablist [role=tab]")).toHaveCount(3);
    await page.locator(".tablist [role=tab]").first().click();
    await page.mouse.move(900, 500);
    await expect(page.locator(".side-actions [data-assistant-button]")).toBeVisible();
    await shoot("frame", ".shell");

    // The space switcher.
    await page.locator(".ws-home").click();
    await expect(page.locator(".space-menu")).toBeVisible();
    await shoot("space-switcher", ".space-menu");
    await page.keyboard.press("Escape");
    await expect(page.locator(".space-menu")).toHaveCount(0);

    // Where to next?: Browse Private Spaces leaves the space; it is listed first and has focus. Then back in.
    await page.locator(".ws-home").click();
    await page.locator(".space-menu").getByRole("menuitem", { name: new RegExp(`^${d.shell.switcher.all}`) }).click();
    await expect(page.getByRole("heading", { level: 1, name: d.onboarding.whereNext.title })).toBeVisible({ timeout: 20_000 });
    const firstRow = page.locator(".next-places [data-row]").first();
    await expect(firstRow).toBeFocused();
    await expect(firstRow).toContainText(d.onboarding.whereNext.justLeft);
    await page.mouse.move(0, 0);
    await shoot("where-next", ".onboarding");
    await firstRow.click();
    await expect(pages(page).first()).toBeVisible({ timeout: 20_000 });

    // Home and Timeline.
    await view(page, 0).click();
    await expect(view(page, 0)).toHaveAttribute("aria-pressed", "true");
    // Home's three parts: the greeting, New page in with its cards, then Recent.
    await expect(page.locator(".tab-panel:not([hidden]) .home-start .home-card").first()).toBeVisible();
    await shoot("home", ".tab-panel:not([hidden])");
    await view(page, 1).click();
    await expect(view(page, 1)).toHaveAttribute("aria-pressed", "true");
    await shoot("timeline", ".tab-panel:not([hidden])");

    // ⌘K, and the Templates picker from it.
    await page.locator(".tablist [role=tab]").first().click();
    await page.keyboard.press("ControlOrMeta+k");
    const palette = page.getByRole("dialog", { name: d.search.title });
    await expect(palette).toBeVisible();
    await shoot("palette", ".modal");
    await page.keyboard.type(`>${u.keyboard.names["page.newFromTemplate"]}`);
    await page.keyboard.press("Enter");
    const picker = page.getByRole("dialog", { name: u.templates.title });
    await expect(picker).toBeVisible();
    // The preview of the highlighted template is drawn before the shot.
    await expect(picker.locator(".template-sheet > *").first()).toBeVisible();
    await shoot("templates", ".modal");
    await page.keyboard.press("Escape");
    await expect(picker).toBeHidden();

    // The Assistant's Ask box.
    await page.locator(".side-actions [data-assistant-button]").click();
    const ask = page.getByRole("dialog", { name: d.mascot.bubble.title });
    await expect(ask).toBeVisible();
    await shoot("assistant-ask", "#mascot-bubble");
    await page.keyboard.press("Escape");
    await expect(ask).toBeHidden();

    // History of the open page, and Deleted pages.
    await pages(page).first().click();
    const history = page.getByRole("button", { name: u.history.button, exact: true });
    await expect(history).toBeVisible();
    await history.click();
    await expect(page.locator(".modal")).toBeVisible();
    await shoot("history", ".modal");
    await page.keyboard.press("Escape");
    await expect(page.locator(".modal")).toHaveCount(0);

    // The Board.
    await view(page, 2).click();
    await expect(page.locator(".board")).toBeVisible();
    await page.mouse.move(900, 500);
    await shoot("board", ".tab-panel:not([hidden])");

    // Settings: several sections, Modules and Backups among them.
    await openSettings(page, variant.lang);
    await shoot("settings-appearance", ".tab-panel:not([hidden])");
    for (const section of ["set-vault", "set-backup", "set-modules", "set-agents", "set-connected-apps"]) {
      await settingsTab(page, section).click();
      await expect(page.locator(`[id="${section}"]`)).toBeVisible();
      await shoot(`settings-${section.slice(4)}`, ".tab-panel:not([hidden])");
      if (section !== "set-backup") continue;
      // Backups on, then Stop backing up and Turn back on (#132): focus moves to the button that took the other's place.
      const panel = page.locator(".tab-panel:not([hidden])");
      await panel.getByRole("button", { name: d.backups.choose }).click();
      await expect(panel.getByTestId("backup-folder")).toContainText("Backups");
      await shoot("settings-backup-on", ".tab-panel:not([hidden])");
      await panel.getByRole("button", { name: d.backups.stop }).click();
      await expect(panel.getByTestId("backup-stopped")).toBeVisible();
      await expect(panel.getByRole("button", { name: d.backups.resume })).toBeFocused();
      await shoot("settings-backup-stopped", ".tab-panel:not([hidden])");
      await page.keyboard.press("Enter");
      await expect(panel.getByRole("button", { name: d.backups.stop })).toBeFocused();
      await expect(panel.getByTestId("backup-folder")).toContainText("Backups");
    }
    await settingsTab(page, "set-vault").click();
    await page.getByRole("button", { name: d.pageHistory.deletedPages }).click();
    await expect(page.getByRole("dialog", { name: d.pageHistory.deleted.title })).toBeVisible();
    await shoot("deleted-pages", ".modal");
    await page.keyboard.press("Escape");
    await expect(page.locator(".modal")).toHaveCount(0);
    await expect(settingsTab(page, "set-import")).toBeVisible();

    // Import.
    await settingsTab(page, "set-import").click();
    await page.getByRole("button", { name: d.settings.importFrom }).click();
    const wizard = page.getByRole("region", { name: d.wizard.region });
    await expect(wizard).toBeVisible();
    await shoot("import", ".tab-panel:not([hidden])");
    await wizard.getByRole("button", { name: d.wizard.close }).click();

    // The waiting card, the bell with it, and the toast that answers it.
    const { client, reading, card } = await waitingCard(page, variant.lang);
    try {
      await page.mouse.move(900, 300);
      await shoot("waiting-card", "[data-panel-stack]");
      await page.locator(".side-actions button").first().click();
      await expect(page.locator(".notif-panel")).toBeVisible();
      await shoot("bell", ".notif-panel");
      await page.keyboard.press("Escape");
      await expect(page.locator(".notif-panel")).toHaveCount(0);
      await card.getByRole("button", { name: d.waiting.allow, exact: true }).click();
      const toast = page.locator(".toast").first();
      await expect(toast).toBeVisible();
      await toast.hover(); // a toast waits while the pointer is on it
      await shoot("toast", ".toast");
      await reading;
    } finally {
      await client.close();
    }

    expect(problems).toEqual([]);
  });
}

test("reduced motion, reduced transparency, more contrast and forced colours: the frame, a card, a toast, the Board, Settings and Import", async ({ page, browserName }) => {
  test.setTimeout(240_000);
  const { d } = strings("en");
  await openSpace(page);
  const problems: string[] = [];
  const modes = ["reduced-motion", "reduced-transparency", "more-contrast", "forced-colors"] as const;
  type Mode = (typeof modes)[number];
  /**
   * Playwright's emulateMedia has no prefers-reduced-transparency; Chromium's DevTools protocol does. Its override lives
   * as long as its session, so the session stays open for the whole test.
   */
  const cdp = browserName === "chromium" ? await page.context().newCDPSession(page) : null;
  const emulate = async (mode: Mode | null) => {
    await cdp?.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: mode === "reduced-transparency" ? "reduce" : "" }] });
    await page.emulateMedia({ reducedMotion: mode === "reduced-motion" ? "reduce" : null, contrast: mode === "more-contrast" ? "more" : null, forcedColors: mode === "forced-colors" ? "active" : null });
  };
  const QUERIES = { "reduced-motion": "(prefers-reduced-motion: reduce)", "reduced-transparency": "(prefers-reduced-transparency: reduce)", "more-contrast": "(prefers-contrast: more)", "forced-colors": "(forced-colors: active)" };
  /** The mode is on, and only it. */
  const supported = async (mode: Mode) => {
    const on = await page.evaluate((queries) => Object.entries(queries).filter(([, q]) => matchMedia(q).matches).map(([m]) => m), QUERIES);
    return on.length === 1 && on[0] === mode;
  };
  /** Grain, glass and glow are off (spec 3.7), and under forced colours the sky line is gone. */
  const plain = (mode: Mode) =>
    page.evaluate((m) => {
      const out: string[] = [];
      for (const s of [".shell", ".sidebar", ".tabstrip", ".main"]) {
        const image = getComputedStyle(document.querySelector(s)!).backgroundImage;
        if (m !== "reduced-motion" && image !== "none") out.push(`${m}: ${s} still has a background image (${image.slice(0, 60)}…)`);
      }
      const sky = document.querySelector(".sky-line");
      if (m === "forced-colors" && sky && getComputedStyle(sky).display !== "none") out.push(`${m}: the sky line still shows`);
      return out;
    }, mode);
  /** Under reduced motion nothing that just appeared is still moving. */
  const still = (mode: Mode, screen: string) =>
    page.evaluate(
      ([m, s]) =>
        m !== "reduced-motion"
          ? []
          : document
              .getAnimations()
              .filter((a) => a.playState === "running" && a.effect?.getComputedTiming().iterations !== Infinity && Number(a.effect?.getComputedTiming().duration) > 1)
              .map((a) => `${m}: ${s}: ${a instanceof CSSAnimation ? a.animationName : a instanceof CSSTransition ? `transition ${a.transitionProperty}` : "animation"} on ${(a.effect as KeyframeEffect).target?.className}`),
      [mode, screen] as const,
    );

  const { client, reading, card } = await waitingCard(page, "en");
  try {
    for (const mode of modes) {
      await emulate(mode);
      if (!(await supported(mode))) {
        problems.push(`${mode}: not emulated in ${browserName}`);
        continue;
      }
      await settled(page); // what moved before the mode was on has ended
      const look = async (screen: string, selector: string) => {
        problems.push(...(await still(mode, screen)));
        problems.push(...(await axe(page, selector, `${mode}: ${screen}`)));
        await page.screenshot({ path: join(shots, `a11y-${mode}-${screen}.png`) });
      };
      // The frame with the card on a page.
      await pages(page).first().click();
      await expect(card).toBeVisible();
      problems.push(...(await plain(mode)));
      // Forced colours drop fills and shadows: the card, its buttons and the current tab keep an edge.
      if (mode === "forced-colors") {
        expect(await page.locator(".wait-card").first().evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
        expect(await card.locator(".btn").first().evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe("solid");
        expect(await page.locator(".tab[data-selected]").first().evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
      }
      await look("frame-card", ".shell");
      await view(page, 2).click();
      await expect(page.locator(".board")).toBeVisible();
      await look("board", ".tab-panel:not([hidden])");
      if (mode === "forced-colors") {
        // The Sky is the default (ADR-0066); a note's edge is on the desk.
        await page.getByRole("group", { name: enShared.board.sky.views }).getByRole("button", { name: enShared.board.sky.notes }).click();
        expect(await page.locator(".board-note").first().evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe("solid");
      }
      await openSettings(page, "en", "set-backup");
      await look("settings", ".tab-panel:not([hidden])");
      await settingsTab(page, "set-import").click();
      await page.getByRole("button", { name: d.settings.importFrom }).click();
      const wizard = page.getByRole("region", { name: d.wizard.region });
      await expect(wizard).toBeVisible();
      await look("import", ".tab-panel:not([hidden])");
      await wizard.getByRole("button", { name: d.wizard.close }).click();
    }

    // A toast, held by the pointer, in each mode.
    await emulate(null);
    await page.locator(".tablist [role=tab]").first().click();
    await card.getByRole("button", { name: d.waiting.allow, exact: true }).click();
    await reading;
    const toast = page.locator(".toast").first();
    await expect(toast).toBeVisible();
    await toast.hover();
    for (const mode of modes) {
      await emulate(mode);
      if (!(await supported(mode))) continue;
      if (mode === "forced-colors") expect(await toast.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
      problems.push(...(await axe(page, ".toast", `${mode}: toast`)));
      await page.screenshot({ path: join(shots, `a11y-${mode}-toast.png`) });
    }
  } finally {
    await client.close();
  }
  // Reduced transparency has no Playwright emulation: only Chromium (through its DevTools protocol) can check it here.
  expect(problems.filter((p) => !(browserName !== "chromium" && p === "reduced-transparency: not emulated in " + browserName))).toEqual([]);
});

test("the first screen and Ready at 1280 to 400 px, with reduced motion and in forced colours: nothing is cut sideways", async ({ page }) => {
  test.setTimeout(120_000);
  const { d } = strings("en");
  const problems: string[] = [];
  // The window may scroll down on a short window (the page is taller), never sideways; every control is in its width.
  const check = (at: string) =>
    page.evaluate((at) => {
      const out: string[] = [];
      if (document.documentElement.scrollWidth > innerWidth) out.push(`${at}: the window scrolls sideways (${document.documentElement.scrollWidth} in ${innerWidth})`);
      for (const el of document.querySelectorAll(".onboarding :is(button, h1, h2, p)")) {
        const r = el.getBoundingClientRect();
        if (r.width === 0) continue;
        if (r.left < -1 || r.right > innerWidth + 1) out.push(`${at}: <${el.tagName.toLowerCase()} class="${(el as HTMLElement).className}"> is cut at ${Math.round(r.left)}..${Math.round(r.right)}`);
      }
      return out;
    }, at);
  await launch(page, VARIANTS[0]);
  const start = page.getByRole("button", { name: d.onboarding.startNew });
  await expect(start).toBeVisible({ timeout: 20_000 });
  for (const width of [1280, 1024, 860, 600, 400]) {
    await page.setViewportSize({ width, height: 800 });
    await settled(page);
    problems.push(...(await check(`first screen at ${width}`)));
    await page.screenshot({ path: join(shots, `width-${width}-first-run.png`) });
  }
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await settled(page);
  // Forced colours drop fills and shadows: the page and the two ways in keep an edge; nothing moves.
  expect(await page.locator(".onboarding-panel").evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe("solid");
  expect(await start.evaluate((el) => getComputedStyle(el.closest(".first-choice")!).borderTopStyle)).toBe("solid");
  expect(await page.locator(".onboarding-panel").evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
  problems.push(...(await axe(page, ".onboarding", "first screen, forced colours")));
  await page.screenshot({ path: join(shots, "a11y-forced-colors-first-run.png") });
  await page.emulateMedia({ forcedColors: null, reducedMotion: null });
  await start.click();
  await expect(page.getByRole("button", { name: d.onboarding.startWriting })).toBeVisible({ timeout: 20_000 });
  for (const width of [1280, 400]) {
    await page.setViewportSize({ width, height: 800 });
    await settled(page);
    problems.push(...(await check(`Ready at ${width}`)));
    await page.screenshot({ path: join(shots, `width-${width}-first-run-ready.png`) });
  }
  await page.getByRole("button", { name: d.onboarding.startWriting }).click();
  await expect(connectGo(page)).toHaveText(d.aiApps.first.notNow, { timeout: 20_000 });
  for (const width of [1280, 860, 600, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await settled(page);
    problems.push(...(await check(`Connect your AI apps at ${width}`)));
    await page.screenshot({ path: join(shots, `width-${width}-first-run-connect.png`), fullPage: true });
  }
  expect(problems).toEqual([]);
});

test("Where to next? at 1280 to 400 px, with reduced motion and in forced colours: nothing is cut sideways", async ({ page }) => {
  test.setTimeout(120_000);
  const { d } = strings("en");
  const problems: string[] = [];
  await openSpace(page);
  await page.locator(".ws-home").click();
  await page.locator(".space-menu").getByRole("menuitem", { name: new RegExp(`^${d.shell.switcher.all}`) }).click();
  await expect(page.getByRole("heading", { level: 1, name: d.onboarding.whereNext.title })).toBeVisible({ timeout: 20_000 });
  for (const width of [1280, 1024, 860, 600, 400]) {
    await page.setViewportSize({ width, height: 800 });
    await settled(page);
    const cut = await page.evaluate((at) => {
      const out: string[] = [];
      if (document.documentElement.scrollWidth > innerWidth) out.push(`${at}: the window scrolls sideways (${document.documentElement.scrollWidth} in ${innerWidth})`);
      for (const el of document.querySelectorAll(".onboarding :is(button, h1, h2, p)")) {
        const r = el.getBoundingClientRect();
        if (r.width === 0) continue;
        if (r.left < -1 || r.right > innerWidth + 1) out.push(`${at}: <${el.tagName.toLowerCase()} class="${(el as HTMLElement).className}"> is cut at ${Math.round(r.left)}..${Math.round(r.right)}`);
      }
      return out;
    }, `Where to next? at ${width}`);
    problems.push(...cut);
    await page.screenshot({ path: join(shots, `width-${width}-where-next.png`) });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await settled(page);
  expect(await page.locator(".onboarding-panel").evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe("solid");
  expect(await page.locator(".onboarding-panel").evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
  expect(await page.locator(".next-badge").evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe("solid");
  problems.push(...(await axe(page, ".onboarding", "Where to next?, forced colours")));
  await page.screenshot({ path: join(shots, "a11y-forced-colors-where-next.png") });
  expect(problems).toEqual([]);
});

test("widths 1280, 1024, 860, 600 and 400 px and 200% zoom: the frame, Settings and the Board never scroll the window and cut nothing", async ({ page }) => {
  test.setTimeout(240_000);
  await openSpace(page);
  await pages(page).nth(1).click({ modifiers: ["ControlOrMeta"] });
  await pages(page).nth(2).click({ modifiers: ["ControlOrMeta"] });
  const problems: string[] = [];
  /**
   * The window never scrolls; the tab bar is in view; every control outside a scrolling row is wholly inside the window
   * (a scrolling row, such as the tab list or the Settings sections when narrow, may hide some on purpose).
   */
  const check = (at: string) =>
    page.evaluate((at) => {
      const out: string[] = [];
      const root = document.documentElement;
      if (root.scrollWidth > innerWidth || root.scrollHeight > innerHeight) out.push(`${at}: the window scrolls (${root.scrollWidth}×${root.scrollHeight} in ${innerWidth}×${innerHeight})`);
      const scrolls = (el: Element) => {
        for (let p = el.parentElement; p; p = p.parentElement) {
          const s = getComputedStyle(p);
          if ((/(auto|scroll)/.test(s.overflowX) && p.scrollWidth > p.clientWidth) || (/(auto|scroll)/.test(s.overflowY) && p.scrollHeight > p.clientHeight)) return true;
        }
        return false;
      };
      for (const el of document.querySelectorAll(".shell :is(button, [role=tab], a[href], input, select, h1, h2)")) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0 || getComputedStyle(el).visibility === "hidden" || el.closest("[hidden], .sr-only")) continue;
        // Board notes sit on a canvas that pans and zooms: off the canvas is not cut.
        if (scrolls(el) || el.closest(".board-plane")) continue;
        if (r.left < -1 || r.right > innerWidth + 1 || r.top < -1 || r.bottom > innerHeight + 1) out.push(`${at}: cut by the window: <${el.tagName.toLowerCase()} class="${(el as HTMLElement).className}"> “${(el.textContent ?? el.getAttribute("aria-label") ?? "").trim().slice(0, 30)}” at ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}×${Math.round(r.height)}`);
      }
      const bar = document.querySelector(".tabstrip")?.getBoundingClientRect();
      if (!bar || bar.top < 0 || bar.bottom > innerHeight) out.push(`${at}: the tab bar is not in view`);
      const side = document.querySelector(".sidebar")?.getBoundingClientRect();
      if (!side || side.width === 0) out.push(`${at}: the sidebar is gone`);
      return out;
    }, at);
  const sizes = [[1280, 800, "1280"], [1024, 800, "1024"], [860, 800, "860"], [600, 800, "600"], [400, 800, "400"], [640, 400, "1280-at-200pct"]] as const;
  const screens = [
    { id: "frame", go: () => pages(page).first().click() },
    { id: "settings", go: () => openSettings(page, "en", "set-backup") },
    { id: "board", go: async () => { await view(page, 2).click(); await expect(page.locator(".board")).toBeVisible(); } },
  ];
  for (const screen of screens) {
    await page.setViewportSize({ width: 1280, height: 800 });
    await screen.go();
    for (const [width, height, label] of sizes) {
      await page.setViewportSize({ width, height });
      await settled(page);
      problems.push(...(await check(`${screen.id} at ${label}`)));
      // Where the Settings sections are a scrolling row, the chosen one is in it.
      if (screen.id === "settings") await expect(page.locator('.settings-tab[aria-selected="true"]'), `the chosen section at ${label}`).toBeInViewport({ ratio: 0.99 });
      // The sidebar beside the page down to 601 px, above it at 600 px and less (spec part 2, row 7).
      const side = await page.locator(".sidebar").boundingBox();
      const main = await page.locator(".main").boundingBox();
      if (side && main && (width <= 600 ? side.y + side.height > main.y + 1 : side.x + side.width > main.x + 1)) problems.push(`${screen.id} at ${label}: the sidebar overlaps the page`);
      await page.screenshot({ path: join(shots, `width-${label}-${screen.id}.png`) });
    }
  }
  expect(problems).toEqual([]);
});
