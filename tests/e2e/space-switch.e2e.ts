/**
 * Owner decision O5 (plan Task 7): choosing a space swaps the tree, the tabs and the page together, and each space keeps
 * its own tabs. In the real desktop UI on the real Rust host, against the reference server on PostgreSQL.
 *
 * A page with an edit not yet written is on screen when the space changes: the edit reaches its file (or the server)
 * first, and no render ever shows the old space's page beside the new space's tree (a MutationObserver watches every
 * DOM change of the switch). Each space's tabs come back when it is chosen again.
 */
import { expect, test, type Page } from "@playwright/test";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newStableId } from "@thoth/domain";
import { startBridge, type Bridge } from "./bridge.ts";
import { buildAll } from "./setup.ts";
import { apiAs, startReferenceServer, type ReferenceServer } from "./reference-server.ts";
import { generateToken, hashToken } from "../../apps/server/src/auth.ts";
import { opaqueId } from "../../apps/server/src/ids.ts";
import { pickSpace } from "./pick-space.ts";

let built: { dist: string; bridgeDir: string; binary: string };
let ref: ReferenceServer;
let scratch: string;
let vault: string;
let bridge: Bridge;

async function seedServer(): Promise<{ token: string; studio: string; roadmap: string }> {
  const ada = opaqueId("usr");
  const token = generateToken();
  const studio = opaqueId("ws");
  await ref.db.query("INSERT INTO users (id, display_name) VALUES ($1, 'Ada')", [ada]);
  await ref.db.query("INSERT INTO access_tokens (id, user_id, token_hash) VALUES ($1, $2, $3)", [opaqueId("tok"), ada, hashToken(token)]);
  await ref.db.query("INSERT INTO workspaces (id, name, export_restricted) VALUES ($1, 'Studio', false)", [studio]);
  await ref.db.query("INSERT INTO memberships (workspace_id, user_id, role) VALUES ($1, $2, 'owner')", [studio, ada]);
  const roadmap = newStableId();
  const res = await apiAs(ref.url, token, "PUT", `/workspaces/${studio}/pages/${roadmap}`, { headers: { "if-none-match": "*" }, json: { title: "Roadmap", markdown: "# Roadmap\n\nFrom the team.\n" } });
  expect(res.status, JSON.stringify(res.json)).toBe(201);
  return { token, studio, roadmap };
}

async function signInWithToken(page: Page, token: string) {
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("tablist", { name: "Settings sections" }).getByRole("tab", { name: "Servers" }).click();
  const servers = page.getByRole("tabpanel", { name: "Servers" });
  await servers.getByRole("textbox", { name: "Server address" }).fill(ref.url);
  await servers.getByRole("button", { name: "Add server" }).click();
  const card = servers.getByRole("article");
  await card.getByRole("button", { name: "Use a personal access token" }).click();
  await card.getByLabel(/Personal access token/).fill(token);
  await card.getByRole("button", { name: "Sign in with token" }).click();
  await expect(card.getByTestId("server-account")).toHaveText(/Signed in as Ada/, { timeout: 15_000 });
}

const localTree = (page: Page) => page.getByRole("tree", { name: "Pages in this Private Space" });
const workspaceTree = (page: Page) => page.getByRole("tree", { name: /^Workspaces on / });
const tabNames = (page: Page) => page.locator(".tablist [role=tab]");
const editor = (page: Page) => page.getByRole("textbox", { name: /page content/i });

async function choose(page: Page, row: RegExp) {
  await page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: /: switch spaces$/ }).click();
  await page.getByRole("menu", { name: "Switch space" }).getByRole("menuitemradio", { name: row }).click();
}

/**
 * Records, on every DOM change, a render that shows one space's page beside the other space's tree: the Private Space's
 * page (`privatePage`) without its tree, or the workspace's page (`workspacePage`) with the Private Space's tree.
 */
