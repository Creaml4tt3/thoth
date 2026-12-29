/**
 * Approvals on the waiting card (spec 5.8) in the real desktop UI: Chromium, the real Rust host through the dev bridge,
 * and the real `thoth-mcp` started as an MCP client starts it. An app asks to read (Allow), asks to propose (Allow),
 * proposes a change (Apply all writes it) and another (Decline writes nothing). Each answer is given on the card at the
 * bottom of the page, says so on a toast, and the bell's count goes down. The card never takes focus, ⌘↩ on it never
 * allows, it goes full width under 860 px, the page keeps room for it, and reduced motion leaves it still. axe checks
 * it. Each toast's Undo takes the answer back (plan Task 11): Allow is revoked, the applied lines go, a declined card
 * comes back, and the decline is sent only once the toast goes.
 *
 * It saves pictures of the cards, light and dark, under tests/.tmp/approvals/ (git-ignored).
 */
import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { REPO, buildMcpServer } from "../ports/harness.ts";
import { McpClient } from "../helpers/mcp-client.ts";
import { startBridge, type Bridge } from "./bridge.ts";
import { settled } from "./settled.ts";
import { buildAll } from "./setup.ts";
import { pickSpace } from "./pick-space.ts";

const SHOTS = join(REPO, "tests", ".tmp", "approvals");
const PLAN = "# Plan for 2027\n\nA garden, and a quieter inbox.\n";

let built: { dist: string; bridgeDir: string; binary: string };
let mcp: string;
let scratch: string;
let vault: string;
let data: string;
let bridge: Bridge;

test.use({ viewport: { width: 1200, height: 900 } });

test.beforeAll(async () => {
  built = await buildAll();
  mcp = await buildMcpServer();
  await mkdir(SHOTS, { recursive: true });
});

test.beforeEach(async ({ page, context }) => {
  // Under /tmp: a Unix socket's path must stay short (104 bytes on macOS).
  scratch = await realpath(await mkdtemp("/tmp/thoth-e2e-ok-"));
  vault = join(scratch, "Notes");
  data = join(scratch, "data");
  await mkdir(vault);
  await writeFile(join(vault, "Plan.md"), PLAN);
  // The host's home folder: never the real one.
  const home = join(scratch, "home");
  await mkdir(home);
  bridge = await startBridge({ dist: built.dist, bridgeDir: built.bridgeDir, host: { binary: built.binary, pickVault: vault, dataDir: data, env: { HOME: home } } });
  await context.route((url) => !url.href.startsWith(bridge.url), (route) => route.abort());
  await page.addInitScript(bridge.initScript);
  await page.goto(bridge.url);
  await pickSpace(page);
  await expect(page.getByRole("tree", { name: "Pages in this Private Space" })).toBeVisible();
});

test.afterEach(async ({ page }) => {
  await page.close();
  await bridge.close();
  await rm(scratch, { recursive: true, force: true });
});

async function expectAccessible(page: Page, selector: string) {
  // After the card's arrival: axe reads colours mid-fade as too faint.
  await page.waitForFunction((sel) => [...document.querySelectorAll(sel)].every((el) => el.getAnimations({ subtree: true }).every((a) => a.playState !== "running")), selector);
  const results = await new AxeBuilder({ page }).include(selector).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
  const bad = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

async function shoot(page: Page, target: Locator, name: string) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const dark of [false, true]) {
    await page.evaluate((night) => document.documentElement.setAttribute("data-theme", night ? "night" : "light"), dark);
    const box = (await target.boundingBox())!;
    await page.screenshot({ path: join(SHOTS, `${name}-${dark ? "dark" : "light"}.png`), clip: { x: box.x - 16, y: box.y - 16, width: box.width + 32, height: box.height + 32 } });
  }
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
  await page.emulateMedia({ reducedMotion: null });
}

type ToolResult = { content: { type: string; text: string }[]; isError?: boolean };
const result = (message: Record<string, unknown>) => message.result as ToolResult;

