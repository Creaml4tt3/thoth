import { MARK } from "../mark.ts";
import { escapeHtml as esc } from "../signin/html.ts";
import { LIMIT_GROUPS, readableBytes, type LimitRow, type LimitSource } from "./limits.ts";

/**
 * The server admin page's HTML (ADR-0065 rules 2 to 7): server-rendered forms that work without script, the share pages'
 * stylesheet plus `admin.css`, light and dark by `prefers-color-scheme`. Every interpolated value is escaped. Nothing here
 * takes page titles, text or attachments: admin access gives no way to read workspace content (rule 3).
 */

/** Strict: same-origin styles, fonts, images and the one small script (the token copy button); forms post here only. */
export const ADMIN_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";

export const ADMIN_HEADERS: Readonly<Record<string, string>> = {
  "content-security-policy": ADMIN_CSP,
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex, nofollow",
};

export const SECTIONS = [
  { id: "overview", path: "/admin", label: "Overview" },
  { id: "users", path: "/admin/users", label: "Users" },
  { id: "workspaces", path: "/admin/workspaces", label: "Workspaces" },
  { id: "tokens", path: "/admin/tokens", label: "Tokens" },
  { id: "limits", path: "/admin/limits", label: "Limits" },
  { id: "feedback", path: "/admin/feedback", label: "Feedback" },
  { id: "maintenance", path: "/admin/maintenance", label: "Maintenance" },
  { id: "backup", path: "/admin/backup", label: "Backup" },
] as const;
export type SectionId = (typeof SECTIONS)[number]["id"];

/** A one-time message after a change (Post/Redirect/Get), kept in the admin session row until the next page shows it. */
export interface Flash {
  message: string;
  counts?: [string, number][];
}

export interface Signed {
  name: string;
  csrf: string;
  userId?: string;
}

/** Errors of a form: by field ID (shown under the field and tied to it), or `alert` for the whole page. */
export type Errors = Record<string, string>;

const date = (d: Date | null) => (d === null ? "—" : `<time datetime="${esc(d.toISOString())}">${esc(d.toISOString().slice(0, 16).replace("T", " "))} UTC</time>`);
const csrfField = (csrf: string) => `<input type="hidden" name="csrf" value="${esc(csrf)}">`;

/** ADR-0067 rule 4: a page with a credential form sends `same-origin`, so the browser's form POST carries `Origin`. */
export type Referrer = "no-referrer" | "same-origin";

