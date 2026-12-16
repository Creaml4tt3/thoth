import type { Readable } from "node:stream";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { DELETED_WORKSPACE_RESTORE_DAYS } from "@thoth/workspace-protocol";
import { AdminError, createUser, createWorkspaceIn, makeAdmin, removeAdmin, revokeToken, setDisabled, storeToken } from "../admin.ts";
import { ADMIN_HEADERS, backupPage, type Referrer, type ShownPassword, feedbackPage, limitsPage, maintenancePage, messagePage, notFoundPage, overviewPage, signInPage, signedInPage, tokensPage, usersPage, workspacesPage, type Errors, type Flash } from "../admin-page/html.ts";
import { limitRows } from "../admin-page/limits.ts";
import { generateToken } from "../auth.ts";
import { BackupBusy, BackupError, startBackup } from "../backup.ts";
import { ConfigError, STORED_SETTINGS, type StoredSetting } from "../config.ts";
import { isPglite } from "../db.ts";
import type { Deps } from "../deps.ts";
import { ApiError } from "../errors.ts";
import { listFeedback } from "../feedback.ts";
import { adminTransportAllowed, audit, bodyOf, headerOf, httpsRequest, sameOrigin } from "../http.ts";
import { deleteAccount, runMaintenance } from "../maintenance.ts";
import { RESTORABLE_OR_LIVE } from "../quota.ts";
import type { SignInBroker } from "../signin/routes.ts";
import { cookieValue } from "../signin/routes.ts";
import { randomSecret, safeEqual, sha256Hex } from "../signin/secrets.ts";
import { markDeleted, workspaceName } from "../workspaces.ts";
import { createPasswordAccount, resetPassword } from "../password-accounts.ts";
import { normalizeUsername, ServerBusy } from "../password.ts";
import { brokerOrigin, passwordTransportOk } from "../signin/origin.ts";
import pkg from "../../package.json" with { type: "json" };

/** ADR-0065 rule 5: the admin page's own session lasts an hour. */
export const ADMIN_SESSION_TTL_SECONDS = 3600;
const FORM_LIMIT = 16_384;
const PAGE_SIZE = 50;
const DAY_MS = 86_400_000;
/** ADR-0065 rule 17: a backup holds every workspace, so it needs an admin session at most 5 minutes old. */
const BACKUP_FRESH_SECONDS = 300;

/** Every form's CSRF value: derived from the session cookie, so only the browser holding the cookie can know it. */
export const adminCsrfFor = (secret: string) => sha256Hex(`thoth-admin-csrf\n${secret}`);

export interface AdminPages {
  /** The sign-in broker, once it is registered (absent on a server without sign-in providers). */
  useBroker(broker: SignInBroker | undefined): void;
  /** The broker's callback for a sign-in started here: an admin session for a server admin, 403 for anyone else. */
  signedIn(request: FastifyRequest, reply: FastifyReply, account: { userId: string; credentialVersion?: number }): Promise<FastifyReply>;
}

interface Session {
  value: string;
  userId: string;
  name: string;
  csrf: string;
  flash: Flash | null;
  /** Opened within BACKUP_FRESH_SECONDS: rule 17 asks for a fresh sign-in before a backup. */
  fresh: boolean;
}

/** A refusal from a form, re-rendered on the same section with the field (or the page) it is about. */
class FormError extends Error {
  readonly field: string;
  readonly status: number;
  constructor(field: string, message: string, status = 422) {
    super(message);
    this.field = field;
    this.status = status;
  }
}

/**
 * ADR-0065 rules 2 to 7 and 17: the server admin page at `/admin`. Registered unless `ADMIN_PAGE=off`; then every
 * address under `/admin` is the plain 404 of an unknown route.
 *
 * Signing in: through the broker (client `thoth-admin`, no code, session or token issued) or by pasting a personal access
 * token (looked up like an API request, never stored or logged). A server admin who is not disabled gets an admin
 * session: a random 256-bit cookie value (only its SHA-256 is stored), HttpOnly, SameSite=Strict, Path=/admin, Secure on
 * an https server, for an hour. Every request re-checks the session row, the admin flag and `disabled_at`.
 *
 * Every POST comes from this origin and carries the CSRF value derived from the session; anything else is 403 with
 * nothing changed. Changes answer 303 to their section with a one-time message (Post/Redirect/Get); refusals re-render
 * the form with the reason. Every change is an audit event with the admin as its actor. No page content is ever read.
 */
