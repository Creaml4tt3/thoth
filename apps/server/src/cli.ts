/**
 * Admin CLI. Reads DATABASE_URL from the environment.
 *
 *   node src/cli.ts migrate
 *   node src/cli.ts backfill-kind [--batch <n>]
 *   node src/cli.ts backfill-tags [--batch <n>]
 *   node src/cli.ts backfill-title-keys [--batch <n>]
 *   node src/cli.ts create-user --name "Ada" [--email ada@example.org] [--username ada --out <file>]
 *   node src/cli.ts reset-password (--user <id> | --username <name>) --out <file>
 *   node src/cli.ts list-admins
 *   node src/cli.ts create-workspace --name "Team" [--export-restricted]
 *   node src/cli.ts add-member --workspace <id> --user <id> --role owner|editor|viewer
 *   node src/cli.ts create-token --user <id> --out <file> [--label <text>] [--expires-days <n>]
 *   node src/cli.ts revoke-token --token-id <id>
 *   node src/cli.ts make-admin --user <id>
 *   node src/cli.ts remove-admin --user <id>
 *   node src/cli.ts maintenance
 *   node src/cli.ts backup --out <file>          (PGlite, server stopped)
 *   node src/cli.ts restore --from <file> --into <folder> [--blobs-into <folder>]   (PGlite, server stopped)
 *   node src/cli.ts feedback list [--since <date | 7d | 12h>]
 *   node src/cli.ts feedback export --json [--since <date | 7d | 12h>]
 *
 * IDs are printed to stdout. A token or temporary password is written only to the --out file (mode 0600); it is
 * never printed, logged, or accepted on the command line.
 */
import { parseArgs } from "node:util";
import { BACKFILL_BATCH_DEFAULT, BACKFILL_BATCH_MAX, backfillPageKind, backfillPageTags, backfillTitleKeys } from "./backfill.ts";
import { AdminError, addMember, createToken, createUser, createWorkspace, makeAdmin, removeAdmin, revokeToken, writeSecretFile } from "./admin.ts";
import { createPasswordAccount, listAdmins, resetPassword } from "./password-accounts.ts";
import { ConfigError, loadConfig } from "./config.ts";
import { access, link, open, unlink } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { resolve } from "node:path";
import { restoreBackup, startBackup } from "./backup.ts";
import { createDatabase, isPglite, PGLITE_SCHEME, type PgliteDatabase } from "./db.ts";
import pkg from "../package.json" with { type: "json" };
import { ApiError } from "./errors.ts";
import { runMaintenance } from "./maintenance.ts";
import { FsBlobStore, PgBlobStore } from "./blob.ts";
import { migrate } from "./migrate.ts";
import { Settings } from "./settings.ts";
import { listFeedback, type FeedbackRow } from "./feedback.ts";

