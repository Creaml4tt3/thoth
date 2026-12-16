/**
 * ADR-0067 acceptance on a locally built image (plan Task 10), with plain `podman run` (or `docker run`) commands that
 * copy each published compose file's environment, volumes and 127.0.0.1 port mapping: no compose provider is needed, so
 * the compose files themselves are not exercised here (password-deploy.test.ts and compose.test.ts check their text).
 *
 *   podman build -t localhost/thoth-server:adr0067 -f apps/server/Containerfile .
 *   node apps/server/scripts/acceptance-password.ts [--engine podman|docker] [--image localhost/thoth-server:adr0067]
 *
 * The browser is Chromium on the host (Playwright), at http://127.0.0.1:<port>: the server sees a bridge address, as
 * with a real install. Setup codes and passwords stay in this process and are never printed. Prints one line per check
 * and a Markdown table; exits 1 if any check failed. Removes its containers, volumes and network.
 */
import { chromium, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as netServer } from "node:net";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { engine: { type: "string", default: "podman" }, image: { type: "string", default: "localhost/thoth-server:adr0067" } } });
const ENGINE = values.engine!;
const IMAGE = values.image!;
const TAG = `thoth-acc-${randomBytes(3).toString("hex")}`;
const results: { run: string; check: string; ok: boolean; note: string }[] = [];

/** Runs the engine. Errors name the subcommand only: the arguments hold test passwords. */
const sh = (args: string[], options: { allowFail?: boolean; timeoutMs?: number } = {}): string => {
  try {
    return execFileSync(ENGINE, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: options.timeoutMs ?? 300_000 });
  } catch (error) {
    if (options.allowFail) return String((error as { stdout?: string }).stdout ?? "");
    throw new Error(`${ENGINE} ${args[0]} failed (status ${(error as { status?: number }).status ?? "?"})`);
  }
};
/** A container's log, stdout and stderr together (a startup failure goes to stderr), pino's JSON lines as their `msg`. */
const allLogs = (name: string): string =>
  execFileSync("sh", ["-c", `"$0" logs "$1" 2>&1`, ENGINE, name], { encoding: "utf8" })
    .split("\n")
    .map((line) => {
      try {
        const msg = (JSON.parse(line) as { msg?: unknown }).msg;
        return typeof msg === "string" ? msg : line;
      } catch {
        return line;
      }
    })
    .join("\n");
function record(run: string, check: string, ok: boolean, note = ""): void {
  results.push({ run, check, ok, note });
  console.log(`${ok ? "PASS" : "FAIL"}  ${run}: ${check}${note ? ` (${note})` : ""}`);
}
const secret = () => `acceptance ${randomBytes(12).toString("base64url")} passphrase`;

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = netServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const a = probe.address();
      probe.close(() => (typeof a === "object" && a ? resolve(a.port) : reject(new Error("no port"))));
    });
  });
}

async function waitHealthy(url: string, name: string): Promise<void> {
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`${url}/api/v1/capabilities`)).ok) return;
    } catch {}
    const state = sh(["inspect", "-f", "{{.State.Running}}", name], { allowFail: true }).trim();
    if (state === "false") throw new Error(`${name} exited`);
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${name} did not answer`);
}

const created: { containers: string[]; volumes: string[]; networks: string[] } = { containers: [], volumes: [], networks: [] };
function cleanup(): void {
  for (const c of created.containers) sh(["rm", "-f", "-t", "5", c], { allowFail: true });
  for (const v of created.volumes) sh(["volume", "rm", "-f", v], { allowFail: true });
  for (const n of created.networks) sh(["network", "rm", "-f", n], { allowFail: true });
}

/** compose.yaml's postgres service, on its own network; returns the server's DATABASE_URL. */
async function startPostgres(run: string): Promise<{ network: string; databaseUrl: string }> {
  const network = `${TAG}-${run}`;
  sh(["network", "create", network]);
  created.networks.push(network);
  const password = randomBytes(24).toString("hex");
  const volume = `${TAG}-${run}-pgdata`;
  created.volumes.push(volume);
  const name = `${TAG}-${run}-postgres`;
  created.containers.push(name);
  sh(["run", "-d", "--name", name, "--network", network, "--network-alias", "postgres", "-e", "POSTGRES_USER=thoth", "-e", "POSTGRES_DB=thoth", "-e", `POSTGRES_PASSWORD=${password}`, "-v", `${volume}:/var/lib/postgresql`, "docker.io/library/postgres:18-alpine"]);
  for (let i = 0; i < 60; i++) {
    if (sh(["exec", name, "pg_isready", "-U", "thoth", "-d", "thoth"], { allowFail: true }).includes("accepting")) return { network, databaseUrl: `postgres://thoth:${password}@postgres:5432/thoth` };
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("postgres did not start");
}

