/**
 * `pnpm proto`: the real desktop UI in a browser, on the real Rust host, with Vite's hot reload, for trying redesign
 * mock-ups (docs/dev/prototype.md). Dev-only: the e2e bridge and this script's Vite plugin are never in the app bundle.
 *
 *   pnpm proto [--seed full|empty|<folder in scripts/proto/seeds>] [--fresh] [--no-open] [--port 1430]
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, realpath, rm } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { startBridge } from "../tests/e2e/bridge.ts";
import { buildBridgeBundle } from "../tests/e2e/setup.ts";
import { REPO, buildHarness } from "../tests/ports/harness.ts";

const DESKTOP = join(REPO, "apps", "desktop");
const SEEDS = join(REPO, "scripts", "proto", "seeds");
/** apps/desktop/src/app/last-space.ts: the Private Space the main window opens at launch. */
const LAST_SPACE = "thoth.desktop.lastSpace";

// The few Vite calls used here: vite is a dependency of apps/desktop only, so it is loaded from there, untyped.
type Next = (error?: unknown) => void;
interface ViteServer {
  middlewares: { use(handler: (req: IncomingMessage, res: ServerResponse, next: Next) => void): void };
  listen(): Promise<unknown>;
  close(): Promise<void>;
}
interface Vite {
  createServer(config: Record<string, unknown>): Promise<ViteServer>;
}

const { values } = parseArgs({ options: { seed: { type: "string", default: "full" }, fresh: { type: "boolean", default: false }, "no-open": { type: "boolean", default: false }, port: { type: "string", default: "1430" } } });
const seed = values.seed;
// 1430 by default, so the browser keeps the page's storage between runs; not 1420, so `pnpm tauri dev` can run beside it.
const PORT = Number(values.port);
if (!Number.isInteger(PORT) || PORT < 1024 || PORT > 65535) {
  console.error(`--port must be a number from 1024 to 65535.`);
  process.exit(1);
}
if (!/^[a-z0-9-]+$/.test(seed) || !existsSync(join(SEEDS, seed))) {
  console.error(`No seed "${seed}" in scripts/proto/seeds/.`);
  process.exit(1);
}

// One scratch folder per seed (git-ignored), so switching seeds keeps each one's edits.
const scratch = join(REPO, ".tmp", "proto", seed);
if (values.fresh) await rm(scratch, { recursive: true, force: true });
const fresh = !existsSync(join(scratch, "space"));
await mkdir(join(scratch, "data"), { recursive: true });
if (fresh) await cp(join(SEEDS, seed), join(scratch, "space"), { recursive: true, filter: (from) => basename(from) !== ".gitkeep" });
await mkdir(join(scratch, "space"), { recursive: true });
const space = await realpath(join(scratch, "space"));

const binary = await buildHarness();
const bridgeDir = buildBridgeBundle();
// No HOME given: the transport makes a temporary home for the host, refuses the real one, and removes it on close.
const bridge = await startBridge({ bridgeDir, host: { binary, pickVault: space, allowRoots: [space], dataDir: join(scratch, "data") } });

/**
 * Before the app starts: the bridge platform (same origin, through Vite's proxy), the prototype flag (see
 * apps/desktop/src/platform/proto.ts), and the space to open, once it is a Private Space; before that (the `empty`
 * seed), none, so the first-run screen shows.
 */
const initScript = () =>
  [
    "window.__THOTH_PROTO__ = true;",
    `window.__THOTH_PLATFORM__ = async () => (await import("/__bridge__.js")).createHttpPlatform(location.origin, ${JSON.stringify(bridge.token)});`,
    existsSync(join(space, ".thoth")) ? `localStorage.setItem(${JSON.stringify(LAST_SPACE)}, ${JSON.stringify(space)});` : `localStorage.removeItem(${JSON.stringify(LAST_SPACE)});`,
  ].join("\n");

const vite = (await import(pathToFileURL(createRequire(join(DESKTOP, "package.json")).resolve("vite")).href)) as Vite;
const server = await vite.createServer({
  root: DESKTOP,
  configFile: join(DESKTOP, "vite.config.ts"),
  server: { host: "127.0.0.1", port: PORT, strictPort: true, proxy: { "^/(call|events|__bridge__\\.js)(\\?.*)?$": { target: bridge.url } } },
  plugins: [
    {
      name: "thoth-proto",
      apply: "serve",
      configureServer(dev: ViteServer) {
        // A page starting to load (a reload, hot reload's full reload) releases its window's old handles, as the shell does.
        dev.middlewares.use((req, _res, next) => {
          if (req.headers["sec-fetch-mode"] !== "navigate") return next();
          const window = new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("window") ?? "main";
          bridge.release(window).then(() => next(), next);
        });
      },
      transformIndexHtml: () => [{ tag: "script", children: initScript(), injectTo: "head-prepend" }],
    },
  ],
});
await server.listen();

let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  await Promise.allSettled([server.close(), bridge.close()]);
  process.exit(0);
};
process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());

const url = `http://127.0.0.1:${PORT}/`;
console.log(`\nThoth prototype (seed "${seed}"${fresh ? ", fresh" : ""}): ${url}\nCtrl+C stops it.\n`);
if (!values["no-open"]) {
  const [command, ...args] = process.platform === "darwin" ? ["open", url] : process.platform === "win32" ? ["cmd", "/c", "start", "", url] : ["xdg-open", url];
  spawn(command!, args, { stdio: "ignore", detached: true }).on("error", () => undefined).unref();
}