test("an app asks, proposes, and each answer is given on the card at the bottom of the page", async ({ page }) => {
  // Connected apps on, and this Private Space shared.
  await page.getByRole("button", { name: "Settings" }).first().click();
  await page.getByRole("tablist", { name: "Settings sections" }).getByRole("tab", { name: "Connected apps" }).click();
  const section = page.getByTestId("connected-apps-settings");
  await section.getByRole("switch", { name: "Let other apps read my notes" }).click();
  await section.getByRole("checkbox", { name: /^Notes/ }).click();
  await expect(section.getByRole("checkbox", { name: /^Notes/ })).toBeChecked();
  const socket = join(data, "mcp", "thoth.sock");
  await expect.poll(async () => (await readdir(join(data, "mcp"))).includes("thoth.sock")).toBe(true);

  const region = page.getByRole("region", { name: "Waiting for you" });
  const bellBadge = page.getByTestId("notification-badge");
  const client = new McpClient(mcp, socket);
  try {
    await client.initialize("Claude Desktop");
    await page.getByRole("button", { name: "Settings" }).first().focus();
    const searching = client.request(1, "tools/call", { name: "search", arguments: { query: "garden" } });

    // Allow: the app's request waits at the host until the card is answered.
    const asked = region.getByRole("group", { name: "Let “Claude Desktop” read your notes?" });
    await expect(asked).toBeVisible({ timeout: 10_000 });
    await expect(asked).toContainText("Apps name themselves");
    await expect(page.getByRole("button", { name: "Settings" }).first()).toBeFocused();
    await expectAccessible(page, "[data-panel-stack]");
    await shoot(page, asked, "permission");
    // ⌘↩ on the card is the main button, which a permission card does not have: it never allows.
    await asked.getByRole("button", { name: "Don’t allow" }).focus();
    await page.keyboard.press("Meta+Enter");
    await page.keyboard.press("Control+Enter");
    await expect(asked).toBeVisible();
    await asked.getByRole("button", { name: "Allow", exact: true }).click();
    const allowed = page.locator(".toast", { hasText: "Claude Desktop may read your notes. Change this in Settings › Connected apps." });
    await expect(allowed).toBeVisible();
    await expect(asked).toBeHidden();
    expect(result(await searching).isError).toBeFalsy();

    // Undo after Allow: the app is no longer allowed (Settings offers Allow again), and its next read is refused.
    await allowed.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByText("Claude Desktop may not read your notes. Change this in Settings › Connected apps.")).toBeVisible();
    const row = section.getByRole("listitem", { name: "Claude Desktop" });
    await expect(row.getByRole("button", { name: "Allow", exact: true })).toBeVisible();
    expect(result(await client.request(5, "tools/call", { name: "search", arguments: { query: "garden" } })).isError).toBe(true);
    await row.getByRole("button", { name: "Allow", exact: true }).click();
    await expect(row.getByRole("button", { name: "Revoke" })).toBeVisible();

    // The first proposal asks whether the app may propose at all.
    const proposing = client.request(2, "tools/call", { name: "propose_edit_page", arguments: { path: "Plan.md", replacements: [{ find: "a quieter inbox", replace: "a quieter inbox and a dog" }] } });
    const may = region.getByRole("group", { name: "Let “Claude Desktop” propose changes?" });
    await expect(may).toBeVisible({ timeout: 10_000 });
    await may.getByRole("button", { name: "Allow", exact: true }).click();
    await expect(page.getByText("Claude Desktop may propose changes. Change this in Settings › Connected apps.")).toBeVisible();
    expect(result(await proposing).isError).toBeFalsy();

    // Apply all: the page is written, the toast says so, the bell's count goes down.
    const proposed = region.getByRole("group", { name: "Claude Desktop proposes changes" });
    await expect(proposed).toBeVisible({ timeout: 10_000 });
    await expect(proposed).toContainText("Plan.md");
    await expect(proposed).toContainText("In Notes");
    await expect(bellBadge).toHaveText("1");
    await expectAccessible(page, "[data-panel-stack]");
    await shoot(page, proposed, "changes");

    // Room under the writing: the page's scroll area ends where the card starts.
    await settled(page); // the arrival scales the card, so its box is smaller until it ends
    const room = await page.evaluate(() => {
      const card = document.querySelector(".wait")!.getBoundingClientRect().height;
      const pad = Number.parseFloat(getComputedStyle(document.querySelector(".main .page-scroll")!).paddingBottom);
      return { card, pad };
    });
    expect(room.pad).toBeCloseTo(room.card + 16, 0);
    // Reduced motion: no arrival animation.
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await proposed.evaluate((el) => getComputedStyle(el.closest(".wait")!).animationName)).toBe("none");
    await page.emulateMedia({ reducedMotion: null });
    // Under 860 px the card takes the panel's width, less 12 px a side.
    await page.setViewportSize({ width: 800, height: 900 });
    // Polled: the layout settles over a frame or two after the resize.
    await expect.poll(() => page.evaluate(() => Math.round(document.querySelector(".main")!.getBoundingClientRect().width - document.querySelector(".wait")!.getBoundingClientRect().width))).toBe(24);
    await page.setViewportSize({ width: 1200, height: 900 });

    await proposed.getByRole("button", { name: "Apply all" }).click();
    const applied = page.locator(".toast", { hasText: "Applied 1 change." });
    await expect(applied).toBeVisible();
    await expect.poll(() => readFile(join(vault, "Plan.md"), "utf8")).toContain("a quieter inbox and a dog");
    await expect(proposed).toBeHidden();
    await expect(bellBadge).toHaveCount(0);

    // Undo after Apply: the app's line goes and the page is as it was.
    await applied.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByText("Took the changes back.")).toBeVisible();
    await expect.poll(() => readFile(join(vault, "Plan.md"), "utf8")).toBe(PLAN);

    // Decline: nothing is written, the toast says so, the bell's count goes down.
    expect(result(await client.request(3, "tools/call", { name: "propose_edit_page", arguments: { path: "Plan.md", replacements: [{ find: "A garden", replace: "A big garden" }] } })).isError).toBeFalsy();
    await expect(proposed).toBeVisible({ timeout: 10_000 });
    await expect(bellBadge).toHaveText("1");
    await proposed.getByRole("button", { name: "Decline" }).click();
    const declined = page.locator(".toast", { hasText: "Declined Claude Desktop’s changes. Nothing was written." });
    await expect(declined).toBeVisible();
    await expect(proposed).toBeHidden();
    await expect(bellBadge).toHaveCount(0);
    // Undo after Decline: the card comes back, still waiting.
    await declined.getByRole("button", { name: "Undo" }).click();
    await expect(proposed).toBeVisible();
    await expect(bellBadge).toHaveText("1");
    // Declined again; closing the toast sends it, and the host's count goes down.
    await proposed.getByRole("button", { name: "Decline" }).click();
    await declined.getByRole("button", { name: "Close" }).click();
    await expect(proposed).toBeHidden();
    await expect(bellBadge).toHaveCount(0);
    let ask = 100;
    await expect.poll(async () => result(await client.request(ask++, "tools/call", { name: "list_proposals", arguments: { status: "declined" } })).content[0]!.text).toContain("Plan.md");
    expect(await readFile(join(vault, "Plan.md"), "utf8")).not.toContain("A big garden");

    // In Thai (spec 3.8: the card's marks are not clipped): the reload reopens this Private Space.
    await page.evaluate(() => localStorage.setItem("thoth.desktop.lang", "th"));
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("lang", "th");
    // The window answers the app's read of the page once its Private Space is open again.
    await expect(page.locator(".sidebar [role=tree]")).toBeVisible({ timeout: 20_000 });
    expect(result(await client.request(4, "tools/call", { name: "propose_edit_page", arguments: { path: "Plan.md", replacements: [{ find: "A garden", replace: "สวนผัก" }] } })).isError).toBeFalsy();
    const thai = page.getByRole("region", { name: "รอคุณอยู่" }).getByRole("group");
    await expect(thai).toBeVisible({ timeout: 20_000 });
    await expect(thai).toContainText("ตรวจดูการแก้ไข");
    await shoot(page, thai, "changes-th");
  } finally {
    await client.close();
  }
});

