/**
 * Password sign-in (ADR-0067) in a real Chromium, against the reference server without PUBLIC_URL (the published compose
 * files): the desktop client's authorize URL, the served form filled and submitted by the browser itself (so it sends its
 * own Origin, Sec-Fetch-* and referrer policy), the change step for a temporary password, and the 303 to a loopback
 * listener standing in for the app, which only arrives if the page's `form-action` allows the redirect's origin. Then the
 * five-failure limit and Start again.
 */
import { expect, test, type Page } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { createPasswordAccount } from "../../apps/server/src/password-accounts.ts";
import { randomSecret, s256 } from "../../apps/server/src/signin/secrets.ts";
import { freePort, startReferenceServer, type ReferenceServer } from "./reference-server.ts";

const NEW = "a long and unusual passphrase for bob";
const WRONG = "The username or password is wrong";

test.describe("password sign-in in Chromium (ADR-0067)", () => {
  let ref: ReferenceServer;
  let listener: Server;
  let callback: string;
  let temporary: string;
  let danaTemporary: string;
  const received: URLSearchParams[] = [];

  test.beforeAll(async () => {
    ref = await startReferenceServer({ env: { PUBLIC_URL: "", PASSWORD_SIGNIN: "on" } });
    temporary = (await createPasswordAccount(ref.db, { username: "bob", displayName: "Bob", actorId: null })).temporaryPassword;
    // Its own account: per-username admission counts every attempt (10 per 15 minutes), and this file makes 9 on bob alone otherwise.
    danaTemporary = (await createPasswordAccount(ref.db, { username: "dana", displayName: "Dana", actorId: null })).temporaryPassword;
    const port = await freePort();
    callback = `http://127.0.0.1:${port}/callback`;
    listener = createServer((req, res) => {
      const url = new URL(req.url ?? "/", callback);
      if (url.pathname === "/callback") received.push(url.searchParams);
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end("<!doctype html><title>Signed in</title><p>You can go back to the app.</p>");
    });
    await new Promise<void>((resolve) => listener.listen(port, "127.0.0.1", resolve));
  });

  test.afterAll(async () => {
    await new Promise((resolve) => listener?.close(resolve));
    await ref?.close();
  });

  /** Opens the desktop client's authorize URL; returns the PKCE verifier. */
  async function authorize(page: Page, state: string): Promise<string> {
    const verifier = randomSecret();
    const query = new URLSearchParams({ response_type: "code", client_id: "thoth-desktop", redirect_uri: callback, code_challenge: s256(verifier), code_challenge_method: "S256", state, provider: "password" });
    await page.goto(`${ref.url}/auth/authorize?${query}`);
    await expect(page.getByLabel("Username")).toBeVisible();
    return verifier;
  }

  async function submit(page: Page, username: string, password: string): Promise<void> {
    await page.getByLabel("Username").fill(username);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
  }

  async function changeStep(page: Page): Promise<void> {
    await page.getByLabel("New password", { exact: true }).fill(NEW);
    await page.getByLabel("New password again").fill(NEW);
    await page.getByRole("button", { name: "Save and continue" }).click();
  }

  /** The code the listener got for `state`, after checking `iss`; redeemed at /auth/token as the app would. */
  async function codeArrived(page: Page, state: string, verifier: string): Promise<void> {
    await page.waitForURL(`${callback}?**`, { timeout: 15_000 }); // Chromium blocks the 303 when form-action lacks its origin
    const query = received.find((q) => q.get("state") === state);
    expect(query, `the listener got state=${state}`).toBeDefined();
    expect(query!.get("iss")).toBe(ref.url);
    const res = await fetch(`${ref.url}/auth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", client_id: "thoth-desktop", code: query!.get("code")!, redirect_uri: callback, code_verifier: verifier }),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { access_token?: string }).access_token).toBeTruthy();
  }

  test("a wrong password, the temporary one, the change step, then the code reaches the app", async ({ page }) => {
    const verifier = await authorize(page, "s1");
    const state = await page.locator('input[name="state"]').inputValue();

    await submit(page, "bob", "not the password at all, sorry");
    await expect(page.getByText(WRONG)).toBeVisible();
    expect(await page.locator('input[name="state"]').inputValue()).toBe(state);

    await submit(page, "bob", temporary);
    await changeStep(page);
    await codeArrived(page, "s1", verifier);
  });

  test("five wrong passwords end the request; Start again signs in", async ({ page }) => {
    const verifier = await authorize(page, "s2");
    for (let i = 1; i <= 4; i++) {
      await submit(page, "dana", `wrong passphrase number ${i}`);
      await expect(page.getByText(WRONG)).toBeVisible();
    }
    await submit(page, "dana", "wrong passphrase number 5");
    await expect(page.getByText("This sign-in expired")).toBeVisible();

    // Start again carries the client's own parameters, so the app's verifier still fits; read it back from the link.
    const again = page.getByRole("link", { name: "Start again" });
    expect(new URL((await again.getAttribute("href"))!, ref.url).searchParams.get("state")).toBe("s2");
    await again.click();
    await expect(page.getByLabel("Username")).toBeVisible();
    await submit(page, "dana", danaTemporary);
    await changeStep(page);
    await codeArrived(page, "s2", verifier);
  });
});