function shell(input: { title: string; section?: SectionId; signed?: Signed; flash?: Flash | null; errors?: Errors | undefined; body: string; refresh?: string; referrer?: Referrer }): string {
  const { title, section, signed, flash, errors } = input;
  const nav = signed
    ? `<nav class="admin-nav" aria-label="Admin sections"><ul>${SECTIONS.map((s) => `<li><a href="${s.path}"${s.id === section ? ' aria-current="page"' : ""}>${esc(s.label)}</a></li>`).join("")}</ul></nav>`
    : "";
  const who = signed
    ? `<span class="admin-who">${esc(signed.name)}</span><form class="admin-signout" method="post" action="/admin/sign-out">${csrfField(signed.csrf)}<button type="submit" class="button small">Sign out</button></form>`
    : "";
  const flashHtml = flash ? `<p>${esc(flash.message)}</p>${flash.counts ? `<ul>${flash.counts.map(([label, n]) => `<li>${esc(label)}: ${n}</li>`).join("")}</ul>` : ""}` : "";
  const alert = errors?.alert ? `<div class="admin-alert" role="alert"><p>${esc(errors.alert)}</p></div>` : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="${input.referrer ?? "no-referrer"}">
${input.refresh ? `<meta http-equiv="refresh" content="0; url=${esc(input.refresh)}">\n` : ""}<title>${esc(title)} · Thoth server admin</title>
<link rel="stylesheet" href="/assets/share/share.css">
<link rel="stylesheet" href="/assets/share/admin.css">
<script src="/assets/share/admin.js" defer></script>
</head>
<body class="admin">
<a class="skip" href="#main">Skip to content</a>
<header class="bar"><span class="brand">${MARK}<span translate="no">Thoth</span></span><span class="badge">Server admin</span>${who}</header>
<div class="admin-layout${signed ? "" : " admin-solo"}">
${nav}<main id="main" tabindex="-1">
<h1>${esc(title)}</h1>
<div class="admin-flash" role="status">${flashHtml}</div>
${alert}${input.body}
</main>
</div>
</body>
</html>
`;
}

/** A labelled input; its error (and hint) tied to it by `aria-describedby`. */
function field(input: { id: string; name: string; label: string; type?: string; value?: string | undefined; errors?: Errors | undefined; hint?: string; required?: boolean; autocomplete?: string; extra?: string }): string {
  const error = input.errors?.[input.id];
  const described = [error ? `${input.id}-error` : "", input.hint ? `${input.id}-hint` : ""].filter(Boolean).join(" ");
  return `<div class="field"><label for="${esc(input.id)}">${esc(input.label)}</label>
${input.hint ? `<p class="field-hint" id="${esc(input.id)}-hint">${esc(input.hint)}</p>` : ""}<input id="${esc(input.id)}" name="${esc(input.name)}" type="${input.type ?? "text"}"${input.value ? ` value="${esc(input.value)}"` : ""}${input.required ? " required" : ""} autocomplete="${input.autocomplete ?? "off"}" spellcheck="false"${described ? ` aria-describedby="${esc(described)}"` : ""}${error ? ' aria-invalid="true"' : ""}${input.extra ?? ""}>
${error ? `<p class="field-error" id="${esc(input.id)}-error">${esc(error)}</p>` : ""}</div>`;
}

/** A table in its own scrolling box (never the page), named by its caption. */
function table(id: string, caption: string, head: string[], rows: string[][], empty: string): string {
  if (rows.length === 0) return `<h2 id="${id}">${esc(caption)}</h2><p class="admin-empty">${esc(empty)}</p>`;
  return `<h2 id="${id}">${esc(caption)}</h2><div class="table" role="region" aria-labelledby="${id}" tabindex="0"><table>
<thead><tr>${head.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead>
<tbody>${rows.map((r) => `<tr><th scope="row">${r[0]}</th>${r.slice(1).map((c) => `<td>${c}</td>`).join("")}</tr>`).join("\n")}</tbody>
</table></div>`;
}

function pager(path: string, page: number, hasNext: boolean): string {
  if (page === 1 && !hasNext) return "";
  const prev = page > 1 ? `<a href="${path}?page=${page - 1}" rel="prev">Previous page</a>` : "";
  const next = hasNext ? `<a href="${path}?page=${page + 1}" rel="next">Next page</a>` : "";
  return `<nav class="admin-pager" aria-label="Pages"><span>Page ${page}</span>${prev}${next}</nav>`;
}

/** A small form with one button that posts to `action`. */
const action = (path: string, csrf: string, label: string, cls = "button small") => `<form method="post" action="${esc(path)}">${csrfField(csrf)}<button type="submit" class="${cls}">${esc(label)}</button></form>`;

/** "Delete…": a disclosure with the name to type (rule 7). Open when its field has an error. */
function deleteForm(path: string, csrf: string, id: string, name: string, errors: Errors | undefined, what: string): string {
  const open = errors?.[id] ? " open" : "";
  return `<details class="admin-danger"${open}><summary>Delete…</summary><form method="post" action="${esc(path)}">${csrfField(csrf)}
${field({ id, name: "confirm", label: `Type “${name}” to delete this ${what}`, errors, required: true })}
<button type="submit" class="button small danger">Delete ${esc(what)}</button></form></details>`;
}

// ------------------------------------------------------------------ sign-in

export interface SignInChoices {
  providers: { id: string; name: string }[];
  csrf: string;
  errors?: Errors;
}

/** The providers and the token form; `next` is where a token sign-in comes back to (only the backup page asks). */
function signInChoices(input: SignInChoices, next?: string): string {
  const buttons = input.providers.length === 0 ? "" : `<div class="invite-actions">${input.providers.map((p) => `<a class="button primary" href="/admin/sign-in?provider=${esc(encodeURIComponent(p.id))}">Sign in with ${esc(p.name)}</a>`).join("")}</div>
<p class="invite-note">Or paste a personal access token:</p>`;
  return `${buttons}<form method="post" action="/admin/sign-in">${csrfField(input.csrf)}${next ? `<input type="hidden" name="next" value="${esc(next)}">` : ""}
${field({ id: "token", name: "token", label: "Personal access token", type: "password", errors: input.errors, required: true, hint: "Make one with node src/cli.ts create-token. It is checked once and never stored." })}
<button type="submit" class="button${input.providers.length === 0 ? " primary" : ""}">Sign in</button></form>`;
}

export function signInPage(input: SignInChoices): string {
  return shell({
    title: "Sign in to the server admin",
    errors: input.errors?.alert ? { alert: input.errors.alert } : {},
    body: `<section class="invite-card admin-signin" aria-label="Sign in">
<p class="invite-lede">Only server admins can open these pages.</p>
${signInChoices(input)}
</section>`,
  });
}

export const messagePage = (title: string, text: string) => shell({ title, body: `<section class="invite-card admin-signin"><p>${esc(text)}</p><p><a href="/admin">Back to the admin sign-in</a></p></section>` });

/** After a sign-in through the broker: the cookie is SameSite=Strict, so the browser follows a same-site refresh, not a cross-site redirect. */
export const signedInPage = () => shell({ title: "Signed in", refresh: "/admin", body: `<p><a href="/admin">Continue to the server admin</a></p>` });

// ------------------------------------------------------------------ overview

export interface Overview {
  version: string;
  database: "postgres" | "pglite";
  accounts: number;
  disabledAccounts: number;
  admins: number;
  workspaces: number;
  deletedWorkspaces: number;
  attachmentBytes: number;
  providers: string[];
  trial: boolean;
}

export function overviewPage(signed: Signed, flash: Flash | null, o: Overview): string {
  const stat = (label: string, value: string) => `<div><dt>${esc(label)}</dt><dd>${value}</dd></div>`;
  return shell({
    title: "Overview",
    section: "overview",
    signed,
    flash,
    body: `<dl class="admin-stats">
${stat("Server version", esc(o.version))}
${stat("Database", o.database === "pglite" ? "PGlite" : "PostgreSQL")}
${stat("Profile", o.trial ? "Trial" : "Default")}
${stat("Accounts", `${o.accounts}<span class="admin-sub">${o.admins} admin${o.admins === 1 ? "" : "s"}, ${o.disabledAccounts} disabled</span>`)}
${stat("Workspaces", `${o.workspaces}<span class="admin-sub">${o.deletedWorkspaces} deleted, can be restored</span>`)}
${stat("Stored attachments", esc(readableBytes(o.attachmentBytes)))}
${stat("Sign-in providers", o.providers.length === 0 ? "None (personal access tokens only)" : esc(o.providers.join(", ")))}
</dl>`,
  });
}

// ------------------------------------------------------------------ users

export interface UserRow {
  id: string;
  name: string;
  username: string | null;
  /** Live personal access tokens: a password reset leaves them working (ADR-0067 rule 9). */
  tokens: number;
  email: string | null;
  createdAt: Date;
  admin: boolean;
  disabled: boolean;
}

/** A temporary password, shown once in the answer to the POST that made it (ADR-0067 rules 7 and 9). */
export interface ShownPassword {
  kind: "created" | "reset";
  name: string;
  username: string;
  password: string;
  tokens: number;
}

/** Rule 9: said before and after a reset. */
const tokensKeepWorking = (n: number) => `Personal access tokens of this account keep working (${n} active); revoke them on the <a href="/admin/tokens">Tokens page</a>.`;

function shownPassword(shown: ShownPassword): string {
  return `<section class="admin-created" aria-labelledby="created-title"><h2 id="created-title">${shown.kind === "created" ? "Temporary password" : "New temporary password"} for ${esc(shown.username)}</h2>
<p>Give it to ${esc(shown.name)}. It is shown only this once. It works for 72 hours, and the first sign-in asks for a new password.</p>${shown.kind === "reset" ? `\n<p class="admin-warning" role="note">${tokensKeepWorking(shown.tokens)}</p>` : ""}
<div class="admin-copy"><label class="visually-hidden" for="new-password">Temporary password</label><input id="new-password" type="text" readonly value="${esc(shown.password)}" spellcheck="false" autocomplete="off">
<button type="button" class="button small" data-copy="new-password" data-copied="The temporary password is copied to the clipboard." hidden>Copy</button></div><p class="visually-hidden" role="status" id="copy-status"></p></section>`;
}

/** Rule 10: the page resets only accounts that are not admins; the reset re-checks that when it runs. */
function resetForm(u: UserRow, csrf: string): string {
  return `<details class="admin-danger"><summary>Reset password…</summary><form method="post" action="/admin/users/${esc(u.id)}/reset-password">${csrfField(csrf)}
<p class="field-hint">A new temporary password for ${esc(u.username ?? "")}. Its sign-in sessions end. ${tokensKeepWorking(u.tokens)}</p>
<button type="submit" class="button small danger">Reset password</button></form></details>`;
}

/**
 * The users section. With `password` (password sign-in on, served over a transport rule 4 allows), the create form has a
 * username field and non-admin password accounts a reset form; the page then sends `same-origin`.
 */
export function usersPage(signed: Signed & { userId: string }, flash: Flash | null, input: { users: UserRow[]; page: number; hasNext: boolean; password?: boolean; shown?: ShownPassword; errors?: Errors; values?: Record<string, string> }): string {
  const { csrf } = signed;
  const rows = input.users.map((u) => {
    const self = u.id === signed.userId;
    const actions = [
      u.disabled ? action(`/admin/users/${u.id}/enable`, csrf, "Enable") : self ? "" : action(`/admin/users/${u.id}/disable`, csrf, "Disable"),
      u.admin ? action(`/admin/users/${u.id}/remove-admin`, csrf, "Remove admin") : action(`/admin/users/${u.id}/grant-admin`, csrf, "Make admin"),
      input.password && u.username !== null && !u.admin ? resetForm(u, csrf) : "",
      self ? "" : deleteForm(`/admin/users/${u.id}/delete`, csrf, `delete-${u.id}`, u.name, input.errors, "user"),
    ].join("");
    return [`${esc(u.name)}${self ? ' <span class="admin-tag">you</span>' : ""}<span class="admin-id">${esc(u.id)}</span>${u.username === null ? "" : `<span class="admin-id">username ${esc(u.username)}</span>`}`, u.email ? esc(u.email) : "—", date(u.createdAt), u.admin ? "Admin" : "—", u.disabled ? '<span class="admin-tag warn">Disabled</span>' : "Active", `<div class="admin-actions">${actions}</div>`];
  });
  const v = input.values ?? {};
  return shell({
    title: "Users",
    section: "users",
    signed,
    flash,
    errors: input.errors,
    ...(input.password ? { referrer: "same-origin" as const } : {}),
    body: `${input.shown ? shownPassword(input.shown) : ""}${table("users-list", "Accounts", ["Name", "Email", "Created", "Server admin", "Status", "Actions"], rows, "No accounts yet.")}
${pager("/admin/users", input.page, input.hasNext)}
<h2 id="create-user">Create a user</h2>
<form class="admin-form" method="post" action="/admin/users" aria-labelledby="create-user">${csrfField(csrf)}
${field({ id: "user-name", name: "name", label: "Display name", value: v.name, errors: input.errors, required: true })}
${field({ id: "user-email", name: "email", label: "Email (optional)", type: "email", value: v.email, errors: input.errors })}
${input.password ? field({ id: "user-username", name: "username", label: "Username (optional)", value: v.username, errors: input.errors, hint: "For signing in with a username and password: 3 to 64 characters of a-z, 0-9, dot, underscore and hyphen. The server makes a temporary password for you to give to the user." }) : ""}
<button type="submit" class="button primary">Create user</button></form>`,
  });
}

// ------------------------------------------------------------------ workspaces

export interface WorkspaceRow {
  id: string;
  name: string;
  members: number;
  pages: number;
  createdAt: Date;
}
export interface DeletedWorkspaceRow extends WorkspaceRow {
  deletedAt: Date;
  restorableUntil: Date;
}

export function workspacesPage(signed: Signed, flash: Flash | null, input: { live: WorkspaceRow[]; deleted: DeletedWorkspaceRow[]; page: number; hasNext: boolean; errors?: Errors; values?: Record<string, string> }): string {
  const { csrf } = signed;
  const name = (w: WorkspaceRow) => `${esc(w.name)}<span class="admin-id">${esc(w.id)}</span>`;
  const live = input.live.map((w) => [name(w), String(w.members), String(w.pages), date(w.createdAt), deleteForm(`/admin/workspaces/${w.id}/delete`, csrf, `delete-${w.id}`, w.name, input.errors, "workspace")]);
  const deleted = input.deleted.map((w) => [name(w), String(w.members), String(w.pages), date(w.deletedAt), date(w.restorableUntil), action(`/admin/workspaces/${w.id}/restore`, csrf, "Restore")]);
  const v = input.values ?? {};
  return shell({
    title: "Workspaces",
    section: "workspaces",
    signed,
    flash,
    errors: input.errors,
    body: `${table("workspaces-list", "Workspaces", ["Name", "Members", "Pages", "Created", "Actions"], live, "No workspaces yet.")}
${pager("/admin/workspaces", input.page, input.hasNext)}
${table("deleted-list", "Deleted workspaces", ["Name", "Members", "Pages", "Deleted", "Can be restored until", "Actions"], deleted, "No deleted workspaces can be restored.")}
<h2 id="create-workspace">Create a workspace</h2>
<form class="admin-form" method="post" action="/admin/workspaces" aria-labelledby="create-workspace">${csrfField(csrf)}
${field({ id: "workspace-name", name: "name", label: "Name", value: v.name, errors: input.errors, required: true })}
${field({ id: "workspace-owner", name: "owner", label: "Owner's user ID", value: v.owner, errors: input.errors, required: true, hint: "From the Users section, for example usr_…" })}
<button type="submit" class="button primary">Create workspace</button></form>`,
  });
}

// ------------------------------------------------------------------ tokens

export interface TokenRow {
  id: string;
  label: string | null;
  ownerId: string;
  ownerName: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  expiresAt: Date | null;
}

/** ADR-0065 rule 3: a token made for another account reads everything that account can. Said before and after. */
const OTHERS_TOKEN = "A token works as its owner: it can read and change every workspace and page that account can. Create one for another account only when its owner asks, and give it only to them. The audit log records you as the creator.";

export function tokensPage(signed: Signed, flash: Flash | null, input: { tokens: TokenRow[]; page: number; hasNext: boolean; created?: { token: string; tokenId: string; ownerId: string }; errors?: Errors; values?: Record<string, string> }): string {
  const { csrf } = signed;
  const forOther = input.created !== undefined && input.created.ownerId !== signed.userId;
  const rows = input.tokens.map((t) => [esc(t.id), t.label ? esc(t.label) : "—", `${esc(t.ownerName)}<span class="admin-id">${esc(t.ownerId)}</span>`, date(t.createdAt), date(t.lastUsedAt), t.expiresAt ? date(t.expiresAt) : "Never", action(`/admin/tokens/${t.id}/revoke`, csrf, "Revoke", "button small danger")]);
  // Shown once, in the answer to the POST that made it; never stored, redirected or shown again (ADR-0065 rule 6.4).
  const created = input.created
    ? `<section class="admin-created" aria-labelledby="created-title"><h2 id="created-title">New token ${esc(input.created.tokenId)}</h2>
<p>Copy it now. It is shown only this once and cannot be shown again.</p>${forOther ? `\n<p class="admin-warning" role="note"><strong>This token belongs to account ${esc(input.created!.ownerId)}.</strong> ${OTHERS_TOKEN}</p>` : ""}
<div class="admin-copy"><label class="visually-hidden" for="new-token">New personal access token</label><input id="new-token" type="text" readonly value="${esc(input.created.token)}" spellcheck="false" autocomplete="off">
<button type="button" class="button small" data-copy="new-token" hidden>Copy</button></div><p class="visually-hidden" role="status" id="copy-status"></p></section>`
    : "";
  const v = input.values ?? {};
  return shell({
    title: "Tokens",
    section: "tokens",
    signed,
    flash,
    errors: input.errors,
    body: `${created}${table("tokens-list", "Personal access tokens", ["ID", "Label", "Owner", "Created", "Last used", "Expires", "Actions"], rows, "No live personal access tokens.")}
${pager("/admin/tokens", input.page, input.hasNext)}
<h2 id="create-token">Create a token</h2>
<p class="admin-warning" role="note" id="token-warning">${OTHERS_TOKEN}</p>
<form class="admin-form" method="post" action="/admin/tokens" aria-labelledby="create-token" aria-describedby="token-warning">${csrfField(csrf)}
${field({ id: "token-user", name: "user", label: "Owner's user ID", value: v.user, errors: input.errors, required: true })}
${field({ id: "token-label", name: "label", label: "Label (optional)", value: v.label, errors: input.errors })}
${field({ id: "token-days", name: "days", label: "Expires after days (optional)", type: "text", value: v.days, errors: input.errors, hint: "1 to 3650; empty for no expiry.", extra: ' inputmode="numeric"' })}
<button type="submit" class="button primary">Create token</button></form>`,
  });
}

// ------------------------------------------------------------------ limits

const SOURCE_LABEL: Record<LimitSource, string> = { saved: "Saved here", env: "Environment", trial: "Trial profile", none: "Server default" };

export function limitsPage(signed: Signed, flash: Flash | null, input: { rows: LimitRow[]; errors?: Errors; values?: Record<string, string> }): string {
  const { csrf } = signed;
  const groups = LIMIT_GROUPS.map((group) => {
    const id = `group-${group.toLowerCase().replace(/[^a-z]+/g, "-")}`;
    const rows = input.rows.filter((r) => r.group === group).map((r) => {
      const fieldId = `limit-${r.key}`;
      const error = input.errors?.[fieldId];
      const described = error ? ` aria-describedby="${fieldId}-error" aria-invalid="true"` : "";
      const entered = input.values?.[r.key] ?? (r.source === "saved" ? r.value : "");
      const control = r.isSwitch
        ? `<select id="${fieldId}" name="value"${described}>${["on", "off"].map((o) => `<option value="${o}"${o === (input.values?.[r.key] ?? r.value) ? " selected" : ""}>${o === "on" ? "On" : "Off"}</option>`).join("")}</select>`
        : `<input id="${fieldId}" name="value" type="text" value="${esc(entered)}" placeholder="${r.group === "Sizes" ? "bytes" : r.key === "RATE_LIMIT_WINDOW_SECONDS" ? "seconds" : "number or unlimited"}" spellcheck="false" autocomplete="off"${described}>`;
      const value = r.isSwitch ? (r.value === "on" ? "On" : "Off") : r.value === "unlimited" ? "Unlimited" : `${esc(r.value)}${r.bytes ? ` <span class="admin-sub">${esc(readableBytes(Number(r.value)))}</span>` : ""}`;
      const change = `<form class="admin-inline" method="post" action="/admin/limits/${r.key}">${csrfField(csrf)}<label class="visually-hidden" for="${fieldId}">New value for ${esc(r.label)}</label>${control}<button type="submit" class="button small">Save</button></form>${error ? `<p class="field-error" id="${fieldId}-error">${esc(error)}</p>` : ""}${r.source === "saved" ? action(`/admin/limits/${r.key}/reset`, csrf, "Reset") : ""}`;
      return [`${esc(r.label)}<code class="admin-id">${r.key}</code>`, value, `<span class="source source-${r.source}">${SOURCE_LABEL[r.source]}</span>`, change];
    });
    return table(id, group, ["Setting", "Value", "From", "Change"], rows, "");
  });
  return shell({
    title: "Limits",
    section: "limits",
    signed,
    flash,
    errors: input.errors?.alert ? { alert: input.errors.alert } : {},
    body: `<p class="admin-lede">A value saved here wins over the environment, which wins over the trial profile. Changes apply at once, and on other instances of this server within 30 seconds. Reset removes the saved value. Quotas and rate limits take a whole number or <code>unlimited</code>.</p>
${groups.join("\n")}`,
  });
}

// ------------------------------------------------------------------ feedback

export interface FeedbackItem {
  id: string;
  createdAt: Date;
  kind: string;
  message: string;
  email: string | null;
  accountId: string | null;
  context: Record<string, string> | null;
  logLines: number;
}

export function feedbackPage(signed: Signed, flash: Flash | null, items: FeedbackItem[]): string {
  const list = items.length === 0
    ? '<p class="admin-empty">No feedback yet.</p>'
    : `<ol class="admin-feedback">${items.map((f) => {
      const context = f.context ? Object.entries(f.context).map(([k, v]) => `${esc(k)}: ${esc(String(v))}`).join(" · ") : "";
      return `<li><article aria-labelledby="fb-${esc(f.id)}"><h2 id="fb-${esc(f.id)}"><span class="admin-tag">${esc(f.kind)}</span> ${date(f.createdAt)}</h2>
<p class="raw">${esc(f.message)}</p>
<p class="admin-sub">${f.email ? `Reply to ${esc(f.email)} · ` : ""}${f.accountId ? `Account ${esc(f.accountId)}` : "No account"}${context ? ` · ${context}` : ""}${f.logLines > 0 ? ` · app log of ${f.logLines} lines` : ""}</p></article></li>`;
    }).join("\n")}</ol>`;
  return shell({ title: "Feedback", section: "feedback", signed, flash, body: `<p class="admin-lede">The latest messages, newest first. Feedback is deleted 90 days after it arrives.</p>\n${list}` });
}

// ------------------------------------------------------------------ maintenance

export function maintenancePage(signed: Signed, flash: Flash | null): string {
  return shell({
    title: "Maintenance",
    section: "maintenance",
    signed,
    flash,
    body: `<p class="admin-lede">Runs the server's periodic tasks now: purges workspaces deleted more than 30 days ago and old Trash, deletes inactive accounts when that limit is set, prunes old revisions, and removes expired sign-in, rate-limit and feedback rows. It is safe to run at any time.</p>
<form method="post" action="/admin/maintenance">${csrfField(signed.csrf)}<button type="submit" class="button primary">Run maintenance</button></form>`,
  });
}

// ------------------------------------------------------------------ backup

/**
 * Rule 17. PGlite: one file to download, after a fresh sign-in (`signIn` set when the admin session is older than
 * 5 minutes). PostgreSQL: the server image has no pg_dump, so the page shows the commands to run instead.
 */
export function backupPage(signed: Signed, flash: Flash | null, input: { database: "postgres" | "pglite"; blobDir: string | undefined; signIn?: SignInChoices }): string {
  const docs = `Restoring is not done from this page: see <code>docs/deploy/self-host.md</code>, Backups.`;
  // Single-quoted for the shell, whatever the folder's name holds.
  const blobs = input.blobDir === undefined ? "" : `\ntar -C ${esc(`'${input.blobDir.replaceAll("'", `'\\''`)}'`)} -czf thoth-attachments.tar.gz .`;
  const body = input.database === "postgres"
    ? `<p class="admin-lede">This server uses PostgreSQL. The server image has no <code>pg_dump</code>, so back it up from outside the server.</p>
<p><strong>With the published <code>compose.yaml</code>:</strong> use the recipe in the guide (<code>docs/deploy/self-host.md</code>, Backups). It runs <code>pg_dump</code> in the database's own container.</p>
<p>Otherwise, from a machine with the PostgreSQL client tools and the server's direct database URL${input.blobDir === undefined ? "" : ", then copy the attachments folder on the server's host"}:</p>
<pre><code>pg_dump --format=custom --file=thoth.dump "$DATABASE_URL"${blobs}</code></pre>
<p>A managed database's own backups work too. ${docs}</p>`
    : `<p class="admin-lede">Downloads the whole server as one file: the database and${input.blobDir === undefined ? "" : " every attachment"}. It holds every workspace's pages, so keep it as safe as the server. While the database part is written, changes on the server wait a few seconds. The server holds the database in memory until the download ends, so it needs free memory about twice the size of its data folder; one backup runs at a time. Each download is recorded in the audit log. ${docs}</p>
${input.signIn
  ? `<section aria-labelledby="reauth-title"><h2 id="reauth-title">Sign in again to download</h2>
<p>Your admin session is more than 5 minutes old. Sign in again to download a backup${input.signIn.providers.length > 0 ? "; after signing in with a provider, open Backup again" : ""}.</p>
${signInChoices(input.signIn, "/admin/backup")}</section>`
  : `<form method="post" action="/admin/backup">${csrfField(signed.csrf)}<button type="submit" class="button primary">Download backup</button></form>`}`;
  return shell({ title: "Backup", section: "backup", signed, flash, body });
}

export function notFoundPage(): string {
  return shell({ title: "Not found", body: '<p>There is no admin page at this address. <a href="/admin">Go to the server admin</a>.</p>' });
}