test("while the user is in the agent's app, a system notification tells of each question and change; Approve all changes then writes them at once", async ({ page }) => {
  // The notification plugin, stood in for by a spy (see notifications.e2e.ts); installed before the app starts.
  await page.addInitScript(`
    window.__notified = [];
    window.__THOTH_NOTIFICATION_PLUGIN__ = { isPermissionGranted: async () => true, requestPermission: async () => "granted", sendNotification: (o) => { window.__notified.push(o.title + " | " + o.body); } };
  `);
  await page.reload();
  await expect(page.getByRole("tree", { name: "Pages in this Private Space" })).toBeVisible();
  const notified = () => page.evaluate(() => (window as unknown as { __notified: string[] }).__notified);
  await page.getByRole("button", { name: "Settings" }).first().click();
  await page.getByRole("tablist", { name: "Settings sections" }).getByRole("tab", { name: "Connected apps" }).click();
  const section = page.getByTestId("connected-apps-settings");
  await section.getByRole("switch", { name: "Let other apps read my notes" }).click();
  await section.getByRole("checkbox", { name: /^Notes/ }).click();
  await expect.poll(async () => (await readdir(join(data, "mcp"))).includes("thoth.sock")).toBe(true);

  const region = page.getByRole("region", { name: "Waiting for you" });
  const client = new McpClient(mcp, join(data, "mcp", "thoth.sock"));
  try {
    await client.initialize("Claude Desktop");
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    const edit = (find: string, replace: string) => ({ name: "propose_edit_page", arguments: { path: "Plan.md", replacements: [{ find, replace }] } });
    const first = client.request(1, "tools/call", edit("A garden", "A big garden"));
    await expect.poll(notified).toEqual(["Claude Desktop asks to read your notes | Open Thoth to answer."]);
    await region.getByRole("button", { name: "Allow", exact: true }).click();
    await expect.poll(async () => (await notified()).slice(1)).toEqual(["Claude Desktop asks to propose changes | Open Thoth to answer."]);
    await region.getByRole("group", { name: "Let “Claude Desktop” propose changes?" }).getByRole("button", { name: "Allow", exact: true }).click();
    expect(result(await first).content[0]!.text).toContain("(pending)");
    await expect.poll(async () => (await notified()).slice(2)).toEqual(["Claude Desktop proposes changes | Plan"]);
    expect(await readFile(join(vault, "Plan.md"), "utf8")).toBe(PLAN);
    const card = region.getByRole("group", { name: "Claude Desktop proposes changes" });
    await card.getByRole("button", { name: "Decline" }).click();
    await expect(card).toBeHidden();

    // The switch asks first; the pictures are of the row and the question.
    const row = section.getByRole("listitem", { name: "Claude Desktop" });
    const approve = row.getByRole("switch", { name: "Approve all changes" });
    await approve.click();
    const question = page.getByRole("dialog", { name: "Approve all changes from “Claude Desktop”?" });
    await expect(question).toBeVisible();
    await expectAccessible(page, "[role=dialog]");
    await shoot(page, question, "approve-all");
    await question.getByRole("button", { name: "Cancel" }).press("Tab");
    await page.keyboard.press("Enter");
    await expect(approve).toBeChecked();
    await expect(question).toHaveCount(0);
    await settled(page);
    await row.scrollIntoViewIfNeeded();
    await shoot(page, row, "approve-all-row");

    const second = result(await client.request(2, "tools/call", edit("A garden", "A small garden")));
    expect(second.content[0]!.text).toContain("Applied");
    expect(await readFile(join(vault, "Plan.md"), "utf8")).toContain("A small garden");
    await expect(card).toHaveCount(0);
    await page.getByRole("button", { name: /^Notifications/ }).click();
    await expect(page.getByRole("dialog", { name: "Notifications" }).getByRole("button", { name: /Claude Desktop changed your notes/ })).toBeVisible();
    // A skill still waits.
    const skill = result(await client.request(3, "tools/call", { name: "propose_create_page", arguments: { path: "Skills/tone/SKILL.md", markdown: "# Tone\n" } }));
    expect(skill.content[0]!.text).toContain("(pending)");
    await expect(card).toBeVisible({ timeout: 10_000 });
    expect((await notified()).filter((n) => n.includes("changed your notes"))).toEqual([]);
  } finally {
    await client.close();
  }
});