interface Server {
  name: string;
  url: string;
  port: number;
  stop(): void;
}

/** The server container as a compose file runs it: `env` is its environment, `-p 127.0.0.1:<port>:8080`. */
async function startServer(run: string, env: Record<string, string>, options: { network?: string; volume?: [string, string]; envFile?: string; suffix?: string } = {}): Promise<Server> {
  const port = await freePort();
  const name = `${TAG}-${run}-server${options.suffix ?? ""}`;
  created.containers.push(name);
  const args = ["run", "-d", "--name", name, "-p", `127.0.0.1:${port}:8080`];
  if (options.network) args.push("--network", options.network);
  if (options.volume) {
    if (!created.volumes.includes(options.volume[0])) created.volumes.push(options.volume[0]);
    args.push("-v", `${options.volume[0]}:${options.volume[1]}`);
  }
  if (options.envFile) args.push("--env-file", options.envFile);
  for (const [k, v] of Object.entries(env)) args.push("-e", `${k}=${v}`);
  sh([...args, IMAGE]);
  const url = `http://127.0.0.1:${port}`;
  await waitHealthy(url, name);
  return { name, url, port, stop: () => void sh(["rm", "-f", "-t", "30", name], { allowFail: true }) };
}

/** compose.pglite.yaml's `server` environment with every `${THOTH_...:-}` unset, i.e. passed as empty. */
const PGLITE_ENV = (over: Record<string, string> = {}) => ({ DATABASE_URL: "pglite:///data/db", BLOB_DIR: "/data/blobs", HOST: "0.0.0.0", PORT: "8080", ADMIN_PAGE: "", PUBLIC_URL: "", TRUST_PROXY: "", PASSWORD_SIGNIN: "", ADMIN_USERNAME: "", ADMIN_PASSWORD: "", ...over });
/** compose.yaml's `server` environment, likewise. */
const POSTGRES_ENV = (databaseUrl: string, over: Record<string, string> = {}) => ({ DATABASE_URL: databaseUrl, BLOB_DIR: "/data/blobs", HOST: "0.0.0.0", PORT: "8080", ADMIN_PAGE: "", PUBLIC_URL: "", TRUST_PROXY: "", PASSWORD_SIGNIN: "", ADMIN_USERNAME: "", ADMIN_PASSWORD: "", ...over });

const setupCode = (name: string): string | undefined => /admin setup code \(single use, 1 hour\): (\S+)\. Open (\S+)\/admin\/setup and enter it\./.exec(allLogs(name))?.[1];

/** A loopback listener standing in for the desktop app's redirect. */
async function listener(): Promise<{ callback: string; received: URLSearchParams[]; close(): void }> {
  const port = await freePort();
  const callback = `http://127.0.0.1:${port}/callback`;
  const received: URLSearchParams[] = [];
  const http = createServer((req, res) => {
    const u = new URL(req.url ?? "/", callback);
    if (u.pathname === "/callback") received.push(u.searchParams);
    res.writeHead(200, { "content-type": "text/html" }).end("<p>ok</p>");
  });
  await new Promise<void>((r) => http.listen(port, "127.0.0.1", r));
  return { callback, received, close: () => http.close() };
}