const USAGE = `Usage: node src/cli.ts <command> [options]   (DATABASE_URL must be set)

Commands:
  migrate                                                   apply pending SQL migrations
  backfill-kind [--batch <n>]                               fill in the page kind (ADR-0017) of pages and change entries written
                                                            before migration 009; run once after it, safe to repeat and to run
                                                            while the server is serving; prints the counts as JSON
  backfill-tags [--batch <n>]                               fill in the tags and frontmatter date (ADR-0051) of pages written
                                                            before migration 018, for workspace Timelines, and read again
                                                            the tags of pages with a # (Thai tags were cut short before
                                                            0.20.0); same rules as backfill-kind
  backfill-title-keys [--batch <n>]                         fill in the title key of pages written before migration 025, so
                                                            search finds exact titles through an index; same rules as
                                                            backfill-kind
  create-user --name <name> [--email <email>]               prints the user ID
  create-user --name <name> --username <name> --out <file>  a password account (ADR-0067): writes its temporary password
                                                            (72 hours, changed at first sign-in) to <file> (mode 0600)
  reset-password (--user <id> | --username <name>) --out <file>
                                                            a new temporary password, written to <file> (mode 0600); ends the
                                                            account's sessions; works for admins too
  list-admins                                               each server admin's ID, display name and username (never an email)
  create-workspace --name <name> [--export-restricted] [--owner <user id>]   prints the workspace ID
  add-member --workspace <id> --user <id> --role <role>     role: owner | editor | viewer
  create-token --user <id> --out <file> [--label <text>] [--expires-days <n>]
                                                            writes the token to <file> (mode 0600); prints the token ID
  revoke-token --token-id <id>
  make-admin --user <id>                                    make that account a server admin (ADR-0065); safe to repeat
  remove-admin --user <id>                                  take server admin away; the last server admin cannot be removed
  maintenance                                               purge workspaces deleted more than 30 days ago, prune old revisions
                                                            (REVISION_RETENTION_DAYS), expired idempotency records, rate-limit
                                                            rows, sign-in rows, used admin setup links and feedback older than 90 days;
                                                            prints what was removed
  backup --out <file>                                       PGlite only, with the server stopped: the whole server as one
                                                            .tar.gz, the database and (BLOB_STORE=fs) every attachment in
                                                            BLOB_DIR (mode 0600; it holds every workspace)
  restore --from <file> --into <folder> [--blobs-into <folder>]
                                                            PGlite only: a backup into a new or empty data folder, and its
                                                            attachments into a new or empty folder; then point DATABASE_URL
                                                            at pglite://<folder> and BLOB_DIR at the attachments folder
  feedback list [--since <when>]                            feedback from users (ADR-0033), newest first; <when> is a date
                                                            (2026-10-27, or an ISO time) or an age (7d, 12h)
  feedback export --json [--since <when>]                   the same as a JSON array on stdout

create-user, create-workspace and add-member enforce the server's quotas (stored settings, else THOTH_PROFILE and MAX_*).
create-workspace takes --owner <user id> to make that user the owner (and count it against MAX_WORKSPACES_PER_ACCOUNT).
Run migrate with a direct (non-pooled) DATABASE_URL.`;

