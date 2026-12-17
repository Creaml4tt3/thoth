import type { FastifyReply } from "fastify";
import { HTML_SECURITY_HEADERS, escapeHtml as esc, page } from "./html.ts";

/**
 * ADR-0067 rules 4 and 12: the password pages. Pages with a credential form send `Referrer-Policy: same-origin` (header
 * and meta), so the browser's form POST carries a real `Origin`; their CSP allows posting to this origin and, for the
 * completion redirect of a form POST, the client's redirect origin. Every other page keeps the sign-in pages' headers.
 */

const FORM_STYLE = `form{display:grid;gap:10px;margin:8px 0 0}label{font-weight:600;font-size:14px}
input{width:100%;min-height:48px;padding:10px 14px;border-radius:14px;border:1px solid rgb(60 45 20/.25);background:#fefaf3;color:inherit;font:inherit}
input:focus-visible{outline:2px solid #b64201;outline-offset:2px}
button{min-height:52px;margin-top:8px;padding:12px 24px;border:0;border-radius:999px;background:#e8590c;color:#1f1b14;font:inherit;font-weight:600;cursor:pointer}
button:focus-visible{outline:2px solid #b64201;outline-offset:3px}.error{color:#b42318;font-weight:600}.note{font-size:14px}
@media (prefers-color-scheme:dark){input{background:#0e0c0b;border-color:rgb(255 255 255/.2)}.error{color:#ff8c7a}button{color:#0e0c0b}}`;

/** The headers of a credential form page. `formAction` is the client's redirect origin, or null for page clients. */
export function credentialFormHeaders(formAction: string | null): Record<string, string> {
  return {
    ...HTML_SECURITY_HEADERS,
    "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'${formAction === null ? "" : ` ${formAction}`}; frame-ancestors 'none'; base-uri 'none'`,
    "referrer-policy": "same-origin",
    "cache-control": "no-store",
  };
}

/** Sends a credential form page with its headers. */
export function sendCredentialPage(reply: FastifyReply, status: number, html: string, formAction: string | null): FastifyReply {
  reply.code(status);
  for (const [name, value] of Object.entries(credentialFormHeaders(formAction))) reply.header(name, value);
  reply.header("content-type", "text/html; charset=utf-8");
  return reply.send(html);
}

const credentialPage = (title: string, body: string) => page(title, body, { referrer: "same-origin", style: FORM_STYLE });
const error = (text: string | undefined) => (text === undefined ? "" : `<p class="error" role="alert">${esc(text)}</p>\n`);

/** The sign-in form. `note` is fixed text for page clients (the invite page's "ask the admin"). */
export function passwordFormPage(view: { state: string; error?: string; note?: string | undefined }): string {
  return credentialPage(
    "Sign in to Thoth",
    `${error(view.error)}<form method="post" action="/auth/password"><input type="hidden" name="state" value="${esc(view.state)}">
<label for="username">Username</label><input id="username" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required>
<label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required>
<button type="submit">Sign in</button></form>
${view.note === undefined ? "" : `<p class="note">${esc(view.note)}</p>\n`}<p class="note"><a href="/auth/password/change">Change password</a></p>`,
  );
}

/** Rule 12's change step, after a temporary password. */
export function changeStepPage(view: { state: string; error?: string }): string {
  return credentialPage(
    "Choose a new password",
    `<p>Your password is temporary. Choose a new one: at least 15 characters; a few unrelated words work well.</p>
${error(view.error)}<form method="post" action="/auth/password/change-step"><input type="hidden" name="state" value="${esc(view.state)}">
<label for="password">New password</label><input id="password" name="password" type="password" autocomplete="new-password" minlength="15" required>
<label for="password2">New password again</label><input id="password2" name="password2" type="password" autocomplete="new-password" minlength="15" required>
<button type="submit">Save and continue</button></form>`,
  );
}

/** Rule 8's change page: username, current password and the new one twice; no session needed. */
export function changePasswordPage(view: { csrf: string; error?: string }): string {
  return credentialPage(
    "Change your password",
    `${error(view.error)}<form method="post" action="/auth/password/change"><input type="hidden" name="csrf" value="${esc(view.csrf)}">
<label for="username">Username</label><input id="username" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required>
<label for="current">Current password</label><input id="current" name="current" type="password" autocomplete="current-password" required>
<label for="password">New password</label><input id="password" name="password" type="password" autocomplete="new-password" minlength="15" required>
<label for="password2">New password again</label><input id="password2" name="password2" type="password" autocomplete="new-password" minlength="15" required>
<button type="submit">Change password</button></form>`,
  );
}

/** After the change page: sessions ended, personal access tokens kept (rule 8). */
export function passwordChangedPage(): string {
  return page(
    "Your password is changed",
    `<p role="status">Sign in again on your devices with the new password.</p>
<p>Personal access tokens of this account keep working. Revoke any you no longer use in the app's settings, or ask this server's admin to revoke them on the admin page's Tokens page.</p>`,
  );
}

/** Rule 12, "Starting again". `startAgain` is a built `/auth/authorize` URL while the row exists (desktop and web). */
export function expiredPage(view: { startAgain: string | null; pageClient: boolean }): string {
  const again = view.startAgain === null ? "" : `<a class="button" href="${esc(view.startAgain)}">Start again</a>\n`;
  const back = view.pageClient ? "Go back to the page you came from and sign in again." : "If nothing happens, go back to the app and choose Sign in again.";
  return page("This sign-in expired", `${again}<p>${esc(back)}</p>`);
}

/** A fixed message (too many attempts, busy, needs HTTPS). Never request data. */
export function messagePage(title: string, text: string): string {
  return page(title, `<p>${esc(text)}</p>`);
}
