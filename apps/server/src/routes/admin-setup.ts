import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { AdminError, bootstrapAdmin, liveSetupLink, NO_ADMIN } from "../admin.ts";
import { personalTokenPrincipal } from "../auth.ts";
import type { Deps } from "../deps.ts";
import { ApiError } from "../errors.ts";
import { bodyOf, headerOf } from "../http.ts";
import { INVITE_HEADERS } from "../invite/html.ts";
import { MARK } from "../mark.ts";
import { insertPasswordAccount } from "../password-accounts.ts";
import { admitSetup, admitStart, hashPassword, normalizeUsername, passwordProblem, ServerBusy } from "../password.ts";
import { clientIp } from "../ratelimit.ts";
import { escapeHtml as esc } from "../signin/html.ts";
import { brokerOrigin, credentialPageOrigin, exactOrigin, forgetPasswordListing, PASSWORD_PROVIDER, passwordTransportOk } from "../signin/origin.ts";
import { AccountDisabled, SignUpRefused, type SignInBroker, type SignInHooks } from "../signin/routes.ts";

/** ADR-0067 rule 20: two passwords at rule 14's limit, percent-encoded, fit; anything larger is 413 before parsing. */
const FORM_LIMIT = 16_384;

export interface AdminSetupPages {
  /** The sign-in broker, once it is registered (absent on a server without sign-in providers). */
  useBroker(broker: SignInBroker | undefined): void;
  /** The broker's provider callback for a sign-in started here: the bootstrap transaction (ADR-0067 rule 18). */
  providerSignedIn: NonNullable<SignInHooks["adminSetupProvider"]>;
}

interface SetupView {
  code?: string;
  displayName?: string;
  username?: string;
  errors?: Record<string, string>;
}

/**
 * ADR-0067 rules 18 and 20 (after ADR-0065 rules 4 and 5): the first admin, made with the one-time setup code the server
 * writes to its log while it has no admin. Registered only with the admin page (on unless `ADMIN_PAGE=off`).
 *
 * - `GET /admin/setup`: one form, always asking for the code (on loopback too): the code, then "Create a username and
 *   password" (password sign-in on, rule 4's transport), "Sign in with <provider>" or "Paste a token".
 * - `POST /admin/setup`: this origin, at most 16 KiB, then the setup budget (rule 11) before the code is looked up. The
 *   password and token paths make the admin in one transaction under the grant lock (`bootstrapAdmin`); a provider starts
 *   a sign-in with the code's ID kept server-side (`auth_requests.admin_setup_id`), never in a URL.
 *
 * A wrong or used code, an admin already there, a dead token or a stale form all get one answer.
 */