const fail = (message: string): never => {
  throw new AdminError(message);
};

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (!command || command === "--help" || command === "-h") {
    console.log(USAGE);
    return command ? 0 : 2;
  }
  const { values, positionals } = parseArgs({
    args: rest,
    options: {
      name: { type: "string" },
      email: { type: "string" },
      username: { type: "string" },
      workspace: { type: "string" },
      user: { type: "string" },
      owner: { type: "string" },
      role: { type: "string" },
      out: { type: "string" },
      label: { type: "string" },
      "token-id": { type: "string" },
      "expires-days": { type: "string" },
      batch: { type: "string" },
      since: { type: "string" },
      json: { type: "boolean" },
      "export-restricted": { type: "boolean" },
      from: { type: "string" },
      into: { type: "string" },
      "blobs-into": { type: "string" },
    },
    strict: true,
    allowPositionals: true,
  });
  // Only `feedback` has a sub-command; anything else positional is a mistake.
  const sub = command === "feedback" ? positionals.shift() : undefined;
  if (positionals.length > 0) fail(`unexpected argument: ${positionals[0]}`);
  if (command === "feedback" && sub !== "list" && sub !== "export") fail("feedback needs a sub-command: list or export --json");
  const since = values.since === undefined ? undefined : sinceFrom(values.since);
  // ADR-0065 rule 17. Restore opens no database of the environment: it writes a new folder.
  if (command === "restore") {
    // Same guard as backup: a PostgreSQL server would never read the folder this makes.
    if (process.env.DATABASE_URL && !process.env.DATABASE_URL.startsWith(PGLITE_SCHEME)) fail("restore is for a PGlite server; restore PostgreSQL with pg_restore (see docs/deploy/self-host.md)");
    const from = values.from ?? fail("--from is required");
    const into = values.into ?? fail("--into is required");
    const blobsInto = values["blobs-into"];
    const { attachments, hasAttachments } = await restoreBackup(from, into, blobsInto);
    if (blobsInto !== undefined && !hasAttachments) console.error(`warning: this backup holds no attachments (it was made without BLOB_STORE=fs, or by 0.17.0); nothing was written to ${blobsInto}`);
    const blobs = hasAttachments ? blobsInto : undefined;
    console.log(`restored into ${into}${blobs === undefined ? "" : ` and ${attachments} attachment(s) into ${blobs}`}; start the server with DATABASE_URL=pglite://${resolve(into)}${blobs === undefined ? "" : ` and BLOB_DIR=${resolve(blobs)}`}`);
    return 0;
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new ConfigError("DATABASE_URL is required");
  // Quotas and retention come from the same environment and stored settings as the server (the profile applies here too).
  const config = loadConfig(process.env);
  const db = createDatabase(url, { max: 2 });
  try {
    if (command !== "migrate" && command !== "backup") await new Settings(config, db, { info: () => undefined, warn: (o, m) => console.error(m ?? o), error: (o, m) => console.error(m ?? o) }).load();
    switch (command) {
      case "migrate": {
        const result = await migrate(db);
        console.log(result.applied.length ? `applied: ${result.applied.join(", ")}` : `up to date (${result.alreadyApplied} migration(s) applied)`);
        // SQL cannot parse Markdown: pages written before 009 have no kind until the backfill has run.
        if (result.applied.includes("009_page_kind.sql")) console.log("hint: existing pages have no page kind yet. Run `node src/cli.ts backfill-kind` once so that folders written earlier show as folders (ADR-0017).");
        if (result.applied.includes("018_page_tags.sql")) console.log("hint: existing pages have no tags yet. Run `node src/cli.ts backfill-tags` once so that workspace Timelines can filter them by tag (ADR-0051).");
        if (result.applied.includes("025_page_title_key.sql")) console.log("hint: existing pages have no title key yet. Run `node src/cli.ts backfill-title-keys` once, and again after the last older server instance stops, so that search finds their exact titles through an index (it finds them without, more slowly).");
        return 0;
      }
      case "backfill-kind": {
        const raw = values.batch;
        if (raw !== undefined && (!/^[1-9]\d{0,3}$/.test(raw) || Number(raw) > BACKFILL_BATCH_MAX)) fail(`--batch must be an integer from 1 to ${BACKFILL_BATCH_MAX} (default ${BACKFILL_BATCH_DEFAULT})`);
        const result = await backfillPageKind(db, raw === undefined ? {} : { batchSize: Number(raw) });
        console.log(JSON.stringify(result));
        return 0;
      }
      case "backfill-tags": {
        const raw = values.batch;
        if (raw !== undefined && (!/^[1-9]\d{0,3}$/.test(raw) || Number(raw) > BACKFILL_BATCH_MAX)) fail(`--batch must be an integer from 1 to ${BACKFILL_BATCH_MAX} (default ${BACKFILL_BATCH_DEFAULT})`);
        const result = await backfillPageTags(db, raw === undefined ? {} : { batchSize: Number(raw) });
        console.log(JSON.stringify(result));
        return 0;
      }
      case "backfill-title-keys": {
        const raw = values.batch;
        if (raw !== undefined && (!/^[1-9]\d{0,3}$/.test(raw) || Number(raw) > BACKFILL_BATCH_MAX)) fail(`--batch must be an integer from 1 to ${BACKFILL_BATCH_MAX} (default ${BACKFILL_BATCH_DEFAULT})`);
        const result = await backfillTitleKeys(db, raw === undefined ? {} : { batchSize: Number(raw) });
        console.log(JSON.stringify(result));
        return 0;
      }
      case "create-user": {
        if (values.username !== undefined) {
          const out = values.out ?? fail("--out is required with --username: the temporary password is written only to that file");
          const { userId } = await withSecretFile(out, (beforeCommit) => createPasswordAccount(db, { username: values.username!, displayName: values.name ?? fail("--name is required"), ...(values.email ? { email: values.email } : {}), actorId: null }, config, { beforeCommit }));
          console.log(userId);
          return 0;
        }
        const { id } = await createUser(db, { name: values.name ?? fail("--name is required"), ...(values.email ? { email: values.email } : {}) }, config);
        console.log(id);
        return 0;
      }
      case "create-workspace": {
        const { id } = await createWorkspace(db, { name: values.name ?? fail("--name is required"), exportRestricted: values["export-restricted"] === true, ...(values.owner ? { ownerId: values.owner } : {}) }, config);
        console.log(id);
        return 0;
      }
      case "add-member": {
        await addMember(db, { workspaceId: values.workspace ?? fail("--workspace is required"), userId: values.user ?? fail("--user is required"), role: values.role ?? fail("--role is required") }, config);
        console.log("ok");
        return 0;
      }
      case "maintenance": {
        const blobs = config.blobStore === "postgres" ? new PgBlobStore(db) : new FsBlobStore(config.blobDir);
        const result = await runMaintenance(db, { revisionRetentionDays: config.revisionRetentionDays, inactiveAccountDays: config.inactiveAccountDays, blobs });
        console.log(JSON.stringify(result));
        return 0;
      }
      case "feedback": {
        const rows = await listFeedback(db, since ? { since } : {});
        if (sub === "export") {
          if (values.json !== true) fail("feedback export needs --json (the only format)");
          console.log(safeJson(rows.map((r) => (r.diagnostics ? { ...r, diagnostics: { log: r.diagnostics.log.map(printable) } } : r))));
        } else console.log(rows.length === 0 ? "no feedback" : rows.map(formatFeedback).join("\n\n"));
        return 0;
      }
      case "create-token": {
        const days = values["expires-days"];
        if (days !== undefined && !/^[1-9]\d{0,4}$/.test(days)) fail("--expires-days must be a positive integer");
        const { tokenId } = await createToken(db, {
          userId: values.user ?? fail("--user is required"),
          outFile: values.out ?? fail("--out is required: the token is written only to that file"),
          ...(values.label ? { label: values.label } : {}),
          ...(days === undefined ? {} : { expiresInDays: Number(days) }),
        });
        console.log(tokenId);
        return 0;
      }
      case "reset-password": {
        if ((values.user === undefined) === (values.username === undefined)) fail("give one of --user <id> or --username <name>");
        const out = values.out ?? fail("--out is required: the temporary password is written only to that file");
        await withSecretFile(out, async (beforeCommit) => {
          const result = await resetPassword(db, { ...(values.user ? { userId: values.user } : { username: values.username! }), actorId: null, allowAdmin: true }, { beforeCommit });
          return result.ok ? result : fail("no account with a password matches");
        });
        console.log(`wrote ${out}`);
        return 0;
      }
      case "list-admins": {
        const admins = await listAdmins(db);
        console.log(admins.length === 0 ? "no server admins" : admins.map((a) => printable(`${a.id}\t${a.displayName}\t${a.username ?? "-"}`)).join("\n"));
        return 0;
      }
      case "make-admin": {
        const made = await makeAdmin(db, values.user ?? fail("--user is required"));
        console.log(made ? "ok" : "already a server admin");
        return 0;
      }
      case "remove-admin": {
        const removed = await removeAdmin(db, values.user ?? fail("--user is required"));
        console.log(removed ? "ok" : "not a server admin");
        return 0;
      }
      case "revoke-token": {
        const tokenId = values["token-id"] ?? fail("--token-id is required");
        const revoked = await db.tx((tx) => revokeToken(tx, tokenId));
        console.log(revoked ? "revoked" : "no active token with that ID");
        return revoked ? 0 : 1;
      }
      case "backup": {
        const out = values.out ?? fail("--out is required");
        if (!isPglite(db)) fail("backup is for a PGlite server; back up PostgreSQL with pg_dump (see docs/deploy/self-host.md)");
        const exists = (path: string) => access(path).then(() => true, () => false);
        if (await exists(out)) fail(`${out} already exists; choose a new name`);
        // Written under a temporary name and linked into place once whole and on disk: `out` never exists half written.
        const partial = `${out}.partial`;
        const handle = await open(partial, "wx", 0o600).catch((error: NodeJS.ErrnoException) => (error.code === "EEXIST" ? fail(`${partial} exists (an unfinished backup?); delete it or choose a new name`) : Promise.reject(error)));
        try {
          // `flush`: synced to disk before the stream closes the file.
          await pipeline(await startBackup(db as PgliteDatabase, config.blobStore === "fs" ? config.blobDir : undefined, pkg.version), handle.createWriteStream({ flush: true }));
          await link(partial, out).catch((error: NodeJS.ErrnoException) => (error.code === "EEXIST" ? fail(`${out} already exists; choose a new name`) : Promise.reject(error)));
        } finally {
          await unlink(partial).catch(() => undefined);
        }
        console.log(`wrote ${out}`);
        return 0;
      }
      default:
        console.error(`unknown command: ${command}\n\n${USAGE}`);
        return 2;
    }
  } finally {
    await db.close();
  }
}