/** The desktop client's sign-in in Chromium: authorize, the form, the change step when asked; true when a code redeems. */
async function desktopSignIn(page: Page, server: Server, username: string, password: string, newPassword: string): Promise<boolean> {
  const l = await listener();
  try {
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const q = new URLSearchParams({ response_type: "code", client_id: "thoth-desktop", redirect_uri: l.callback, code_challenge: challenge, code_challenge_method: "S256", state: "acc", provider: "password" });
    await page.goto(`${server.url}/auth/authorize?${q}`);
    await page.getByLabel("Username").fill(username);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForLoadState();
    if (await page.getByLabel("New password again").isVisible().catch(() => false)) {
      await page.getByLabel("New password", { exact: true }).fill(newPassword);
      await page.getByLabel("New password again").fill(newPassword);
      await page.getByRole("button", { name: "Save and continue" }).click();
    }
    await page.waitForURL(`${l.callback}?**`, { timeout: 15_000 });
    const got = l.received.find((p) => p.get("state") === "acc");
    if (!got || got.get("iss") !== server.url) return false;
    const res = await fetch(`${server.url}/auth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", client_id: "thoth-desktop", code: got.get("code")!, redirect_uri: l.callback, code_verifier: verifier }) });
    return res.status === 200 && Boolean(((await res.json()) as { access_token?: string }).access_token);
  } catch {
    return false;
  } finally {
    l.close();
  }
}

const providers = async (url: string, headers: Record<string, string> = {}): Promise<string[]> => {
  const caps = (await (await fetch(`${url}/api/v1/capabilities`, { headers })).json()) as { signIn?: { providers?: { id: string }[] } };
  return (caps.signIn?.providers ?? []).map((p) => p.id);
};

/** Path B: the code from the log, the setup page in Chromium, then the new admin signs in like the desktop app. */
async function setupCodePath(run: string, server: Server, page: Page): Promise<void> {
  const code = setupCode(server.name);
  record(run, "setup code line in the log", code !== undefined);
  if (!code) return;
  await page.goto(`${server.url}/admin/setup`);
  await page.getByLabel("Setup code").fill(code);
  await page.getByLabel("Display name").fill("Pat Admin");
  await page.getByLabel("Username").fill("pat");
  const pw = secret();
  await page.getByLabel("Password", { exact: true }).fill(pw);
  await page.getByLabel("Password again").fill(pw);
  await page.getByRole("button", { name: "Create the admin account" }).click();
  const made = await page.getByRole("link", { name: "Sign in to the admin page" }).isVisible({ timeout: 10_000 }).catch(() => false);
  record(run, "setup page from the host browser makes the admin", made);
  record(run, "password provider listed once an account exists", (await providers(server.url)).includes("password"));
  record(run, "the admin signs in as the desktop app (code redeems)", await desktopSignIn(page, server, "pat", pw, secret()));
}

/** Path A: ADMIN_PASSWORD made the admin before listening; it signs in, must change; restart with it set is ignored. */
async function adminPasswordPath(run: string, server: Server, page: Page, username: string, pw: string): Promise<void> {
  const log = allLogs(server.name);
  record(run, "ADMIN_PASSWORD: created line, no setup code", log.includes(`Created the admin account "${username}" from ADMIN_PASSWORD.`) && setupCode(server.name) === undefined);
  record(run, "ADMIN_PASSWORD value never in the log", !log.includes(pw));
  record(run, "ADMIN_PASSWORD admin signs in, change step, code redeems", await desktopSignIn(page, server, username, pw, secret()));
}

async function main(): Promise<void> {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  try {
    // The blocklist and its notice ship in the image.
    const files = sh(["run", "--rm", "--entrypoint", "ls", IMAGE, "/app/apps/server/assets"]);
    record("image", "password-blocklist.txt and its LICENSE in the image", files.includes("password-blocklist.txt") && files.includes("password-blocklist.LICENSE"));

    // compose.pglite.yaml, documented defaults: path B.
    {
      const run = "pglite";
      const s = await startServer(run, PGLITE_ENV(), { volume: [`${TAG}-${run}-data`, "/data"] });
      record(run, "starts with every THOTH_* unset (passed empty)", true);
      await setupCodePath(run, s, page);
      s.stop();
    }
    // compose.pglite.yaml with THOTH_ADMIN_PASSWORD; then restart with it still set; then removed and checked.
    {
      const run = "pglite-adminpw";
      const pw = secret();
      const volume: [string, string] = [`${TAG}-${run}-data`, "/data"];
      const s = await startServer(run, PGLITE_ENV({ ADMIN_PASSWORD: pw }), { volume });
      await adminPasswordPath(run, s, page, "admin", pw);
      s.stop();
      const again = await startServer(run, PGLITE_ENV({ ADMIN_PASSWORD: pw }), { volume, suffix: "-2" });
      record(run, "restart with ADMIN_PASSWORD set: ignored, says so", allLogs(again.name).includes("ADMIN_PASSWORD is ignored: an admin exists. Remove it."));
      again.stop();
      const removed = await startServer(run, PGLITE_ENV(), { volume, suffix: "-3" });
      const check = sh(["exec", removed.name, "sh", "-c", '[ -z "${ADMIN_PASSWORD:-}" ] && echo "ADMIN_PASSWORD is not set" || echo "ADMIN_PASSWORD is still set"']).trim();
      record(run, "the guide's check command after removal", check === "ADMIN_PASSWORD is not set");
      removed.stop();
    }
    // compose.yaml (PostgreSQL), documented defaults: path B.
    {
      const run = "postgres";
      const { network, databaseUrl } = await startPostgres(run);
      const s = await startServer(run, POSTGRES_ENV(databaseUrl), { network, volume: [`${TAG}-${run}-blobs`, "/data/blobs"] });
      await setupCodePath(run, s, page);
      s.stop();
    }
    // compose.yaml with THOTH_ADMIN_USERNAME and THOTH_ADMIN_PASSWORD; a too-short value fails startup naming the variable.
    {
      const run = "postgres-adminpw";
      const { network, databaseUrl } = await startPostgres(run);
      const short = "short-" + randomBytes(3).toString("hex");
      const bad = `${TAG}-${run}-bad`;
      created.containers.push(bad);
      sh(["run", "--name", bad, "--network", network, ...Object.entries(POSTGRES_ENV(databaseUrl, { ADMIN_PASSWORD: short })).flatMap(([k, v]) => ["-e", `${k}=${v}`]), IMAGE], { allowFail: true, timeoutMs: 60_000 });
      const badLog = allLogs(bad);
      record(run, "a too-short ADMIN_PASSWORD fails startup, names the variable, not the value", badLog.includes("ADMIN_PASSWORD") && !badLog.includes(short) && sh(["inspect", "-f", "{{.State.ExitCode}}", bad]).trim() !== "0");
      const pw = secret();
      const s = await startServer(run, POSTGRES_ENV(databaseUrl, { ADMIN_USERNAME: "ada", ADMIN_PASSWORD: pw }), { network, volume: [`${TAG}-${run}-blobs`, "/data/blobs"] });
      await adminPasswordPath(run, s, page, "ada", pw);
      s.stop();
    }
    // compose.external.yaml with server.env.example: its PASSWORD lines uncommented, DATABASE_URL pointed at a local
    // PostgreSQL, the example OIDC provider left out (it is not reachable here). PUBLIC_URL https + TRUST_PROXY=true:
    // requests carry the proxy's X-Forwarded-Proto.
    {
      const run = "external";
      const { network, databaseUrl } = await startPostgres(run);
      const pw = secret();
      const example = readFileSync(new URL("../../../server.env.example", import.meta.url), "utf8")
        .split("\n")
        .filter((l) => !/^OIDC_/.test(l))
        .map((l) => (l.startsWith("DATABASE_URL=") ? `DATABASE_URL=${databaseUrl}` : l.startsWith("# ADMIN_PASSWORD=") ? `ADMIN_PASSWORD=${pw}` : l.startsWith("# ADMIN_USERNAME=") ? l.slice(2) : l))
        .join("\n");
      const envFile = `/tmp/${TAG}-server.env`;
      execFileSync("sh", ["-c", `umask 077 && cat > ${envFile}`], { input: example });
      try {
        const s = await startServer(run, { BLOB_DIR: "/data/blobs", HOST: "0.0.0.0", PORT: "8080" }, { network, envFile, volume: [`${TAG}-${run}-blobs`, "/data/blobs"] });
        record(run, "env_file passes ADMIN_PASSWORD: created line", allLogs(s.name).includes('Created the admin account "admin" from ADMIN_PASSWORD.'));
        record(run, "password listed behind the proxy (X-Forwarded-Proto: https)", (await providers(s.url, { "x-forwarded-proto": "https" })).includes("password"));
        s.stop();
      } finally {
        execFileSync("rm", ["-f", envFile]);
      }
    }
    // The trial profile: no password provider, ADMIN_PASSWORD ignored with a warning.
    {
      const run = "trial";
      const { network, databaseUrl } = await startPostgres(run);
      const s = await startServer(run, POSTGRES_ENV(databaseUrl, { THOTH_PROFILE: "trial", ADMIN_PASSWORD: secret() }), { network });
      record(run, "ADMIN_PASSWORD ignored with a warning", allLogs(s.name).includes("ADMIN_PASSWORD and ADMIN_USERNAME are ignored on the trial."));
      record(run, "no password provider", !(await providers(s.url)).includes("password"));
      s.stop();
    }
  } finally {
    await browser.close();
    cleanup();
  }
  console.log(`\n| Run | Check | Result |\n| --- | --- | --- |`);
  for (const r of results) console.log(`| ${r.run} | ${r.check} | ${r.ok ? "pass" : "FAIL"}${r.note ? `: ${r.note}` : ""} |`);
  if (results.some((r) => !r.ok)) process.exitCode = 1;
}

process.on("SIGINT", () => {
  cleanup();
  process.exit(130);
});
main().catch((error) => {
  cleanup();
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