async function watchMixing(page: Page, privatePage: string, workspacePage: string) {
  await page.evaluate(
    ({ mine, theirs }) => {
      const w = window as unknown as { __mixed: string[] };
      w.__mixed = [];
      const check = () => {
        const tree = document.querySelector('[role="tree"][aria-label="Pages in this Private Space"]') !== null;
        const shown = [...document.querySelectorAll(".main h1")].map((h) => h.textContent?.trim() ?? "");
        if (!tree && shown.includes(mine)) w.__mixed.push(`${mine} beside the workspace's tree`);
        if (tree && shown.includes(theirs)) w.__mixed.push(`${theirs} beside the Private Space's tree`);
      };
      new MutationObserver(check).observe(document.body, { subtree: true, childList: true, characterData: true });
    },
    { mine: privatePage, theirs: workspacePage },
  );
}
const mixed = (page: Page) => page.evaluate(() => (window as unknown as { __mixed: string[] }).__mixed);

test.describe("each space keeps its own tabs (O5)", () => {
  test.beforeAll(async () => {
    built = await buildAll();
    ref = await startReferenceServer();
  });

  test.afterAll(async () => {
    await ref?.close();
  });

  test.beforeEach(async ({ page, context }) => {
    scratch = await realpath(await mkdtemp(join(tmpdir(), "thoth-e2e-space-")));
    vault = join(scratch, "Vault");
    await mkdir(vault, { recursive: true });
    await writeFile(join(vault, "Diary.md"), "# Diary\n\nWritten here.\n");
    bridge = await startBridge({ dist: built.dist, bridgeDir: built.bridgeDir, host: { binary: built.binary, pickVault: vault, dataDir: join(scratch, "data") } });
    await context.route((url) => !url.href.startsWith(bridge.url), (route) => route.abort());
    await page.setViewportSize({ width: 1180, height: 760 });
    await page.addInitScript(bridge.initScript);
    await page.goto(bridge.url);
    await pickSpace(page);
    await expect(localTree(page)).toBeVisible({ timeout: 20_000 });
  });

  test.afterEach(async ({ page }) => {
    await page.close();
    await bridge.close();
    await rm(scratch, { recursive: true, force: true });
  });

  test("switch spaces with a dirty page: nothing is lost, and the old page never shows beside the new tree", async ({ page }) => {
    const s = await seedServer();
    await signInWithToken(page, s.token);
    await localTree(page).getByRole("treeitem", { name: "Diary", exact: true }).click();
    await expect(page.locator(".main h1", { hasText: "Diary" })).toBeVisible();
    await watchMixing(page, "Diary", "Roadmap");
    const privateTabs = await tabNames(page).allTextContents();

    // An edit still on screen only, then straight to the workspace.
    await editor(page).getByText("Written here.").click();
    await page.keyboard.press("End");
    await page.keyboard.type(" Typed before the switch.");
    await choose(page, /^Studio /);
    await expect(localTree(page)).toHaveCount(0);
    await expect(workspaceTree(page)).toBeVisible();
    await expect(tabNames(page)).toHaveText(["New tab"]);
    await expect.poll(async () => readFile(join(vault, "Diary.md"), "utf8")).toContain("Written here. Typed before the switch.");

    // The workspace's own page, edited, then back: the edit reaches the server first.
    await workspaceTree(page).getByRole("treeitem", { name: "Roadmap" }).click();
    await expect(page.locator(".main h1", { hasText: "Roadmap" })).toBeVisible();
    await editor(page).getByText("From the team.").click();
    await page.keyboard.press("End");
    await page.keyboard.type(" Typed in the workspace.");
    await choose(page, /^Vault /);
    await expect(localTree(page)).toBeVisible();
    await expect(tabNames(page)).toHaveText(privateTabs); // exactly the tabs it had
    await expect(editor(page)).toContainText("Typed before the switch.");
    await expect
      .poll(async () => ((await apiAs(ref.url, s.token, "GET", `/workspaces/${s.studio}/pages/${s.roadmap}`)).json as { markdown: string }).markdown, { timeout: 15_000 })
      .toContain("From the team. Typed in the workspace.");

    // The workspace's tabs come back the next time.
    await choose(page, /^Studio /);
    await expect(tabNames(page)).toHaveText(["Roadmap"]);
    await expect(editor(page)).toContainText("Typed in the workspace.");
    expect(await mixed(page)).toEqual([]);
  });
});
