/**
 * ADR-0058 on the real desktop UI (Chromium, the real Rust host through the bridge, the real `thoth-mcp` as an agent
 * starts it): the Overview shows memories as cards among the pages they are about, with real and dotted strings and
 * agent badges; a memory an agent saves while the Board is open appears, and Undo takes it away; Link writes the link
 * into the memory; the agent filter in the list view; focus moves on when a focused memory is forgotten; reduced motion
 * stops the fly-in and the glow; "Turn into a page" opens its page with the caret under "In my words". axe passes in
 * light and dark.
 */
import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { buildMcpServer } from "../ports/harness.ts";
import { McpClient } from "../helpers/mcp-client.ts";
import { startBridge, type Bridge } from "./bridge.ts";
import { settled } from "./settled.ts";
import { buildAll } from "./setup.ts";
import { pickSpace } from "./pick-space.ts";

let built: { dist: string; bridgeDir: string; binary: string };
let mcp: string;
let scratch: string;
let vault: string;
let data: string;
let bridge: Bridge;

const memory = (kind: string, title: string, source: string, body: string, extra = "") => `---\nkind: ${kind}\ntitle: ${title}\nsource: ${source}\n${extra}---\n${body}\n`;
const FILES: Record<string, string> = {
  "Roadmap.md": "# Roadmap\n\nWhat comes next.\n",
  "Garden.md": "# Garden\n\nTomatoes.\n",
  "Memory/blockers.md": memory("preference", "Blockers first", "Claude Code", "Lead with blockers in [[Roadmap]] updates."),
  "Memory/garden.md": memory("work", "Garden plan", "Codex", "We talked about the Garden on Sunday."),
  ...Object.fromEntries([1, 2, 3, 4, 5].map((i) => [`Memory/t${i}.md`, memory("work", `Thoth point ${i}`, "Codex", `Point ${i}.`, "topic: thoth/x\n")])),
};

test.use({ viewport: { width: 1280, height: 900 } });

test.beforeAll(async () => {
  built = await buildAll();
  mcp = await buildMcpServer();
});