export function registerAdminSetupPages(app: FastifyInstance, deps: Deps): AdminSetupPages {
  const { db, config } = deps;
  let broker: SignInBroker | undefined;

  /** The page holds credential forms, so the browser must send `Origin` (rule 4): `same-origin`, header and meta. */
  function html(reply: FastifyReply, status: number, title: string, body: string, extraHead = ""): FastifyReply {
    reply.code(status);
    for (const [name, value] of Object.entries(INVITE_HEADERS)) reply.header(name, value);
    return reply.header("referrer-policy", "same-origin").header("content-type", "text/html; charset=utf-8").send(shell(title, body, extraHead));
  }
  const refused = (reply: FastifyReply) =>
    html(reply, 404, "This setup code does not work", "<p>The code may be mistyped, used or expired, or this server already has an admin. Restart the server for a new code (it is in the server log), or use <code>node src/cli.ts make-admin</code>.</p>");
  /**
   * ADR-0067 rule 4 for the whole page (review I3): proxied HTTPS (TRUST_PROXY and the proxy's X-Forwarded-Proto), or
   * this machine at a loopback address with TRUST_PROXY off. An https PUBLIC_URL named in Host is no proof of TLS.
   */
  const needsHttps = (reply: FastifyReply) =>
    html(
      reply,
      403,
      "The setup page needs HTTPS here",
      `<p>This page holds the setup code, so it opens only over HTTPS through a proxy the server trusts, or on the server's own machine.</p>
<ul>
<li>Behind your TLS proxy: set <code>TRUST_PROXY=true</code> (and <code>PUBLIC_URL</code> to the https address), restart, and open the page at that address.</li>
<li>No proxy and no <code>PUBLIC_URL</code>: open <code>http://127.0.0.1:&lt;port&gt;/admin/setup</code> on the server's machine.</li>
<li>Or skip this page: set <code>ADMIN_PASSWORD</code> and restart, or run <code>node src/cli.ts make-admin</code> on the host.</li>
</ul>`,
    );
  const granted = (reply: FastifyReply, password: boolean) =>
    html(reply, 200, "You are now this server's admin", `<p class="invite-lede" role="status">This account is the server admin. The setup code no longer works.</p>
<p><a class="button primary" href="/admin">${password ? "Sign in to the admin page" : "Open the admin page"}</a></p>`);
  const busy = (reply: FastifyReply) => html(reply, 503, "The server is busy", "<p>Too many passwords are being checked at once. Go back and try again in a moment.</p>");

  /** Rule 4: the password form only with password sign-in on, at a broker origin, off plain HTTP on a network. */
  const passwordOrigin = (request: FastifyRequest, post: boolean) => {
    const origin = config.passwordSignIn ? brokerOrigin(request, config) : undefined;
    return origin !== undefined && passwordTransportOk(request, config, origin, post) ? origin : undefined;
  };
  /** Upstream providers served at this request's origin (they need PUBLIC_URL's). */
  const upstream = async (request: FastifyRequest) => ((await broker?.served(request))?.providers ?? []).filter((p) => p.id !== PASSWORD_PROVIDER.id);
  const noAdmin = async () => (await db.query(`SELECT 1 WHERE ${NO_ADMIN}`)).rowCount !== 0;

  async function setupPage(request: FastifyRequest, reply: FastifyReply, status: number, view: SetupView = {}): Promise<FastifyReply> {
    const providers = await upstream(request);
    const password = passwordOrigin(request, false) !== undefined;
    const e = view.errors ?? {};
    const field = (id: string, label: string, type: string, autocomplete: string, value?: string, hint?: string) => {
      const described = [e[id] ? `${id}-error` : "", hint ? `${id}-hint` : ""].filter(Boolean).join(" ");
      return `<p><label for="${id}">${esc(label)}</label></p>${hint ? `<p class="invite-note" id="${id}-hint">${esc(hint)}</p>` : ""}
<p><input id="${id}" name="${id}" type="${type}" autocomplete="${autocomplete}" spellcheck="false"${value ? ` value="${esc(value)}"` : ""}${described ? ` aria-describedby="${described}"` : ""}${e[id] ? ' aria-invalid="true"' : ""}></p>${e[id] ? `<p class="field-error" id="${id}-error">${esc(e[id])}</p>` : ""}`;
    };
    const passwordPart = password
      ? `<fieldset><legend>Create a username and password</legend>
${field("displayName", "Display name", "text", "name", view.displayName)}
${field("username", "Username", "text", "username", view.username, "3 to 64 characters: a-z, 0-9, dot, underscore and hyphen.")}
${field("password", "Password", "password", "new-password", undefined, "At least 15 characters. A few unrelated words work well.")}
${field("password2", "Password again", "password", "new-password")}
<button type="submit" class="button primary" name="method" value="password">Create the admin account</button></fieldset>`
      : "";
    const providerPart = providers.length === 0 ? "" : `<div class="invite-actions">${providers.map((p) => `<button type="submit" class="button${password ? "" : " primary"}" name="method" value="provider:${esc(p.id)}">Sign in with ${esc(p.name)}</button>`).join("")}</div>`;
    const alert = e.alert ? `<p class="field-error" role="alert">${esc(e.alert)}</p>` : "";
    return html(
      reply,
      status,
      "Set up this server's admin",
      `<p class="invite-lede">The account you make or use here becomes this server's admin. Enter the setup code from the server log first; it works once and for an hour.</p>
${alert}<form method="post" action="/admin/setup">
${field("code", "Setup code", "text", "off", view.code, "In the server log, on the line that starts with “admin setup code”.")}
${passwordPart}
${providerPart}
<fieldset><legend>Or paste a personal access token</legend>
${field("token", "Personal access token", "password", "off", undefined, "From node src/cli.ts create-token. It is checked once and never stored.")}
<button type="submit" class="button" name="method" value="token">Make this account the admin</button></fieldset>
</form>`,
    );
  }

  app.get("/admin/setup", async (request, reply) => {
    if (credentialPageOrigin(request, config) === undefined) return needsHttps(reply);
    // Rule 11: the setup page's GET is a form start (60 per 15 minutes per IP), as the change page's is (review M1).
    const started = await admitStart(db, clientIp(request.headers, request.socket.remoteAddress, config.trustProxy));
    if (!started.ok) return html(reply.header("retry-after", String(started.minutes * 60)), 429, "Too many tries", `<p>Too many requests came from your network. Wait ${started.minutes} minute${started.minutes === 1 ? "" : "s"} and try again.</p>`);
    if (!(await noAdmin())) return html(reply, 404, "This server already has an admin", '<p>Sign in on the <a href="/admin">admin page</a>. Lost access? Run <code>node src/cli.ts list-admins</code> and <code>reset-password</code> on the host.</p>');
    return setupPage(request, reply, 200);
  });

  app.post("/admin/setup", { bodyLimit: FORM_LIMIT }, async (request, reply) => {
    const origin = credentialPageOrigin(request, config);
    if (origin === undefined) return needsHttps(reply);
    // Exactly this origin on every method (rule 4): a missing or null Origin fails, Fetch Metadata is never enough.
    if (!exactOrigin(request, origin)) return refused(reply);
    // Rule 11: every setup POST passes the budget before the code is looked up or any lock taken.
    const admitted = await admitSetup(db, clientIp(request.headers, request.socket.remoteAddress, config.trustProxy));
    if (!admitted.ok) return html(reply.header("retry-after", String(admitted.minutes * 60)), 429, "Too many tries", `<p>Too many setup attempts came from your network. Wait ${admitted.minutes} minute${admitted.minutes === 1 ? "" : "s"} and try again.</p>`);
    const type = (headerOf(request, "content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (type !== "application/x-www-form-urlencoded") return refused(reply);
    const form = new URLSearchParams(bodyOf(request).toString("utf8"));
    const one = (name: string) => {
      const values = form.getAll(name);
      return values.length === 1 ? values[0]! : undefined;
    };
    const code = one("code")?.trim();
    const method = one("method");
    if (code === undefined || method === undefined) return refused(reply);
    const setupId = await liveSetupLink(db, code);
    if (setupId === null) return refused(reply);

    if (method === "token") {
      const principal = await personalTokenPrincipal(deps.authenticator, db, (one("token") ?? "").trim());
      if (principal === null) return refused(reply);
      const result = await bootstrapAdmin(db, { setupId, via: "setup-code", existing: async () => principal.id, create: async () => principal.id });
      return result.ok ? granted(reply, false) : refused(reply);
    }

    if (method === "password") {
      const origin = passwordOrigin(request, true);
      if (origin === undefined) return refused(reply);
      // Passwords as typed (never trimmed); the other fields trimmed.
      const view: SetupView = { code, displayName: (one("displayName") ?? "").trim(), username: (one("username") ?? "").trim() };
      const [password, password2] = [one("password") ?? "", one("password2") ?? ""];
      const username = normalizeUsername(view.username!);
      const errors: Record<string, string> = {};
      if (view.displayName === "" || [...view.displayName!].length > 200) errors.displayName = "Enter a display name of 1 to 200 characters.";
      if (username === null) errors.username = "Use 3 to 64 characters of a-z, 0-9, dot, underscore and hyphen, starting with a letter or digit.";
      const problem = passwordProblem(password, { ...(username ? { username } : {}), displayName: view.displayName!, host: new URL(origin).hostname });
      if (problem !== null) errors.password = problem;
      else if (password !== password2) errors.password2 = "The two passwords are not the same.";
      if (Object.keys(errors).length > 0) return setupPage(request, reply, 422, { ...view, errors });
      let hash: string;
      try {
        hash = await hashPassword(password);
      } catch (error) {
        if (error instanceof ServerBusy) return busy(reply);
        throw error;
      }
      try {
        const result = await bootstrapAdmin(db, { setupId, via: "setup-code", create: (tx) => insertPasswordAccount(tx, { username: username!, displayName: view.displayName!, hash, mustChange: false, temporary: false, actorId: null }, config) });
        if (!result.ok) return refused(reply);
      } catch (error) {
        if (error instanceof AdminError && error.message.includes("username is taken")) return setupPage(request, reply, 422, { ...view, errors: { username: "This username is taken." } });
        if (error instanceof ApiError && error.code === "quota_exceeded") return setupPage(request, reply, 409, { ...view, errors: { alert: `No more accounts can be made: ${error.message}.` } });
        throw error;
      }
      forgetPasswordListing(db);
      return granted(reply, true);
    }

    if (method.startsWith("provider:")) {
      const providerId = method.slice("provider:".length);
      if (broker === undefined || !(await upstream(request)).some((p) => p.id === providerId)) return refused(reply);
      // A form POST may not redirect to the provider (CSP form-action 'self'): this page moves on by itself.
      const started = await broker.startAdminSetup(reply, providerId, setupId, (location) =>
        html(reply, 200, "Continuing to sign in", `<p><a class="button primary" href="${esc(location)}">Continue to sign in</a></p>`, `<meta http-equiv="refresh" content="0; url=${esc(location)}">\n`),
      );
      return started ? reply : refused(reply);
    }
    return refused(reply);
  });

  return {
    useBroker(next) {
      broker = next;
    },
    async providerSignedIn(_request, reply, input) {
      if (broker === undefined) return refused(reply);
      const signIn = broker;
      try {
        const result = await bootstrapAdmin(db, { setupId: input.setupId, via: "setup-code", existing: (tx) => signIn.identityAccountIn(tx, input.providerId, input.identity.subject), create: (tx) => signIn.findOrCreateAccountIn(tx, input.providerId, input.identity, input.ip) });
        return result.ok ? granted(reply, false) : refused(reply);
      } catch (error) {
        if (error instanceof AccountDisabled) return html(reply, 403, "This account is disabled", "<p>This account is disabled on this server, so it cannot become the admin.</p>");
        if (error instanceof SignUpRefused) return html(reply, 403, "This server is not accepting new accounts", "<p>This server cannot make a new account right now, so this sign-in cannot become the admin.</p>");
        throw error;
      }
    },
  };
}

function shell(title: string, body: string, extraHead: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="same-origin">
${extraHead}<title>${esc(title)} · Thoth</title>
<link rel="stylesheet" href="/assets/share/share.css">
</head>
<body>
<header class="bar"><span class="brand">${MARK}<span translate="no">Thoth</span></span><span class="badge">Server admin</span></header>
<main class="invite">
<section class="invite-card" aria-labelledby="setup-title">
<h1 id="setup-title">${esc(title)}</h1>
${body}
</section>
</main>
</body>
</html>
`;
}