/**
 * ADR-0067 rule 9's order: the secret is made and hashed, then written (`wx`, 0600, synced) before the commit; a file that
 * cannot be written stops with nothing changed, and a commit that fails deletes the file.
 */
async function withSecretFile<T>(out: string, run: (beforeCommit: (secret: string) => Promise<void>) => Promise<T>): Promise<T> {
  let written = false;
  try {
    return await run(async (secret) => {
      await writeSecretFile(out, `${secret}\n`);
      written = true;
    });
  } catch (error) {
    if (written) await unlink(out).catch(() => undefined);
    throw error;
  }
}

/** `--since`: a date or ISO time, or an age like `7d` or `12h`. */
function sinceFrom(raw: string): Date {
  const age = /^([1-9]\d{0,4})([dh])$/.exec(raw);
  if (age) return new Date(Date.now() - Number(age[1]) * (age[2] === "d" ? 86_400_000 : 3_600_000));
  const at = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(raw) ? new Date(raw) : null;
  if (!at || Number.isNaN(at.getTime())) fail("--since must be a date (2026-10-27), an ISO time, or an age like 7d or 12h");
  return at!;
}

/** Messages are typed by strangers: control characters (terminal escapes) never reach the terminal as such. */
const printable = (text: string): string => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
const safeJson = (value: unknown): string => JSON.stringify(value, null, 2).replace(/[\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

function formatFeedback(row: FeedbackRow): string {
  const context = row.context ? Object.entries(row.context).map(([k, v]) => `${k}=${v}`).join(" ") : "";
  const head = [row.createdAt, row.kind, row.email ?? "-", row.accountId ? `account ${row.accountId}` : "anonymous", context, row.diagnostics ? `log: ${row.diagnostics.log.length} lines` : ""].filter((x) => x !== "").join("  ");
  return `${printable(head)}\n${printable(row.message).replace(/^/gm, "    ")}`;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  const message = error instanceof Error ? error.message : "unknown error";
  // Messages may quote driver errors; never let a connection string through.
  console.error(`error: ${message.replace(/postgres(ql)?:\/\/\S+/g, "postgres://[redacted]")}`);
  process.exitCode = error instanceof AdminError || error instanceof ConfigError || (error instanceof ApiError && error.code === "quota_exceeded") || (error as { code?: string }).code === "ERR_PARSE_ARGS_UNKNOWN_OPTION" ? 2 : 1;
}