test.beforeEach(async ({ page, context }) => {
  // Under /tmp: a Unix socket's path must stay short (104 bytes on macOS).
  scratch = await realpath(await mkdtemp("/tmp/thoth-e2e-bm-"));
  vault = join(scratch, "Notes");
  data = join(scratch, "data");
  for (const [path, text] of Object.entries(FILES)) {
    await mkdir(dirname(join(vault, path)), { recursive: true });
    await writeFile(join(vault, path), text);
  }
  // Connected apps already on, this Space shared with Memory as its memory folder, and the agent allowed: no questions.
  await mkdir(join(data, "mcp"), { recursive: true, mode: 0o700 });
  const settings = { version: 1, enabled: true, spaces: [vault], memoryFolders: { [vault]: "Memory" }, apps: [{ name: "Claude Code", allowed: true, decidedAt: "2026-11-30T08:00:00Z" }] };
  await writeFile(join(data, "mcp", "settings.json"), JSON.stringify(settings));
  bridge = await startBridge({ dist: built.dist, bridgeDir: built.bridgeDir, host: { binary: built.binary, pickVault: vault, dataDir: data } });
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

async function axe(page: Page, selector: string): Promise<string[]> {
  await settled(page);
  const results = await new AxeBuilder({ page }).include(selector).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  return results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}
const theme = (page: Page, dark: boolean) => page.evaluate((night) => document.documentElement.setAttribute("data-theme", night ? "night" : "light"), dark);

async function openOverview(page: Page) {
  await page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Board", exact: true }).click();
  await page.getByRole("group", { name: "Overview view" }).getByRole("button", { name: "Notes" }).click(); // the desk (the Sky is the default)
  const overview = page.getByRole("application", { name: "Overview" });
  await expect(page.getByRole("button", { name: "Memories", exact: true })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Zoom to fit" }).click();
  return overview;
}
const card = (page: Page, title: string) => page.locator(`.board-memory[aria-label*="${title}"]`);
const status = (page: Page) => page.locator(".board-message");

type ToolResult = { structuredContent?: Record<string, unknown>; isError?: boolean; content: { text: string }[] };
const call = async (client: McpClient, id: number, name: string, args: Record<string, unknown>) => (await client.request(id, "tools/call", { name, arguments: args })).result as ToolResult;

test("memories on the Overview: cards, strings, badges, live save with Undo, Link, and axe light and dark", async ({ page }) => {
  const overview = await openOverview(page);
  await expect(card(page, "Blockers first")).toBeVisible();
  // A [[link]] is real string; a mention is dotted.
  await expect(overview.locator('.board-strings path[data-to="Roadmap.md"], .board-strings path[data-from="Roadmap.md"]').first()).toBeAttached();
  await expect(overview.locator(".board-string-dotted").first()).toBeAttached();
  await expect(page.getByRole("button", { name: "Show only memories from Claude Code" })).toBeVisible();
  await expect(page.locator(".board-area")).toContainText("thoth · 5 memories");
  for (const dark of [false, true]) {
    await theme(page, dark);
    expect(await axe(page, ".board")).toEqual([]);
  }
  await theme(page, false);

  const socket = join(data, "mcp", "thoth.sock");
  await expect.poll(async () => (await readdir(join(data, "mcp"))).includes("thoth.sock")).toBe(true);
  const client = new McpClient(mcp, socket);
  try {
    await client.initialize("Claude Code");
    const saved = await call(client, 1, "remember", { text: "Ship on Fridays, see [[Garden]].", kind: "preference", title: "Ship Fridays" });
    expect(saved.isError).toBeFalsy();
    await expect(status(page)).toHaveText("Claude Code saved a memory: Ship Fridays", { timeout: 15_000 });
    await page.getByRole("button", { name: "Zoom to fit" }).click();
    await expect(card(page, "Ship Fridays")).toBeAttached();
    const path = (saved.structuredContent as { path: string }).path;
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(status(page)).toHaveText("Undone: Ship Fridays is in the Trash.");
    await expect.poll(async () => (await readdir(join(vault, "Memory"))).includes(path.slice("Memory/".length))).toBe(false);
    await expect(card(page, "Ship Fridays")).toHaveCount(0);
  } finally {
    client.close();
  }

  // Link, from the list view (the keyboard twin): the link goes into the memory's text, its frontmatter unchanged.
  const before = await readFile(join(vault, "Memory/garden.md"), "utf8");
  await page.getByRole("group", { name: "Overview view" }).getByRole("button", { name: "List" }).click();
  await page.getByRole("button", { name: "Link Garden" }).click();
  await expect.poll(() => readFile(join(vault, "Memory/garden.md"), "utf8")).toContain("[[Garden]]");
  const after = await readFile(join(vault, "Memory/garden.md"), "utf8");
  expect(after.replace("[[Garden]]", "Garden")).toBe(before);

  // The agent filter, the list view's own buttons: only Codex's memories.
  const codex = page.locator(".board-list-memories").getByRole("button", { name: "Show only memories from Codex" });
  await codex.click();
  await expect(codex).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".board-list-memories")).not.toContainText("Blockers first");
  await expect(page.locator(".board-list-memories")).toContainText("Garden plan");
  expect(await axe(page, ".board")).toEqual([]);
});

test("a focused memory that is forgotten hands focus on; reduced motion: no fly-in, no glow", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openOverview(page);
  const glow = await page.locator(".board-area").first().evaluate((el) => getComputedStyle(el).animationName);
  expect(glow).toBe("none");

  const client = new McpClient(mcp, join(data, "mcp", "thoth.sock"));
  try {
    await client.initialize("Claude Code");
    const tea = await call(client, 1, "remember", { text: "Tea after lunch.", kind: "note", title: "Tea" });
    expect(tea.isError).toBeFalsy();
    // Cards off screen are not drawn: fit the board to see the new one.
    await expect(page.locator(".board-message")).toHaveText("Claude Code saved a memory: Tea", { timeout: 15_000 });
    await page.getByRole("button", { name: "Zoom to fit" }).click();
    await expect(card(page, "Tea")).toBeAttached();
    expect(await card(page, "Tea").evaluate((el) => getComputedStyle(el).animationName)).toBe("none");

    await card(page, "Blockers first").focus();
    await call(client, 2, "forget", { path: "Memory/blockers.md" });
    await expect(card(page, "Blockers first")).toHaveCount(0, { timeout: 15_000 });
    const focused = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.className ?? "");
    expect(focused).toMatch(/board-memory|board-paper/);
  } finally {
    client.close();
  }
});

test("Turn into a page opens the topic's page with the caret under In my words", async ({ page }) => {
  await openOverview(page);
  const button = page.getByRole("button", { name: "Turn into a page: thoth" }).first();
  await button.click();
  await expect.poll(() => readFile(join(vault, "thoth.md"), "utf8").catch(() => "")).toContain("## In my words");
  const editor = page.getByRole("textbox", { name: /page content/i });
  await expect(editor).toBeFocused({ timeout: 15_000 });
  await page.keyboard.type("My own words.");
  await expect.poll(() => readFile(join(vault, "thoth.md"), "utf8"), { timeout: 15_000 }).toMatch(/## In my words\n\nMy own words\.\n+## From memories/);
});
