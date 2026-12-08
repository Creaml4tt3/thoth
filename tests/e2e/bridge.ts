/**
 * E2E dev bridge (test infrastructure only). Serves the built desktop UI
 * (`apps/desktop/dist`) and relays `/call` to the real Rust host harness
 * (`thoth-host-stdio`) over JSON lines, so a real browser drives the real UI
 * against the real Rust ports. Listens on 127.0.0.1 only and requires a
 * per-run random token on every call and event stream.
 */
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import { StdioTransport, type StdioTransportOptions } from "@thoth/platform/stdio";
import { HostCallError, encodeBase64, decodeBase64 } from "@thoth/platform/remote";
import type { CommandName, VaultChangedEvent } from "@thoth/platform";

const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };
/**
 * Commands whose result is raw bytes. Every other result (including `api.call`, whose response body is UTF-8 text)
 * is JSON. Request bytes (`fs.write`, `source.temp.write`, `api.call`, `agent.fs.write`, `agent.start`, `agent.history.write`) are forwarded
 * for any command.
 */
const BYTE_RESULTS = new Set<string>(["fs.read", "source.file.read", "agent.fs.read", "agent.history.read", "image.read", "history.read"]);

export interface Bridge {
  url: string;
  token: string;
  /** The host's home folder: the one given in `host.env.HOME`, else the temporary one the transport made. */
  home: string;
  /** The page script that injects the bridge platform before the app starts. */
  initScript: string;
  /** Closes the handles `window` opened, as the desktop shell does when that window's page starts loading. */
  release(window: string): Promise<void>;
  /**
   * Holds the next call of `command` until `release()`, so a test can act while an operation is provably still
   * running (for example: cancel an import mid-run). `when` picks which call (by its arguments). `reached` resolves
   * once the held call has arrived.
   */
  holdNext(command: CommandName, when?: (args: Record<string, unknown>) => boolean): { reached: Promise<void>; release(): void };
  close(): Promise<void>;
}

async function body(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * `port`: listen there (a restart on the same origin keeps the browser's storage); a free one by default. Without `dist`
 * it serves only the calls, events and `__bridge__.js`, for a dev server in front of it (`pnpm proto`).
 */
export async function startBridge(options: { dist?: string; bridgeDir: string; host: StdioTransportOptions; port?: number }): Promise<Bridge> {
  // Harness events such as `browser.open` go to the test (options.host.onHostEvent), never to the page. Connected apps'
  // events (ADR-0021) go to the pages too, as the desktop shell sends them to its windows.
  const streams = new Set<ServerResponse>();
  const transport = new StdioTransport({
    ...options.host,
    onHostEvent: (event, payload) => {
      if (event === "mcp.request" || event === "mcp.pending" || event === "mcp.proposals" || event === "mcp.memories" || event === "update.progress") for (const res of streams) res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
      options.host.onHostEvent?.(event, payload);
    },
  });
  const token = randomBytes(24).toString("hex");
  let hold: { command: CommandName; when: (args: Record<string, unknown>) => boolean; arrive(): void; gate: Promise<void> } | null = null;
  // The vaults each window opened. The desktop shell releases a window's handles when its page starts loading
  // (`on_page_load` → `Host::detach`), so a reloaded page never meets its old page's index connection, which may still
  // hold the write lock; the bridge does the same when it serves a window's page.
  const opened = new Map<string, Set<string>>();
  const releaseWindow = async (owner: string) => {
    const handles = opened.get(owner);
    if (!handles) return;
    opened.delete(owner);
    for (const vault of handles) await transport.as(owner).call("vault.close", { vault }).catch(() => undefined);
  };
  const unlisten = await transport.listen("vault.changed", (event: VaultChangedEvent) => {
    for (const res of streams) res.write(`data: ${JSON.stringify(event)}\n\n`);
  });

  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname === "/call" && req.method === "POST") {
        if (req.headers["x-thoth-bridge"] !== token) return void res.writeHead(403).end();
        const { command, args, bytes, owner } = JSON.parse(await body(req)) as { command: CommandName; args: never; bytes?: string; owner?: unknown };
        if (hold?.command === command && hold.when(args as Record<string, unknown>)) {
          const { arrive, gate } = hold;
          hold = null;
          arrive();
          await gate;
        }
        try {
          // Each page is its own window (ADR-0019): the host sees its id as the desktop shell's webview label.
          const caller = typeof owner === "string" ? transport.as(owner) : transport;
          const result = await caller.call(command, args, bytes === undefined ? undefined : decodeBase64(bytes));
          const window = typeof owner === "string" ? owner : "";
          if (command === "vault.open") opened.set(window, (opened.get(window) ?? new Set()).add((result as { vault: string }).vault));
          if (command === "vault.close") opened.get(window)?.delete((args as { vault: string }).vault);
          const payload = BYTE_RESULTS.has(command) ? { ok: true, bytes: encodeBase64(result as Uint8Array) } : { ok: true, result };
          res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(payload));
        } catch (error) {
          const e = error instanceof HostCallError ? { code: error.code, message: error.message } : { code: "INTERNAL", message: String(error) };
          res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: false, error: e }));
        }
        return;
      }
      if (url.pathname === "/events") {
        if (url.searchParams.get("token") !== token) return void res.writeHead(403).end();
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
        res.write(": ready\n\n");
        streams.add(res);
        req.on("close", () => streams.delete(res));
        return;
      }
      if (url.pathname === "/__bridge__.js") {
        return void res.writeHead(200, { "content-type": "text/javascript" }).end(await readFile(join(options.bridgeDir, "__bridge__.js")));
      }
      const dist = options.dist;
      if (dist === undefined) return void res.writeHead(404).end();
      // Static files from dist only; anything else falls back to index.html.
      const file = normalize(join(dist, url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname)));
      const safe = file.startsWith(dist + sep) ? file : join(dist, "index.html");
      // A window's page starting to load (a reload, a restart on the same origin): its old handles go, as in the shell.
      // Only a browser's navigation counts: tools on the machine probe new local ports with a bare `GET /`, which would
      // otherwise close the open Private Space under the test.
      if (safe.endsWith(`${sep}index.html`) && req.headers["sec-fetch-mode"] === "navigate") await releaseWindow(url.searchParams.get("window") ?? "main");
      const data = await readFile(safe).catch(() => readFile(join(dist, "index.html")));
      res.writeHead(200, { "content-type": TYPES[extname(safe)] ?? "application/octet-stream" }).end(data);
    })().catch((error: unknown) => res.writeHead(500).end(String(error)));
  });
  await new Promise<void>((resolve) => server.listen(options.port ?? 0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Bridge failed to listen");
  const url = `http://127.0.0.1:${address.port}`;

  return {
    url,
    token,
    initScript: `window.__THOTH_PLATFORM__ = async () => (await import(${JSON.stringify(`${url}/__bridge__.js`)})).createHttpPlatform(${JSON.stringify(url)}, ${JSON.stringify(token)});`,
    release: releaseWindow,
    holdNext(command, when = () => true) {
      let arrive!: () => void;
      let release!: () => void;
      const reached = new Promise<void>((r) => (arrive = r));
      const gate = new Promise<void>((r) => (release = r));
      hold = { command, when, arrive, gate };
      return { reached, release };
    },
    home: options.host.env?.["HOME"] ?? transport.home!,
    async close() {
      unlisten();
      for (const res of streams) res.end();
      // The page may still hold keep-alive or event-stream sockets; don't wait for them.
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await transport.close();
    },
  };
}
