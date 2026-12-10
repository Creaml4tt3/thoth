/**
 * Settings' risky actions (spec 6.1, plan 0.15 Task 15), in Chromium on the real Rust host against the real reference
 * server: Sign out, Remove server and Delete page history each ask first with Cancel focused; the confirm button ignores
 * a click in its first 500 ms and while the pointer has not left the opener's spot, takes Enter at once; Esc closes the
 * question; signing out closes that server's workspace tabs and keeps the Private Space's. Sign-in uses a personal
 * access token, so no identity provider is needed.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newStableId } from "@thoth/domain";
import { startBridge, type Bridge } from "./bridge.ts";
import { buildAll } from "./setup.ts";
import { apiAs, startReferenceServer, type ReferenceServer } from "./reference-server.ts";
import { generateToken, hashToken } from "../../apps/server/src/auth.ts";
import type { Database } from "../../apps/server/src/db.ts";
import { opaqueId } from "../../apps/server/src/ids.ts";
import { pickSpace } from "./pick-space.ts";

let built: { dist: string; bridgeDir: string; binary: string };
let ref: ReferenceServer;
let db: Database;
let scratch: string;
let bridge: Bridge;

const tabNames = (page: Page) => page.getByRole("tablist", { name: "Open pages" }).getByRole("tab").allTextContents();

/** A click on `button` as the pointer would make it without moving: a synthetic one, so no pointermove comes first. */
const clickInPlace = (button: Locator) => button.dispatchEvent("click", { detail: 1 });

test.describe("Settings: risky actions", () => {
  test.beforeAll(async () => {
    built = await buildAll();
    ref = await startReferenceServer();
    db = ref.db;
  });

  test.afterAll(async () => {
    await ref?.close();
  });

  test.beforeEach(async ({ page, context }) => {
    scratch = await realpath(await mkdtemp(join(tmpdir(), "thoth-e2e-risky-")));
    const vault = join(scratch, "Vault");
    await mkdir(vault, { recursive: true });
    await writeFile(join(vault, "Alpha.md"), "# Alpha\n\nA private page.\n");
    bridge = await startBridge({ dist: built.dist, bridgeDir: built.bridgeDir, host: { binary: built.binary, pickVault: vault, dataDir: join(scratch, "data") } });
    // The page reaches only the bridge; the server is reached by the host.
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

  test("sign out, delete page history and remove server ask first, guard the confirm click, and sign out closes the workspace tabs", async ({ page }) => {
    test.setTimeout(180_000);
    const ada = opaqueId("usr");
    const token = generateToken();
    const workspace = opaqueId("ws");
    await db.query("INSERT INTO users (id, display_name) VALUES ($1, 'Ada')", [ada]);
    await db.query("INSERT INTO access_tokens (id, user_id, token_hash) VALUES ($1, $2, $3)", [opaqueId("tok"), ada, hashToken(token)]);
    await db.query("INSERT INTO workspaces (id, name, export_restricted) VALUES ($1, 'Studio', false)", [workspace]);
    await db.query("INSERT INTO memberships (workspace_id, user_id, role) VALUES ($1, $2, 'owner')", [workspace, ada]);
    const made = await apiAs(ref.url, token, "PUT", `/workspaces/${workspace}/pages/${newStableId()}`, { headers: { "if-none-match": "*" }, json: { title: "Plan", markdown: "# Plan\n\nFirst line.\n" } });
    expect(made.status).toBe(201);

    // Signed in with a token. Alpha (opened at start) is a Private Space tab; Plan moves the window into the workspace,
    // with its own tabs; then Settings again.
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const sections = page.getByRole("tablist", { name: "Settings sections" });
    await sections.getByRole("tab", { name: "Servers" }).click();
    const servers = page.getByRole("tabpanel", { name: "Servers" });
    await servers.getByRole("textbox", { name: "Server address" }).fill(ref.url);
    await servers.getByRole("button", { name: "Add server" }).click();
    const card = servers.getByRole("article");
    await card.getByRole("button", { name: "Use a personal access token" }).click();
    await card.getByLabel(/Personal access token/).fill(token);
    await card.getByRole("button", { name: "Sign in with token" }).click();
    await expect(card.getByTestId("server-account")).toHaveText(/Signed in as Ada/, { timeout: 15_000 });
    await page.getByRole("tree", { name: /^Workspaces on / }).getByRole("treeitem", { name: /^Studio/ }).click();
    await page.getByRole("group", { name: "Pages in Studio" }).getByRole("treeitem", { name: "Plan" }).click();
    await expect(page.getByRole("textbox", { name: /page content/i })).toContainText("First line.");
    await expect.poll(() => tabNames(page)).toEqual(["Plan"]);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(servers).toBeVisible(); // the section chosen last
    await expect.poll(() => tabNames(page)).toEqual(["Plan", "Settings"]);

    // Sign out asks, with Cancel focused; Esc closes the question and focus goes back to the opener.
    const signOut = card.getByRole("button", { name: "Sign out" });
    await signOut.click();
    const ask = page.getByRole("dialog", { name: /^Sign out of / });
    await expect(ask.getByRole("button", { name: "Cancel" })).toBeFocused();
    await expect(ask).toContainText("Its workspace tabs close on this computer.");
    await page.keyboard.press("Escape");
    await expect(ask).toBeHidden();
    await expect(signOut).toBeFocused();

    // The confirm button ignores a click 400 ms in, and 600 ms in while the pointer is still where Sign out was pressed.
    await signOut.click();
    const confirm = ask.getByRole("button", { name: "Sign out" });
    await expect(confirm).toBeVisible();
    await page.waitForTimeout(400);
    await clickInPlace(confirm);
    await page.waitForTimeout(200);
    await clickInPlace(confirm);
    await expect(ask).toBeVisible();
    await expect(card.getByTestId("server-account")).toHaveText(/Signed in as Ada/);
    // Once the pointer has moved off that spot, a click signs out; the window goes back to the Private Space (Alpha),
    // with Settings still open.
    await confirm.click();
    await expect(card.getByTestId("server-account")).toHaveText("Not signed in.", { timeout: 15_000 });
    await expect.poll(() => tabNames(page)).toEqual(["Alpha", "Settings"]);

    // Delete page history: Cancel focused; Tab to the confirm button, and Enter acts at once.
    await sections.getByRole("tab", { name: "Private Space" }).click();
    await page.getByRole("button", { name: "Delete page history…" }).click();
    const clear = page.getByRole("dialog", { name: "Delete page history?" });
    await expect(clear.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(clear.getByRole("button", { name: "Delete page history" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Page history deleted.")).toBeVisible();

    // Remove server: Keep it focused; Enter on Remove server acts at once.
    await sections.getByRole("tab", { name: "Servers" }).click();
    await card.getByRole("button", { name: "Remove" }).click();
    const remove = page.getByRole("dialog", { name: /^Remove / });
    await expect(remove.getByRole("button", { name: "Keep it" })).toBeFocused();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(servers.getByRole("article")).toHaveCount(0, { timeout: 15_000 });
  });
});