export function registerAdminPages(app: FastifyInstance, deps: Deps): AdminPages {
  const { db, config, settings } = deps;
  let broker: SignInBroker | undefined;
  const secureFor = (request: FastifyRequest) => httpsRequest(request, config);
  // `__Host-` needs Path=/; these cookies stay on /admin, so `__Secure-` is the strongest prefix they can have.
  const nameFor = (request: FastifyRequest, base: string) => (secureFor(request) ? `__Secure-${base}` : base);
  const cookieOf = (request: FastifyRequest, base: string, value: string, maxAge: number) =>
    `${nameFor(request, base)}=${value}; Max-Age=${maxAge}; Path=/admin; HttpOnly; SameSite=Strict${secureFor(request) ? "; Secure" : ""}`;
  const cookie = (request: FastifyRequest, value: string, maxAge: number) => cookieOf(request, "thoth_admin", value, maxAge);
  /** ADR-0065 rule 5: plain http only on loopback. Elsewhere, no admin cookie goes out without Secure. */
  const cookiesAllowed = (request: FastifyRequest) => adminTransportAllowed(request, config);
  const needsHttps = (reply: FastifyReply) =>
    html(reply, 403, messagePage("The admin page needs HTTPS here", "Open it over HTTPS (set PUBLIC_URL to the https address, or TRUST_PROXY=true behind your TLS proxy), or from this machine at http://127.0.0.1."));
  /** Before a session: the sign-in form's CSRF value comes from this cookie (double submit), so a token form posted from elsewhere fails. */
  const PRE = "thoth_admin_signin";
  const formOptions = { bodyLimit: FORM_LIMIT };

  function html(reply: FastifyReply, status: number, body: string, referrer: Referrer = "no-referrer"): FastifyReply {
    reply.code(status);
    for (const [name, value] of Object.entries(ADMIN_HEADERS)) reply.header(name, value);
    return reply.header("referrer-policy", referrer).header("content-type", "text/html; charset=utf-8").send(body);
  }
  const forbidden = (reply: FastifyReply) => html(reply, 403, messagePage("This request was refused", "The form was stale or did not come from this page. Go back, reload the page and try again."));
  const see = (reply: FastifyReply, path: string) => reply.code(303).header("location", path).send();
  /** What the broker serves at this request's origin, `password` included (ADR-0067 rule 3). */
  const providers = async (request: FastifyRequest) => (await broker?.served(request))?.providers ?? [];
  /**
   * ADR-0067 rule 4: the users page offers password forms only with password sign-in on, at a broker origin, over a
   * transport that keeps the password off plain HTTP on a network; their POSTs also need an `Origin` equal to that origin
   * (`exactOrigin`, never Fetch Metadata).
   */
  const passwordForms = (request: FastifyRequest, post: boolean) => {
    const origin = config.passwordSignIn ? brokerOrigin(request, config) : undefined;
    return origin !== undefined && passwordTransportOk(request, config, origin, post);
  };

  // ------------------------------------------------------------------ sessions

  async function sessionOf(request: FastifyRequest): Promise<Session | null> {
    const value = cookieValue(headerOf(request, "cookie"), nameFor(request, "thoth_admin"));
    if (value === undefined) return null;
    const { rows } = await db.query<{ user_id: string; display_name: string; flash: string | null; fresh: boolean }>(
      `SELECT s.user_id, u.display_name, s.flash, s.created_at > now() - make_interval(secs => $2) AS fresh FROM admin_sessions s JOIN users u ON u.id = s.user_id
        WHERE s.session_hash = $1 AND s.expires_at > now() AND u.is_server_admin AND u.disabled_at IS NULL AND u.deleted_at IS NULL`,
      [sha256Hex(value), BACKUP_FRESH_SECONDS],
    );
    const row = rows[0];
    if (!row) return null;
    let flash: Flash | null = null;
    if (row.flash !== null) {
      try {
        flash = JSON.parse(row.flash) as Flash;
      } catch {
        flash = null;
      }
    }
    return { value, userId: row.user_id, name: row.display_name, csrf: adminCsrfFor(value), flash, fresh: row.fresh };
  }

  /** A server admin who is not disabled gets a session; anyone else the 403 page and nothing stored. */
  async function openSession(request: FastifyRequest, reply: FastifyReply, userId: string, via: "token" | "provider" | "password", done: () => FastifyReply, credentialVersion?: number): Promise<FastifyReply> {
    if (!cookiesAllowed(request)) return needsHttps(reply);
    const value = randomSecret();
    const opened = await db.tx(async (tx) => {
      // ADR-0067 rule 13: a password sign-in's verified version, compared under the account row lock a reset takes.
      if (credentialVersion !== undefined) {
        await tx.query("SELECT 1 FROM users WHERE id = $1 FOR SHARE", [userId]);
        const v = (await tx.query<{ v: number }>("SELECT version::int AS v FROM password_credentials WHERE user_id = $1", [userId])).rows[0]?.v;
        if (v !== credentialVersion) return false;
      }
      const { rowCount } = await tx.query(
        `INSERT INTO admin_sessions (session_hash, user_id, expires_at)
         SELECT $1, id, now() + make_interval(secs => $3) FROM users WHERE id = $2 AND is_server_admin AND disabled_at IS NULL AND deleted_at IS NULL`,
        [sha256Hex(value), userId, ADMIN_SESSION_TTL_SECONDS],
      );
      if (rowCount === 0) return false;
      await audit(tx, { actorId: userId, action: "admin.signed_in", detail: { via } });
      return true;
    });
    if (!opened) return html(reply, 403, messagePage("This account is not a server admin", "Only server admins can open these pages. Ask an admin of this server to make your account one."));
    reply.header("set-cookie", [cookie(request, value, ADMIN_SESSION_TTL_SECONDS), cookieOf(request, PRE, "", 0)]);
    return done();
  }

  const setFlash = (s: Session, flash: Flash) => db.query("UPDATE admin_sessions SET flash = $2 WHERE session_hash = $1", [sha256Hex(s.value), JSON.stringify(flash)]);

  /** A section's GET: the sign-in for no session (only `/admin` shows it; the others send the browser there). */
  function section(path: string, render: (request: FastifyRequest, reply: FastifyReply, s: Session) => Promise<FastifyReply>) {
    app.get(path, async (request, reply) => {
      const s = await sessionOf(request);
      if (!s) return path === "/admin" ? signInForm(request, reply, 200) : see(reply, "/admin");
      // Shown once: cleared before this page is sent, so a quick next request never shows it again.
      if (s.flash !== null) await db.query("UPDATE admin_sessions SET flash = NULL WHERE session_hash = $1", [sha256Hex(s.value)]);
      return render(request, reply, s);
    });
  }

  type Form = URLSearchParams;
  /** A change: a live session, this origin, a form body within the limit, and the session's CSRF value; else 403. */
  function change<P extends Record<string, string> = Record<string, string>>(path: string, run: (request: FastifyRequest<{ Params: P }>, reply: FastifyReply, s: Session, form: Form) => Promise<FastifyReply>) {
    app.post<{ Params: P }>(path, formOptions, async (request, reply) => {
      const s = await sessionOf(request);
      if (!s || !sameOrigin(request, config)) return forbidden(reply);
      const form = formOf(request);
      const csrf = form?.getAll("csrf");
      if (!form || csrf?.length !== 1 || !safeEqual(csrf[0]!, s.csrf)) return forbidden(reply);
      return run(request, reply, s, form);
    });
  }

  function formOf(request: FastifyRequest): Form | null {
    const type = (headerOf(request, "content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    const body = bodyOf(request);
    if (type !== "application/x-www-form-urlencoded" || body.length > FORM_LIMIT) return null;
    return new URLSearchParams(body.toString("utf8"));
  }
  /** One value of a field, trimmed; "" when absent or sent more than once. */
  const one = (form: Form, name: string) => {
    const values = form.getAll(name);
    return values.length === 1 ? values[0]!.trim() : "";
  };
  const pageOf = (request: FastifyRequest) => {
    const raw = (request.query as Record<string, unknown>).page;
    const n = typeof raw === "string" && /^\d{1,6}$/.test(raw) ? Number(raw) : 1;
    return Math.max(1, n);
  };
  const signedOf = (s: Session) => ({ name: s.name, csrf: s.csrf, userId: s.userId });

  // ------------------------------------------------------------------ signing in and out

  app.get("/admin/sign-in", async (request, reply) => {
    const provider = (request.query as Record<string, unknown>).provider;
    if (broker === undefined || typeof provider !== "string" || !(await broker.startAdmin(reply, provider))) return html(reply, 404, notFoundPage());
    return reply;
  });

  /** The sign-in page, with a CSRF value from the pre-session cookie (kept when there is one, made otherwise). */
  async function signInForm(request: FastifyRequest, reply: FastifyReply, status: number, errors?: Errors): Promise<FastifyReply> {
    if (!cookiesAllowed(request)) return needsHttps(reply);
    return html(reply, status, signInPage({ providers: await providers(request), csrf: preCsrf(request, reply), ...(errors ? { errors } : {}) }));
  }
  /** The sign-in form's CSRF value, from the pre-session cookie (kept when there is one, made otherwise). */
  function preCsrf(request: FastifyRequest, reply: FastifyReply): string {
    let pre = cookieValue(headerOf(request, "cookie"), nameFor(request, PRE));
    if (pre === undefined || !/^[A-Za-z0-9_-]{43}$/.test(pre)) {
      pre = randomSecret();
      reply.header("set-cookie", cookieOf(request, PRE, pre, ADMIN_SESSION_TTL_SECONDS));
    }
    return adminCsrfFor(pre);
  }

  app.post("/admin/sign-in", formOptions, async (request, reply) => {
    if (!sameOrigin(request, config)) return forbidden(reply);
    const form = formOf(request);
    const pre = cookieValue(headerOf(request, "cookie"), nameFor(request, PRE));
    const csrf = form?.getAll("csrf");
    if (pre === undefined || csrf?.length !== 1 || !safeEqual(csrf[0]!, adminCsrfFor(pre))) return forbidden(reply);
    const token = form ? one(form, "token") : "";
    // The same lookup as an API request with this token (live, unrevoked, unexpired, account not disabled). Never stored.
    const found = token === "" ? null : await deps.authenticator.authenticate({ headers: { authorization: `Bearer ${token}` } });
    // Personal access tokens only, as the form says. A sign-in access token dies with its session (a password reset ends
    // it), but an admin session opened from it would outlive it (review I1).
    const principal = found?.credentialId !== undefined && (await db.query("SELECT 1 FROM access_tokens WHERE id = $1 AND session_id IS NULL", [found.credentialId])).rowCount ? found : null;
    if (principal === null) return signInForm(request, reply, 401, { token: "This token does not work: it may be mistyped, revoked or expired, or its account disabled." });
    // A fixed place to come back to, never one from the form: only the backup page asks for a fresh sign-in.
    const next = form && one(form, "next") === "/admin/backup" ? "/admin/backup" : "/admin";
    return openSession(request, reply, principal.id, "token", () => see(reply, next));
  });

  change("/admin/sign-out", async (request, reply, s) => {
    await db.query("DELETE FROM admin_sessions WHERE session_hash = $1", [sha256Hex(s.value)]);
    await audit(db, { actorId: s.userId, action: "admin.signed_out" });
    reply.header("set-cookie", cookie(request, "", 0));
    return see(reply, "/admin");
  });

  // ------------------------------------------------------------------ overview

  section("/admin", async (_request, reply, s) => {
    const count = async (sql: string) => Number((await db.query<{ n: string | number }>(sql)).rows[0]!.n);
    return html(
      reply,
      200,
      overviewPage(signedOf(s), s.flash, {
        version: pkg.version,
        database: db.kind,
        accounts: await count("SELECT count(*) AS n FROM users WHERE deleted_at IS NULL"),
        disabledAccounts: await count("SELECT count(*) AS n FROM users WHERE deleted_at IS NULL AND disabled_at IS NOT NULL"),
        admins: await count("SELECT count(*) AS n FROM users WHERE deleted_at IS NULL AND is_server_admin"),
        workspaces: await count("SELECT count(*) AS n FROM workspaces WHERE deleted_at IS NULL"),
        deletedWorkspaces: await count(`SELECT count(*) AS n FROM workspaces w WHERE w.deleted_at IS NOT NULL AND ${RESTORABLE_OR_LIVE}`),
        // Each distinct blob once, as MAX_TOTAL_ATTACHMENT_BYTES counts them.
        attachmentBytes: await count("SELECT coalesce(sum(size), 0) AS n FROM (SELECT DISTINCT ON (hash) size FROM attachments ORDER BY hash) s"),
        providers: (config.signIn?.providers ?? []).map((p) => p.name),
        trial: config.profile === "trial",
      }),
    );
  });

  // ------------------------------------------------------------------ users

  async function renderUsers(request: FastifyRequest, reply: FastifyReply, s: Session, status = 200, errors?: Errors, values?: Record<string, string>, shown?: ShownPassword) {
    const page = pageOf(request);
    const { rows } = await db.query<{ id: string; display_name: string; username: string | null; tokens: string | number; email: string | null; created_at: Date; is_server_admin: boolean; disabled: boolean }>(
      `SELECT u.id, u.display_name, c.username, u.email, u.created_at, u.is_server_admin, u.disabled_at IS NOT NULL AS disabled,
              (SELECT count(*) FROM access_tokens t WHERE t.user_id = u.id AND t.session_id IS NULL AND t.revoked_at IS NULL AND (t.expires_at IS NULL OR t.expires_at > now())) AS tokens
         FROM users u LEFT JOIN password_credentials c ON c.user_id = u.id WHERE u.deleted_at IS NULL ORDER BY u.created_at, u.id LIMIT $1 OFFSET $2`,
      [PAGE_SIZE + 1, (page - 1) * PAGE_SIZE],
    );
    const users = rows.slice(0, PAGE_SIZE).map((u) => ({ id: u.id, name: u.display_name, username: u.username, tokens: Number(u.tokens), email: u.email, createdAt: u.created_at, admin: u.is_server_admin, disabled: u.disabled }));
    const password = passwordForms(request, false);
    return html(
      reply,
      status,
      usersPage(signedOf(s), status === 200 && !shown ? s.flash : null, { users, page, hasNext: rows.length > PAGE_SIZE, password, ...(shown ? { shown } : {}), ...(errors ? { errors } : {}), ...(values ? { values } : {}) }),
      password ? "same-origin" : "no-referrer",
    );
  }
  section("/admin/users", (request, reply, s) => renderUsers(request, reply, s));

  change("/admin/users", async (request, reply, s, form) => {
    const values = { name: one(form, "name"), email: one(form, "email"), username: one(form, "username") };
    if (values.name === "" || [...values.name].length > 200) return renderUsers(request, reply, s, 422, { "user-name": "Enter a display name of 1 to 200 characters." }, values);
    if (values.email !== "" && (values.email.length > 320 || !/^[^\s@]+@[^\s@]+$/.test(values.email))) return renderUsers(request, reply, s, 422, { "user-email": "Enter an email address like name@example.com, or leave it empty." }, values);
    if (values.username !== "") return createWithPassword(request, reply, s, values);
    try {
      const { id } = await createUser(db, { name: values.name, ...(values.email ? { email: values.email } : {}) }, config, { actorId: s.userId });
      await setFlash(s, { message: `Created ${values.name} (${id}).` });
    } catch (error) {
      if (error instanceof ApiError && error.code === "quota_exceeded") return renderUsers(request, reply, s, 409, { alert: `No more accounts can be made: ${error.message}.` }, values);
      if (error instanceof AdminError) return renderUsers(request, reply, s, 422, { "user-name": error.message }, values);
      throw error;
    }
    return see(reply, "/admin/users");
  });

  /** ADR-0067 rule 7: the temporary password is in this answer only (no-store), never in the flash or anywhere else. */
  async function createWithPassword(request: FastifyRequest, reply: FastifyReply, s: Session, values: { name: string; email: string; username: string }) {
    if (!passwordForms(request, true)) return forbidden(reply);
    if (normalizeUsername(values.username) === null) return renderUsers(request, reply, s, 422, { "user-username": "Use 3 to 64 characters of a-z, 0-9, dot, underscore and hyphen, starting with a letter or digit." }, values);
    try {
      const { userId, temporaryPassword } = await createPasswordAccount(db, { username: values.username, displayName: values.name, ...(values.email ? { email: values.email } : {}), actorId: s.userId }, config);
      return renderUsers(request, reply, s, 201, undefined, undefined, { kind: "created", name: values.name, username: normalizeUsername(values.username)!, password: temporaryPassword, tokens: 0 });
    } catch (error) {
      if (error instanceof ApiError && error.code === "quota_exceeded") return renderUsers(request, reply, s, 409, { alert: `No more accounts can be made: ${error.message}.` }, values);
      if (error instanceof AdminError) return renderUsers(request, reply, s, 422, { [error.message.includes("username") ? "user-username" : "user-name"]: `${error.message[0]!.toUpperCase()}${error.message.slice(1)}.` }, values);
      if (error instanceof ServerBusy) return renderUsers(request, reply, s, 503, { alert: "The server is busy. Try again in a moment." }, values);
      throw error;
    }
  }

  // ADR-0067 rules 9 and 10: non-admins only; the reset re-reads the admin flag under the account row lock.
  change<{ userId: string }>("/admin/users/:userId/reset-password", async (request, reply, s) => {
    if (!passwordForms(request, true)) return forbidden(reply);
    let result: Awaited<ReturnType<typeof resetPassword>>;
    try {
      result = await resetPassword(db, { userId: request.params.userId, actorId: s.userId, allowAdmin: false });
    } catch (error) {
      if (error instanceof ServerBusy) return renderUsers(request, reply, s, 503, { alert: "The server is busy. Try again in a moment." });
      throw error;
    }
    if (!result.ok) return renderUsers(request, reply, s, result.reason === "is_admin" ? 409 : 404, { alert: result.reason === "is_admin" ? "This account is now an admin; reset its password on the host." : "This account has no password to reset." });
    const about = (await db.query<{ display_name: string; tokens: string | number }>(
      "SELECT display_name, (SELECT count(*) FROM access_tokens t WHERE t.user_id = u.id AND t.session_id IS NULL AND t.revoked_at IS NULL AND (t.expires_at IS NULL OR t.expires_at > now())) AS tokens FROM users u WHERE id = $1",
      [result.userId],
    )).rows[0]!;
    return renderUsers(request, reply, s, 200, undefined, undefined, { kind: "reset", name: about.display_name, username: result.username, password: result.temporaryPassword, tokens: Number(about.tokens) });
  });

  /** A user action: AdminError refusals (last admin, own account, unknown user) re-render the list with the reason. */
  function userAction(name: string, run: (s: Session, userId: string, form: Form) => Promise<string>) {
    change<{ userId: string }>(`/admin/users/:userId/${name}`, async (request, reply, s, form) => {
      try {
        await setFlash(s, { message: await run(s, request.params.userId, form) });
      } catch (error) {
        if (error instanceof AdminError) return renderUsers(request, reply, s, 409, { alert: `${error.message[0]!.toUpperCase()}${error.message.slice(1)}.` });
        if (error instanceof FormError) return renderUsers(request, reply, s, error.status, { [error.field]: error.message });
        throw error;
      }
      return see(reply, "/admin/users");
    });
  }
  const nameOf = async (userId: string) => (await db.query<{ display_name: string }>("SELECT display_name FROM users WHERE id = $1 AND deleted_at IS NULL", [userId])).rows[0]?.display_name;
  const withName = async (userId: string) => {
    const name = await nameOf(userId);
    if (name === undefined) throw new AdminError("no such user");
    return name;
  };
  userAction("disable", async (s, userId) => {
    const name = await withName(userId);
    return (await setDisabled(db, userId, true, { actorId: s.userId })) ? `Disabled ${name}. Its tokens and sessions stop working.` : `${name} was already disabled.`;
  });
  userAction("enable", async (s, userId) => {
    const name = await withName(userId);
    return (await setDisabled(db, userId, false, { actorId: s.userId })) ? `Enabled ${name}.` : `${name} was already enabled.`;
  });
  userAction("grant-admin", async (s, userId) => {
    const name = await withName(userId);
    return (await makeAdmin(db, userId, { actorId: s.userId })) ? `${name} is now a server admin.` : `${name} already was a server admin.`;
  });
  userAction("remove-admin", async (s, userId) => {
    const name = await withName(userId);
    return (await removeAdmin(db, userId, { actorId: s.userId })) ? `${name} is no longer a server admin.` : `${name} was not a server admin.`;
  });
  userAction("delete", async (s, userId, form) => {
    const name = await withName(userId);
    // Rule 7: the exact name, typed. A mismatch changes nothing.
    if (one(form, "confirm") !== name) throw new FormError(`delete-${userId}`, "The name you typed does not match. Nothing was deleted.");
    await deleteAccount(db, deps.blobs, userId, s.userId);
    return `Deleted ${name}.`;
  });

  // ------------------------------------------------------------------ workspaces

  async function renderWorkspaces(request: FastifyRequest, reply: FastifyReply, s: Session, status = 200, errors?: Errors, values?: Record<string, string>) {
    const page = pageOf(request);
    // Counts only: no page title, text or attachment is ever read here (ADR-0065 rule 3).
    const counts = `(SELECT count(*) FROM memberships m WHERE m.workspace_id = w.id) AS members, (SELECT count(*) FROM pages p WHERE p.workspace_id = w.id AND p.deleted_at IS NULL) AS pages`;
    type Row = { id: string; name: string; created_at: Date; deleted_at: Date | null; members: number; pages: number };
    const live = (await db.query<Row>(`SELECT w.id, w.name, w.created_at, w.deleted_at, ${counts} FROM workspaces w WHERE w.deleted_at IS NULL ORDER BY w.created_at, w.id LIMIT $1 OFFSET $2`, [PAGE_SIZE + 1, (page - 1) * PAGE_SIZE])).rows;
    // shortcut: the newest 200 restorable workspaces only; page them if a server ever holds more.
    const deleted = (await db.query<Row>(`SELECT w.id, w.name, w.created_at, w.deleted_at, ${counts} FROM workspaces w WHERE w.deleted_at IS NOT NULL AND ${RESTORABLE_OR_LIVE} ORDER BY w.deleted_at DESC, w.id LIMIT 200`)).rows;
    const toRow = (w: Row) => ({ id: w.id, name: w.name, members: Number(w.members), pages: Number(w.pages), createdAt: w.created_at });
    return html(
      reply,
      status,
      workspacesPage(signedOf(s), status === 200 ? s.flash : null, {
        live: live.slice(0, PAGE_SIZE).map(toRow),
        deleted: deleted.map((w) => ({ ...toRow(w), deletedAt: w.deleted_at!, restorableUntil: new Date(w.deleted_at!.getTime() + DELETED_WORKSPACE_RESTORE_DAYS * DAY_MS) })),
        page,
        hasNext: live.length > PAGE_SIZE,
        ...(errors ? { errors } : {}),
        ...(values ? { values } : {}),
      }),
    );
  }
  section("/admin/workspaces", (request, reply, s) => renderWorkspaces(request, reply, s));

  change("/admin/workspaces", async (request, reply, s, form) => {
    const values = { name: one(form, "name"), owner: one(form, "owner") };
    let name: string;
    try {
      name = workspaceName(values.name);
    } catch (error) {
      if (error instanceof ApiError) return renderWorkspaces(request, reply, s, 422, { "workspace-name": `${error.message[0]!.toUpperCase()}${error.message.slice(1)}.` }, values);
      throw error;
    }
    if ((await nameOf(values.owner)) === undefined) return renderWorkspaces(request, reply, s, 422, { "workspace-owner": "No account has this user ID." }, values);
    try {
      const { id } = await db.tx((tx) => createWorkspaceIn(tx, { name, exportRestricted: false, ownerId: values.owner }, config, { actorId: s.userId }));
      await setFlash(s, { message: `Created ${name} (${id}).` });
    } catch (error) {
      if (error instanceof ApiError && error.code === "quota_exceeded") return renderWorkspaces(request, reply, s, 409, { "workspace-owner": `${error.message[0]!.toUpperCase()}${error.message.slice(1)}.` }, values);
      if (error instanceof AdminError) return renderWorkspaces(request, reply, s, 422, { "workspace-owner": error.message }, values);
      throw error;
    }
    return see(reply, "/admin/workspaces");
  });

  change<{ workspaceId: string }>("/admin/workspaces/:workspaceId/delete", async (request, reply, s, form) => {
    const id = request.params.workspaceId;
    try {
      const name = await db.tx(async (tx) => {
        const row = (await tx.query<{ name: string }>("SELECT name FROM workspaces WHERE id = $1 AND deleted_at IS NULL FOR NO KEY UPDATE", [id])).rows[0];
        if (!row) throw new FormError("alert", "That workspace does not exist or is already deleted.", 404);
        // Rule 7: the exact name, typed. A mismatch changes nothing.
        if (one(form, "confirm") !== row.name) throw new FormError(`delete-${id}`, "The name you typed does not match. Nothing was deleted.");
        // ADR-0025: soft delete; share and invite links stop; it can be restored for the restore window.
        await markDeleted(tx, id, s.userId);
        return row.name;
      });
      await setFlash(s, { message: `Deleted ${name}. It can be restored for ${DELETED_WORKSPACE_RESTORE_DAYS} days.` });
    } catch (error) {
      if (error instanceof FormError) return renderWorkspaces(request, reply, s, error.status, { [error.field]: error.message });
      throw error;
    }
    return see(reply, "/admin/workspaces");
  });

  change<{ workspaceId: string }>("/admin/workspaces/:workspaceId/restore", async (request, reply, s) => {
    const id = request.params.workspaceId;
    const name = await db.tx(async (tx) => {
      const row = (await tx.query<{ name: string }>(`SELECT w.name FROM workspaces w WHERE w.id = $1 AND w.deleted_at IS NOT NULL AND ${RESTORABLE_OR_LIVE} FOR UPDATE`, [id])).rows[0];
      if (!row) return null;
      await tx.query("UPDATE workspaces SET deleted_at = NULL, deleted_by = NULL WHERE id = $1", [id]);
      await audit(tx, { actorId: s.userId, workspaceId: id, action: "workspace.restored" });
      return row.name;
    });
    if (name === null) return renderWorkspaces(request, reply, s, 404, { alert: "That workspace cannot be restored: it is not deleted, or its restore window has passed." });
    await setFlash(s, { message: `Restored ${name}.` });
    return see(reply, "/admin/workspaces");
  });

  // ------------------------------------------------------------------ tokens

  async function renderTokens(request: FastifyRequest, reply: FastifyReply, s: Session, status = 200, extra: { errors?: Errors; values?: Record<string, string>; created?: { token: string; tokenId: string; ownerId: string } } = {}) {
    const page = pageOf(request);
    // Personal access tokens only (sign-in access tokens are short-lived and end with their session). Never the hash.
    const { rows } = await db.query<{ id: string; label: string | null; user_id: string; display_name: string; created_at: Date; last_used_at: Date | null; expires_at: Date | null }>(
      `SELECT t.id, t.label, t.user_id, u.display_name, t.created_at, t.last_used_at, t.expires_at FROM access_tokens t JOIN users u ON u.id = t.user_id
        WHERE t.session_id IS NULL AND t.revoked_at IS NULL AND (t.expires_at IS NULL OR t.expires_at > now())
        ORDER BY t.created_at DESC, t.id DESC LIMIT $1 OFFSET $2`,
      [PAGE_SIZE + 1, (page - 1) * PAGE_SIZE],
    );
    const tokens = rows.slice(0, PAGE_SIZE).map((t) => ({ id: t.id, label: t.label, ownerId: t.user_id, ownerName: t.display_name, createdAt: t.created_at, lastUsedAt: t.last_used_at, expiresAt: t.expires_at }));
    return html(reply, status, tokensPage(signedOf(s), status === 200 && !extra.created ? s.flash : null, { tokens, page, hasNext: rows.length > PAGE_SIZE, ...extra }));
  }
  section("/admin/tokens", (request, reply, s) => renderTokens(request, reply, s));

  change("/admin/tokens", async (request, reply, s, form) => {
    const values = { user: one(form, "user"), label: one(form, "label"), days: one(form, "days") };
    const refuse = (field: string, message: string) => renderTokens(request, reply, s, 422, { errors: { [field]: message }, values });
    if ((await nameOf(values.user)) === undefined) return refuse("token-user", "No account has this user ID.");
    if ([...values.label].length > 200) return refuse("token-label", "Use at most 200 characters.");
    if (values.days !== "" && (!/^\d{1,4}$/.test(values.days) || Number(values.days) < 1 || Number(values.days) > 3650)) return refuse("token-days", "Enter a whole number from 1 to 3650, or leave it empty.");
    const token = generateToken();
    const { tokenId } = await db.tx((tx) => storeToken(tx, token, { userId: values.user, ...(values.label ? { label: values.label } : {}), ...(values.days ? { expiresInDays: Number(values.days) } : {}) }, { actorId: s.userId }));
    // Not a redirect: the token is in this answer only (no-store), and nowhere else.
    return renderTokens(request, reply, s, 201, { created: { token, tokenId, ownerId: values.user } });
  });

  change<{ tokenId: string }>("/admin/tokens/:tokenId/revoke", async (request, reply, s) => {
    const revoked = await db.tx((tx) => revokeToken(tx, request.params.tokenId, { actorId: s.userId }));
    if (!revoked) return renderTokens(request, reply, s, 404, { errors: { alert: "That token does not exist or is already revoked." } });
    await setFlash(s, { message: `Revoked ${request.params.tokenId}.` });
    return see(reply, "/admin/tokens");
  });

  // ------------------------------------------------------------------ limits

  const isStored = (key: string): key is StoredSetting => (STORED_SETTINGS as readonly string[]).includes(key);
  const renderLimits = (reply: FastifyReply, s: Session, status = 200, errors?: Errors, values?: Record<string, string>) =>
    html(reply, status, limitsPage(signedOf(s), status === 200 ? s.flash : null, { rows: limitRows(config, settings.saved), ...(errors ? { errors } : {}), ...(values ? { values } : {}) }));
  section("/admin/limits", async (_request, reply, s) => {
    await settings.fresh();
    return renderLimits(reply, s);
  });

  change<{ key: string }>("/admin/limits/:key", async (request, reply, s, form) => {
    const { key } = request.params;
    if (!isStored(key)) return html(reply, 404, notFoundPage());
    const value = one(form, "value");
    if (value === "") return renderLimits(reply, s, 422, { [`limit-${key}`]: "Enter a value, or use Reset to go back to the default." }, { [key]: value });
    try {
      // The variable's own parser decides (ADR-0065 rule 11); a refusal stores nothing.
      await settings.save(key, value, s.userId);
    } catch (error) {
      if (error instanceof ConfigError) return renderLimits(reply, s, 422, { [`limit-${key}`]: error.message }, { [key]: value });
      throw error;
    }
    await setFlash(s, { message: `Saved ${key} = ${value}.` });
    return see(reply, "/admin/limits");
  });

  change<{ key: string }>("/admin/limits/:key/reset", async (request, reply, s) => {
    const { key } = request.params;
    if (!isStored(key)) return html(reply, 404, notFoundPage());
    await settings.reset(key, s.userId);
    await setFlash(s, { message: `Reset ${key}; the default applies again.` });
    return see(reply, "/admin/limits");
  });

  // ------------------------------------------------------------------ feedback and maintenance

  section("/admin/feedback", async (_request, reply, s) => {
    const items = (await listFeedback(db, { limit: 100 })).map((f) => ({ id: f.id, createdAt: new Date(f.createdAt), kind: f.kind, message: f.message, email: f.email, accountId: f.accountId, context: f.context, logLines: f.diagnostics?.log.length ?? 0 }));
    return html(reply, 200, feedbackPage(signedOf(s), s.flash, items));
  });

  section("/admin/maintenance", async (_request, reply, s) => html(reply, 200, maintenancePage(signedOf(s), s.flash)));

  change("/admin/maintenance", async (_request, reply, s) => {
    const result = await runMaintenance(db, { revisionRetentionDays: config.revisionRetentionDays, inactiveAccountDays: config.inactiveAccountDays, blobs: deps.blobs });
    await audit(db, { actorId: s.userId, action: "maintenance.run", detail: { ...result } });
    const counts: [string, number][] = [
      ["Deleted workspaces purged", result.workspacesPurged],
      ["Inactive accounts deleted", result.inactiveAccountsDeleted],
      ["Inactive accounts kept (they alone own a shared workspace)", result.inactiveAccountsSkipped],
      ["Trash pages purged", result.trashPagesPurged],
      ["Old revisions pruned", result.revisionsPruned],
      ["Idempotency records removed", result.idempotencyRecordsDeleted],
      ["Rate-limit rows removed", result.rateLimitRowsDeleted],
      ["Sign-in rows removed", result.signInRowsDeleted],
      ["Old feedback removed", result.feedbackDeleted],
      ["Presence rows removed", result.presenceRowsDeleted],
      ["Admin setup links removed", result.adminSetupLinksDeleted],
      ["Admin sessions removed", result.adminSessionsDeleted],
    ];
    await setFlash(s, { message: "Maintenance finished.", counts });
    return see(reply, "/admin/maintenance");
  });

  // ------------------------------------------------------------------ backup

  const blobDir = config.blobStore === "fs" ? config.blobDir : undefined;
  section("/admin/backup", async (request, reply, s) =>
    html(reply, 200, backupPage(signedOf(s), s.flash, { database: db.kind, blobDir, ...(isPglite(db) && !s.fresh ? { signIn: { providers: await providers(request), csrf: preCsrf(request, reply) } } : {}) })),
  );

  change("/admin/backup", async (_request, reply, s) => {
    if (!isPglite(db)) return html(reply, 404, notFoundPage());
    if (!s.fresh) return see(reply, "/admin/backup");
    let file: Readable;
    try {
      file = await startBackup(db, blobDir, pkg.version);
    } catch (error) {
      if (!(error instanceof BackupError)) throw error;
      const busy = error instanceof BackupBusy;
      return html(reply, busy ? 409 : 500, messagePage(busy ? "A backup is already running" : "The backup could not be made", `${error.message[0]!.toUpperCase()}${error.message.slice(1)}.`));
    }
    // Audited when the response is over: downloaded only if every byte was handed to the connection; a file that broke
    // part-way or a browser that went away is a failed backup. A refused backup (above) is neither.
    reply.raw.once("close", () => {
      const action = reply.raw.writableFinished ? "backup.downloaded" : "backup.failed";
      audit(db, { actorId: s.userId, action, detail: { attachments: blobDir !== undefined } }).catch((error: unknown) => reply.log.error({ err: error }, `could not audit ${action}`));
    });
    const at = new Date().toISOString();
    for (const [name, value] of Object.entries(ADMIN_HEADERS)) reply.header(name, value);
    return reply
      .header("content-type", "application/gzip")
      .header("content-disposition", `attachment; filename="thoth-backup-${at.slice(0, 10)}-${at.slice(11, 19).replaceAll(":", "")}.tar.gz"`)
      .send(file);
  });

  // Anything else under /admin is this page's 404 (the setup link's own addresses are more specific and win).
  app.all("/admin/*", async (_request, reply) => html(reply, 404, notFoundPage()));

  return {
    useBroker(next) {
      broker = next;
    },
    signedIn(request, reply, account) {
      return account.credentialVersion === undefined ? openSession(request, reply, account.userId, "provider", () => html(reply, 200, signedInPage())) : openSession(request, reply, account.userId, "password", () => html(reply, 200, signedInPage()), account.credentialVersion);
    },
  };
}
