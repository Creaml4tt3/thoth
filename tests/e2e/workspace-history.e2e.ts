/**
 * History of workspace pages (ADR-0059, spec §3) in the built web client against the real reference server (PostgreSQL
 * in Podman): the server's revisions listed with the names of who wrote them, a restore that makes a new revision, and
 * a viewer who sees History without Restore. axe in light and dark on the dialog.
 */
import { expect, test, type Page } from "@playwright/test";
import type { Server } from "node:http";
import { newStableId } from "@thoth/domain";
import { axe } from "./assistant.ts";
import { apiAs, freePort, buildWebClient, serveWebClient, startReferenceServer, type ReferenceServer } from "./reference-server.ts";
import { generateToken, hashToken } from "../../apps/server/src/auth.ts";
import { opaqueId } from "../../apps/server/src/ids.ts";

const SUBJECT = "sub-e2e-history-ada";

let ref: ReferenceServer;
let serverUrl: string;
let site: Server;
let siteUrl: string;
const tokens = { ada: generateToken(), grace: generateToken() };
const spaces = { studio: opaqueId("ws"), gallery: opaqueId("ws") };

const api = (who: keyof typeof tokens, method: string, path: string, init: { headers?: Record<string, string>; json?: unknown } = {}) => apiAs(serverUrl, tokens[who], method, path, init);

/** A page made by `who`, then rewritten in turn by each of `edits` (who, text). */
async function seed(workspace: string, title: string, who: keyof typeof tokens, first: string, edits: [keyof typeof tokens, string][]): Promise<string> {
  const id = newStableId();
  const made = await api(who, "PUT", `/workspaces/${workspace}/pages/${id}`, { headers: { "if-none-match": "*", "idempotency-key": crypto.randomUUID() }, json: { title, markdown: `# ${title}\n\n${first}\n` } });
  expect(made.status, JSON.stringify(made.json)).toBe(201);
  for (const [by, text] of edits) {
    const current = await api(by, "GET", `/workspaces/${workspace}/pages/${id}`);
    const put = await api(by, "PUT", `/workspaces/${workspace}/pages/${id}`, { headers: { "if-match": `"${current.json.revision.id}"` }, json: { title, markdown: `# ${title}\n\n${text}\n` } });
    expect(put.status, JSON.stringify(put.json)).toBe(200);
  }
  return id;
}

async function openPage(page: Page, workspace: string, title: string) {
  const tree = page.getByRole("tree", { name: "Workspaces" });
  const pages = tree.getByRole("group", { name: `Pages in ${workspace}` });
  if (!(await pages.isVisible())) await tree.getByRole("treeitem", { name: new RegExp(`^${workspace}`) }).first().click();
  await pages.getByRole("treeitem", { name: title, exact: true }).click();
  await expect(page.getByRole("textbox", { name: /page content/i })).toContainText(title);
}

