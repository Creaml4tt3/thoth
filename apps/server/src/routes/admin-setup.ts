import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { grantAdminWithSetupLink, liveSetupLink } from "../admin.ts";
import type { Deps } from "../deps.ts";
import { adminTransportAllowed, bodyOf, headerOf, sameOrigin } from "../http.ts";
import { INVITE_HEADERS } from "../invite/html.ts";
import { MARK } from "../mark.ts";
import { escapeHtml as esc } from "../signin/html.ts";
import type { SignInBroker } from "../signin/routes.ts";

const FORM_LIMIT = 4096;

export interface AdminSetupPages {
  /** The sign-in broker, once it is registered (absent on a server without sign-in providers). */
  useBroker(broker: SignInBroker | undefined): void;
  /** The broker's callback for a sign-in started here: make that account the admin. */
  signedIn(request: FastifyRequest, reply: FastifyReply, account: { userId: string; setupId: string }): Promise<FastifyReply>;
}

/**
 * ADR-0065 rules 4 and 5: the one-time setup link a server writes to its log while it has no admin. Registered only with
 * the admin page (on unless `ADMIN_PAGE=off`); otherwise these addresses are 404 like any unknown route.
 *
 * - `GET /admin/setup/<token>`: "Sign in with …" (when the broker has providers) and a form to paste a personal access token.
 * - `GET /admin/setup/<token>/sign-in?provider=<id>`: starts a sign-in through the broker that comes back here.
 * - `POST /admin/setup`: the setup token and a personal access token, from this origin. The setup token is the form's
 *   CSRF value: a page on another site cannot know it. The pasted token is never stored or logged.
 *
 * Every failure is the same 404 page.
 */
export function registerAdminSetupPages(app: FastifyInstance, deps: Deps): AdminSetupPages {
  const { db, config } = deps;
  let broker: SignInBroker | undefined;

  function html(reply: FastifyReply, status: number, title: string, body: string): FastifyReply {
    reply.code(status);
    for (const [name, value] of Object.entries(INVITE_HEADERS)) reply.header(name, value);
    return reply.header("content-type", "text/html; charset=utf-8").send(shell(title, body));
  }
  const notFound = (reply: FastifyReply) => html(reply, 404, "This setup link is not available", "<p>The link may be mistyped, may have expired or been used, or this server already has an admin. Restart the server for a new link, or use <code>node src/cli.ts make-admin</code>.</p>");
  /** ADR-0065 rule 5, as on the admin page: https, or plain http on this machine only. */
  const needsHttps = (request: FastifyRequest, reply: FastifyReply) =>
    adminTransportAllowed(request, config)
      ? null
      : html(reply, 403, "The setup page needs HTTPS here", "<p>Open the setup link over HTTPS (set PUBLIC_URL to the https address, or TRUST_PROXY=true behind your TLS proxy), or from this machine at http://127.0.0.1.</p>");
  const granted = (reply: FastifyReply) => html(reply, 200, "You are now this server's admin", '<p class="invite-lede" role="status">This account is the server admin. The setup link no longer works.</p>');

  app.get<{ Params: { token: string } }>("/admin/setup/:token", async (request, reply) => {
    const refused = needsHttps(request, reply);
    if (refused) return refused;
    if ((await liveSetupLink(db, request.params.token)) === null) return notFound(reply);
    const token = esc(request.params.token);
    const providers = broker?.providers ?? [];
    const signIn = providers.length === 0 ? "" : `<div class="invite-actions">${providers.map((p) => `<a class="button primary" href="/admin/setup/${esc(encodeURIComponent(request.params.token))}/sign-in?provider=${esc(encodeURIComponent(p.id))}">Sign in with ${esc(p.name)}</a>`).join("")}</div>
<p class="invite-note">Or paste a personal access token (from <code>node src/cli.ts create-token</code>):</p>
`;
    return html(reply, 200, "Set up this server's admin", `<p class="invite-lede">The account you use here becomes this server's admin. This link works once and for an hour.</p>
${signIn}<form method="post" action="/admin/setup"><input type="hidden" name="setup" value="${token}">
<p><label for="token">Personal access token</label></p>
<p><input id="token" name="token" type="password" autocomplete="off" spellcheck="false" required></p>
<button type="submit" class="button${providers.length === 0 ? " primary" : ""}">Make this account the admin</button></form>`);
  });

  app.get<{ Params: { token: string }; Querystring: Record<string, string | string[] | undefined> }>("/admin/setup/:token/sign-in", async (request, reply) => {
    const refused = needsHttps(request, reply);
    if (refused) return refused;
    const provider = request.query.provider;
    if (broker === undefined || typeof provider !== "string") return notFound(reply);
    const setupId = await liveSetupLink(db, request.params.token);
    if (setupId === null || !(await broker.startAdminSetup(reply, provider, setupId))) return notFound(reply);
    return reply;
  });

  app.post("/admin/setup", async (request, reply) => {
    const refused = needsHttps(request, reply);
    if (refused) return refused;
    if (!sameOrigin(request, config)) return notFound(reply);
    const type = (headerOf(request, "content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    const body = bodyOf(request);
    if (type !== "application/x-www-form-urlencoded" || body.length > FORM_LIMIT) return notFound(reply);
    const form = new URLSearchParams(body.toString("utf8"));
    const [setup, token] = [form.getAll("setup"), form.getAll("token")];
    if (setup.length !== 1 || token.length !== 1) return notFound(reply);
    const setupId = await liveSetupLink(db, setup[0]!);
    if (setupId === null) return notFound(reply);
    // The same lookup as an API request with this token (live, unrevoked, unexpired).
    const principal = await deps.authenticator.authenticate({ headers: { authorization: `Bearer ${token[0]!.trim()}` } });
    if (principal === null || !(await grantAdminWithSetupLink(db, setupId, principal.id))) return notFound(reply);
    return granted(reply);
  });

  return {
    useBroker(next) {
      broker = next;
    },
    async signedIn(_request, reply, account) {
      return (await grantAdminWithSetupLink(db, account.setupId, account.userId)) ? granted(reply) : notFound(reply);
    },
  };
}

function shell(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>${esc(title)} · Thoth</title>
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