test.describe("workspace page history", () => {
  test.beforeAll(async () => {
    const sitePort = await freePort();
    siteUrl = `http://127.0.0.1:${sitePort}`;
    const apiPort = await freePort();
    serverUrl = `http://127.0.0.1:${apiPort}`;
    site = await serveWebClient(await buildWebClient({ VITE_DEFAULT_SERVER: serverUrl }), sitePort);
    ref = await startReferenceServer({
      issuer: true,
      port: apiPort,
      env: { THOTH_PROFILE: "trial", RATE_LIMIT_PER_IP: "unlimited", RATE_LIMIT_PER_ACCOUNT: "unlimited", CORS_ORIGINS: siteUrl, WEB_REDIRECT_URIS: `${siteUrl}/app/callback` },
    });
    // Ada (the person in the browser) edits "Studio" with Grace and only views Grace's "Gallery".
    const ada = opaqueId("usr");
    const grace = opaqueId("usr");
    await ref.db.query("INSERT INTO users (id, display_name, email) VALUES ($1, 'Ada Lovelace', 'ada@example.org'), ($2, 'Grace Hopper', NULL)", [ada, grace]);
    await ref.db.query("INSERT INTO identities (provider, subject, user_id) VALUES ('google', $1, $2)", [SUBJECT, ada]);
    await ref.db.query("INSERT INTO access_tokens (id, user_id, token_hash) VALUES ($1, $2, $3), ($4, $5, $6)", [opaqueId("tok"), ada, hashToken(tokens.ada), opaqueId("tok"), grace, hashToken(tokens.grace)]);
    await ref.db.query("INSERT INTO workspaces (id, name, export_restricted) VALUES ($1, 'Studio', false), ($2, 'Gallery', false)", [spaces.studio, spaces.gallery]);
    await ref.db.query("INSERT INTO memberships (workspace_id, user_id, role) VALUES ($1, $3, 'editor'), ($1, $4, 'owner'), ($2, $3, 'viewer'), ($2, $4, 'owner')", [spaces.studio, spaces.gallery, ada, grace]);
    ref.issuer!.reset({ sub: SUBJECT, name: "Ada Lovelace", email: "ada@example.org" });
  });

  test.afterAll(async () => {
    await ref?.close();
    await new Promise<void>((resolve) => (site ? site.close(() => resolve()) : resolve()));
  });

  test("History lists the server's revisions by name; Restore makes a new revision; a viewer has no Restore", async ({ page, context }) => {
    await context.route((url) => url.hostname !== "127.0.0.1", (route) => route.abort());
    const plan = await seed(spaces.studio, "Plan", "grace", "Grace's first draft.", [
      ["ada", "Ada's rewrite."],
      ["grace", "Grace's second pass."],
    ]);
    await seed(spaces.gallery, "Notice", "grace", "Opening soon.", [["grace", "Open now."]]);

    await page.setViewportSize({ width: 1200, height: 800 });
    await page.goto(`${siteUrl}/app/`);
    await page.getByRole("button", { name: "Sign in with Google" }).click();
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible({ timeout: 20_000 });

    await openPage(page, "Studio", "Plan");
    await expect(page.getByRole("textbox", { name: /page content/i })).toContainText("Grace's second pass.");
    await page.getByRole("button", { name: "History", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "History of Plan" });
    const options = dialog.getByRole("option");
    await expect(options).toHaveCount(3);
    await expect(options.nth(0)).toContainText("Grace Hopper");
    await expect(options.nth(0)).toContainText("Current");
    await expect(options.nth(1)).toContainText("You");
    await expect(options.nth(2)).toContainText("Grace Hopper");
    for (const dark of [false, true]) {
      await page.evaluate((night) => document.documentElement.setAttribute("data-theme", night ? "night" : "light"), dark);
      await axe(page, ".modal");
    }

    await options.nth(2).click();
    await expect(dialog.getByRole("region", { name: "Changes from this version to the page now" })).toContainText("Grace's first draft.");
    await dialog.getByRole("button", { name: "Restore this version" }).click();
    await expect(dialog.getByRole("status")).toContainText("Restored the version from");
    await expect.poll(async () => (await api("ada", "GET", `/workspaces/${spaces.studio}/pages/${plan}`)).json.markdown).toBe("# Plan\n\nGrace's first draft.\n");
    const revisions = await api("ada", "GET", `/workspaces/${spaces.studio}/pages/${plan}/revisions`);
    expect(revisions.json.items).toHaveLength(4);
    await expect(options).toHaveCount(4);
    await expect(options.nth(0)).toContainText("You");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("textbox", { name: /page content/i })).toContainText("Grace's first draft.");

    // A viewer sees the versions and can copy one, but has no Restore.
    await openPage(page, "Gallery", "Notice");
    await page.getByRole("button", { name: "History", exact: true }).click();
    const viewer = page.getByRole("dialog", { name: "History of Notice" });
    await expect(viewer.getByRole("option")).toHaveCount(2);
    await expect(viewer.getByRole("button", { name: "Copy text" })).toBeVisible();
    await expect(viewer.getByRole("button", { name: "Restore this version" })).toHaveCount(0);
  });
});
