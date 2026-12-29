/**
 * Port adapters over a `Transport` (ADR-008). The same classes run over Tauri
 * IPC in the desktop app and over the stdio harness in tests, so the shared
 * port contract suite exercises exactly the code the app ships.
 */
import type { AgentFiles, AgentHost } from "@thoth/agent-core";
import type { RandomAccessFile, SourceDirEntry, SourceHost, TempFile } from "@thoth/importer-core";
import type { DirEntry, FileStat, ScanEntry, SqlDriver, SqlRow, SqlValue, VaultFs, Writer } from "@thoth/local-store";
import type { ConnectedApps, Diagnostics, Links, MeaningModule, Modules, Platform, Servers, Updates, VaultConnection } from "./index.ts";
import type { HostErrorCode, MeaningBuildProgress, MeaningFillProgress, MeaningModuleStatus, MemoryHistoryChange, MemoryHistoryText, Transport, WireRow, WireValue } from "./ipc.ts";

/** An error returned by the host, re-thrown with its `code` (e.g. "EEXIST") like a Node errno error. */
export class HostCallError extends Error {
  readonly code: HostErrorCode;

  constructor(code: HostErrorCode, message: string) {
    super(message);
    this.name = "HostCallError";
    this.code = code;
  }
}

/** True for a `{ code, message }` error object returned by a host. */
export function isHostErrorShape(value: unknown): value is { code: HostErrorCode; message: string } {
  return typeof value === "object" && value !== null && typeof (value as { code?: unknown }).code === "string" && typeof (value as { message?: unknown }).message === "string";
}

/** Largest single `source.file.read` the host accepts; larger port reads are split. */
export const MAX_HOST_READ = 16 * 1024 * 1024;

// ------------------------------------------------------------------ wire values

const SAFE = BigInt(Number.MAX_SAFE_INTEGER);

export function toWire(value: SqlValue): WireValue {
  if (value === null || typeof value === "string" || typeof value === "number") return value;
  if (typeof value === "bigint") return { $bigint: value.toString() };
  if (value instanceof Uint8Array) return { $bytes: encodeBase64(value) };
  throw new TypeError("Unsupported SQL parameter type");
}

/** Integers within ±2^53 arrive as numbers (as `node:sqlite` returns them); larger ones as bigint. */
export function fromWire(value: WireValue): SqlValue {
  if (value === null || typeof value === "string" || typeof value === "number") return value;
  if ("$bigint" in value) {
    const big = BigInt(value.$bigint);
    return big >= -SAFE && big <= SAFE ? Number(big) : big;
  }
  return decodeBase64(value.$bytes);
}

function fromWireRow(row: WireRow): SqlRow {
  const out: SqlRow = {};
  for (const [key, value] of Object.entries(row)) out[key] = fromWire(value);
  return out;
}

export function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function decodeBase64(text: string): Uint8Array {
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

// ----------------------------------------------------------------------- vault

export class RemoteVaultFs implements VaultFs {
  private readonly transport: Transport;
  private readonly vault: string;

  constructor(transport: Transport, vault: string) {
    this.transport = transport;
    this.vault = vault;
  }

  async stat(path: string): Promise<FileStat | undefined> {
    return (await this.transport.call("fs.stat", { vault: this.vault, path })) ?? undefined;
  }

  readFile(path: string): Promise<Uint8Array> {
    return this.transport.call("fs.read", { vault: this.vault, path });
  }

  async readFiles(paths: readonly string[]): Promise<(Uint8Array | null)[]> {
    const read = await this.transport.call("fs.readMany", { vault: this.vault, paths: [...paths] });
    return read.map((b64) => (b64 === null ? null : decodeBase64(b64)));
  }

  list(dir: string): Promise<DirEntry[]> {
    return this.transport.call("fs.list", { vault: this.vault, dir });
  }

  /** The whole walk in one round trip, instead of one per folder and per file. */
  scan(skipDirs: readonly string[], stats: boolean): Promise<ScanEntry[]> {
    return this.transport.call("fs.scan", { vault: this.vault, skipDirs: [...skipDirs], stats });
  }

  async mkdirp(dir: string): Promise<void> {
    await this.transport.call("fs.mkdirp", { vault: this.vault, dir });
  }

  async writeFile(path: string, data: Uint8Array, options: { exclusive?: boolean } = {}): Promise<void> {
    await this.transport.call("fs.write", { vault: this.vault, path, exclusive: options.exclusive ?? false }, data);
  }

  async rename(from: string, to: string, options: { noReplace?: boolean; replaceHash?: string; by?: Writer } = {}): Promise<void> {
    await this.transport.call("fs.rename", {
      vault: this.vault,
      from,
      to,
      noReplace: options.noReplace ?? false,
      ...(options.replaceHash === undefined ? {} : { replaceHash: options.replaceHash }),
      ...(options.by === undefined ? {} : { by: options.by }),
    });
  }

  async remove(path: string, { only }: { only?: "file" | "empty-directory" } = {}): Promise<void> {
    await this.transport.call("fs.remove", { vault: this.vault, path, ...(only ? { only } : {}) });
  }
}

/** `close()` does not close the vault; `VaultConnection.close()` does. */
export class RemoteSqlDriver implements SqlDriver {
  private readonly transport: Transport;
  private readonly vault: string;

  constructor(transport: Transport, vault: string) {
    this.transport = transport;
    this.vault = vault;
  }

  async exec(sql: string): Promise<void> {
    await this.transport.call("sql.exec", { vault: this.vault, sql });
  }

  run(sql: string, params: readonly SqlValue[] = []): Promise<{ changes: number }> {
    return this.transport.call("sql.run", { vault: this.vault, sql, params: params.map(toWire) });
  }

  async batch(statements: readonly (readonly [string, readonly SqlValue[]])[]): Promise<void> {
    await this.transport.call("sql.batch", { vault: this.vault, statements: statements.map(([sql, params]) => [sql, params.map(toWire)]) });
  }

  async all<T extends SqlRow = SqlRow>(sql: string, params: readonly SqlValue[] = []): Promise<T[]> {
    const rows = await this.transport.call("sql.all", { vault: this.vault, sql, params: params.map(toWire) });
    return rows.map(fromWireRow) as T[];
  }

  async get<T extends SqlRow = SqlRow>(sql: string, params: readonly SqlValue[] = []): Promise<T | undefined> {
    const row = await this.transport.call("sql.get", { vault: this.vault, sql, params: params.map(toWire) });
    return row ? (fromWireRow(row) as T) : undefined;
  }

  async close(): Promise<void> {}
}

// --------------------------------------------------------------------- sources

class RemoteFile implements RandomAccessFile {
  protected readonly transport: Transport;
  protected readonly handle: string;
  protected currentSize: number;
  private closed: Promise<void> | undefined;

  constructor(transport: Transport, handle: string, size: number) {
    this.transport = transport;
    this.handle = handle;
    this.currentSize = size;
  }

  get size(): number {
    return this.currentSize;
  }

  async read(position: number, length: number): Promise<Uint8Array> {
    if (!Number.isSafeInteger(position) || !Number.isSafeInteger(length) || position < 0 || length < 0) throw new RangeError("Invalid read range");
    if (this.closed) throw new Error("File is closed");
    if (length <= MAX_HOST_READ) return this.transport.call("source.file.read", { file: this.handle, position, length });
    // Split large reads; stop at end of file like a single positional read would.
    const out = new Uint8Array(length);
    let done = 0;
    while (done < length) {
      const chunk = await this.transport.call("source.file.read", { file: this.handle, position: position + done, length: Math.min(MAX_HOST_READ, length - done) });
      out.set(chunk, done);
      done += chunk.length;
      if (chunk.length === 0) break;
    }
    return done === length ? out : out.subarray(0, done);
  }

  close(): Promise<void> {
    this.closed ??= this.transport.call("source.file.close", { file: this.handle }).then(() => undefined);
    return this.closed;
  }
}

class RemoteTempFile extends RemoteFile implements TempFile {
  async write(position: number, data: Uint8Array): Promise<void> {
    if (!Number.isSafeInteger(position) || position < 0) throw new RangeError("Invalid write position");
    await this.transport.call("source.temp.write", { file: this.handle, position }, data);
    this.currentSize = Math.max(this.currentSize, position + data.length);
  }
}

export class RemoteSourceHost implements SourceHost {
  readonly rootKind: "file" | "directory";
  readonly label: string;
  readonly location: string;
  private readonly transport: Transport;
  private readonly source: string;
  private closed: Promise<void> | undefined;

  constructor(transport: Transport, opened: { source: string; rootKind: "file" | "directory"; label: string; location: string }) {
    this.transport = transport;
    this.source = opened.source;
    this.rootKind = opened.rootKind;
    this.label = opened.label;
    this.location = opened.location;
  }

  static async open(transport: Transport, location: string): Promise<RemoteSourceHost> {
    return new RemoteSourceHost(transport, await transport.call("source.open", { location }));
  }

  list(dir: string): Promise<SourceDirEntry[]> {
    return this.transport.call("source.list", { source: this.source, dir });
  }

  async open(path: string): Promise<RandomAccessFile> {
    const { file, size } = await this.transport.call("source.file.open", { source: this.source, path });
    return new RemoteFile(this.transport, file, size);
  }

  async createTemp(): Promise<TempFile> {
    const { file } = await this.transport.call("source.temp.create", { source: this.source });
    return new RemoteTempFile(this.transport, file, 0);
  }

  close(): Promise<void> {
    this.closed ??= this.transport.call("source.close", { source: this.source }).then(() => undefined);
    return this.closed;
  }
}

// -------------------------------------------------------------------- platform

/** The host's meaning-build event, from the platform's own event channel (the shell's, or the bridge's stream). */
export interface MeaningEvents {
  onBuild(listener: (progress: MeaningBuildProgress) => void): Promise<() => void>;
}

export async function openRemoteVault(transport: Transport, root: string, events?: MeaningEvents): Promise<VaultConnection> {
  const opened = await transport.call("vault.open", { root });
  const vault = opened.vault;
  let closed: Promise<void> | undefined;
  return {
    root: opened.root,
    label: opened.label,
    shared: opened.shared === true,
    network: opened.network === true,
    fs: new RemoteVaultFs(transport, vault),
    sql: new RemoteSqlDriver(transport, vault),
    async watch(listener) {
      const unlisten = await transport.listen("vault.changed", (event) => {
        if (event.vault === vault) listener({ paths: event.paths, rescan: event.rescan });
      });
      try {
        await transport.call("watch.start", { vault });
      } catch (error) {
        unlisten();
        throw error;
      }
      return async () => {
        unlisten();
        await transport.call("watch.stop", { vault });
      };
    },
    async reveal(path) {
      await transport.call("vault.reveal", path === undefined ? { vault } : { vault, path });
    },
    async trash(path, options) {
      await transport.call("vault.trash", {
        vault,
        path,
        ...(options?.expectedHash === undefined ? {} : { expectedHash: options.expectedHash }),
        ...(options?.by === undefined ? {} : { by: options.by }),
      });
    },
    history: {
      list: (page) => transport.call("history.list", { vault, ...page }),
      read: (version) => transport.call("history.read", { vault, version }),
      deleted: () => transport.call("history.deleted", { vault }),
      status: () => transport.call("history.status", { vault }),
      clear: async () => void (await transport.call("history.clear", { vault })),
    },
    backups: {
      status: () => transport.call("backup.status", { vault }),
      choose: () => transport.call("backup.choose", { vault }),
      stop: () => transport.call("backup.stop", { vault }),
      resume: () => transport.call("backup.resume", { vault }),
      run: (auto) => transport.call("backup.run", { vault, auto }),
      reveal: async () => void (await transport.call("backup.reveal", { vault })),
      restore: () => transport.call("backup.restore", { vault }),
    },
    meaning: {
      status: () => transport.call("meaning.status", {}),
      similar: (query, paths) => transport.call("meaning.similar", { vault, query, paths: [...paths] }),
      fill: async (folder) => void (await transport.call("meaning.fill", { vault, folder })),
      scope: () => transport.call("meaning.scope.get", { vault }),
      setScope: (scope) => transport.call("meaning.scope.set", { vault, scope }),
      pages: (query, limit) => transport.call("meaning.pages", { vault, query, limit }),
      ...(events ? { onBuildProgress: (listener: (progress: { done: number; total: number; failed?: string }) => void) => events.onBuild((p) => p.vault === vault && listener({ done: p.done, total: p.total, ...(p.failed ? { failed: p.failed } : {}) })) } : {}),
    },
    isShared: () => transport.call("vault.shared", { vault }),
    close() {
      closed ??= transport.call("vault.close", { vault }).then(() => undefined);
      return closed;
    },
  };
}

export function remoteServers(transport: Transport): Servers {
  return {
    list: () => transport.call("server.list", {}),
    add: (url) => transport.call("server.add", { url }),
    remove: async (server) => void (await transport.call("server.remove", { server })),
    signIn: (server, provider) => transport.call("server.signIn", { server, ...(provider === undefined ? {} : { provider }) }),
    cancelSignIn: async (server) => void (await transport.call("server.signInCancel", { server })),
    useToken: (server, token) => transport.call("server.useToken", { server, token }),
    signOut: (server) => transport.call("server.signOut", { server }),
    call: (args, body) => transport.call("api.call", args, body),
  };
}

/** The Agent Hub's host port over the `agent.*` commands. */
export function remoteAgents(transport: Transport): AgentHost {
  const files = (run: string): AgentFiles => ({
    stat: async (path) => (await transport.call("agent.fs.stat", { run, path })) ?? undefined,
    readFile: (path) => transport.call("agent.fs.read", { run, path }),
    list: (dir) => transport.call("agent.fs.list", { run, dir }),
    mkdirp: async (dir) => void (await transport.call("agent.fs.mkdirp", { run, dir })),
    writeFile: async (path, data, options) => void (await transport.call("agent.fs.write", { run, path, ...(options?.readOnly ? { readOnly: true } : {}) }, data)),
  });
  return {
    detect: (provider) => transport.call("agent.detect", { provider }),
    createRun: (provider) => transport.call("agent.run.create", { provider }),
    files,
    start: async (run, argv, stdin, timeoutMs) => void (await transport.call("agent.start", { run, argv, ...(timeoutMs === undefined ? {} : { timeoutMs }) }, stdin)),
    events: (run, after, waitMs) => transport.call("agent.events", { run, after, waitMs }),
    cancel: async (run) => void (await transport.call("agent.cancel", { run })),
    dispose: async (run) => void (await transport.call("agent.run.dispose", { run })),
    sweep: async () => (await transport.call("agent.sweep", {})).removed,
    history: {
      write: async (id, name, data) => void (await transport.call("agent.history.write", { id, name }, data)),
      read: (id, name) => transport.call("agent.history.read", { id, name }),
      list: () => transport.call("agent.history.list", {}),
      delete: async (id) => void (await transport.call("agent.history.delete", { id })),
    },
  };
}

export function remoteLinks(transport: Transport): Links {
  return {
    preview: (url) => transport.call("link.preview", { url }),
    clearPreviews: async () => void (await transport.call("link.preview.clear", {})),
    open: async (url) => void (await transport.call("link.open", { url })),
  };
}

export function remoteDiagnostics(transport: Transport): Diagnostics {
  return {
    report: async (e) => void (await transport.call("diag.report", e)),
    collect: () => transport.call("diag.collect", {}),
    enabled: async () => (await transport.call("diag.settings", {})).enabled,
    setEnabled: async (on) => (await transport.call("diag.settings", { enabled: on })).enabled,
  };
}

/** The update notice and in-app updates; `onProgress` comes from the platform's own event channel (none: never). */
export function remoteUpdates(transport: Transport, events: Pick<Updates, "onProgress"> = { onProgress: async () => () => undefined }): Updates {
  return {
    check: (options) => transport.call("update.check", options?.force ? { force: true } : {}),
    settings: () => transport.call("update.settings", {}),
    setNotify: (on) => transport.call("update.settings", { notify: on }),
    skip: (version) => transport.call("update.settings", { skip: version }),
    setInstall: (on) => transport.call("update.settings", { install: on }),
    setInstallOnQuit: (on) => transport.call("update.settings", { installOnQuit: on }),
    install: () => transport.call("update.install", {}),
    cancel: () => transport.call("update.cancel", {}),
    status: () => transport.call("update.status", {}),
    takeReopen: async () => (await transport.call("update.status", { reopen: true })).reopen ?? null,
    restart: (options) => transport.call("update.restart", { ...(options?.evenIfRunning ? { evenIfRunning: true } : {}), ...(options?.reopen ? { reopen: options.reopen } : {}) }),
    onProgress: (listener) => events.onProgress(listener),
  };
}

/** The OCR module (ADR-0055) over `module.*` and `ocr.*`; the events come from the platform's own event channel. */
export function remoteModules(
  transport: Transport,
  events: Pick<Modules, "onProgress" | "onReadProgress">,
  meaningEvents?: Pick<MeaningModule, "onProgress" | "onFillProgress">,
): Modules {
  // The same commands with `module: "meaning"`; the host answers meaning search's own status shape.
  const card = (command: "module.status" | "module.install" | "module.cancel" | "module.remove" | "module.settings", args: object) =>
    transport.call(command, { ...args, module: "meaning" } as never) as unknown as Promise<MeaningModuleStatus>;
  return {
    ...(meaningEvents
      ? {
          meaning: {
            status: (options?: { refresh?: boolean }) => card("module.status", options?.refresh ? { refresh: true } : {}),
            install: () => card("module.install", {}),
            cancel: () => card("module.cancel", {}),
            remove: () => card("module.remove", {}),
            setAutoUpdate: (on: boolean) => card("module.settings", { autoUpdate: on }),
            onProgress: (listener: (status: MeaningModuleStatus) => void) => meaningEvents.onProgress(listener),
            onFillProgress: (listener: (progress: MeaningFillProgress) => void) => meaningEvents.onFillProgress(listener),
          } satisfies MeaningModule,
        }
      : {}),
    status: (options) => transport.call("module.status", options?.refresh ? { refresh: true } : {}),
    install: (model) => transport.call("module.install", { model }),
    cancel: () => transport.call("module.cancel", {}),
    remove: (model) => transport.call("module.remove", { model }),
    restore: (model) => transport.call("module.restore", { model }),
    setAutoUpdate: (on) => transport.call("module.settings", { autoUpdate: on }),
    read: (kind, bytes, model) => transport.call("ocr.read", model ? { kind, model } : { kind }, bytes),
    cancelRead: async () => void (await transport.call("ocr.cancel", {})),
    onProgress: (listener) => events.onProgress(listener),
    onReadProgress: (listener) => events.onReadProgress(listener),
  };
}

/** Connected apps (ADR-0021) over the `mcp.*` commands; the events come from the platform's own event channel. */
export function remoteConnectedApps(transport: Transport, events: Pick<ConnectedApps, "onRequest" | "onPending" | "onProposals" | "onMemories">): ConnectedApps {
  return {
    settings: () => transport.call("mcp.settings", {}),
    configure: (change) => transport.call("mcp.configure", change),
    decide: (app, allow) => transport.call("mcp.decide", { app, allow }),
    forget: (app) => transport.call("mcp.forget", { app }),
    log: () => transport.call("mcp.log", {}),
    answer: async (id, answer) => void (await transport.call("mcp.answer", { id, ...answer })),
    mayPropose: (app, allow, withoutReview = false) => transport.call("mcp.mayPropose", { app, allow, withoutReview }),
    mayRemember: (app, allow) => transport.call("mcp.mayRemember", { app, allow }),
    memoryFolder: (root, folder) => transport.call("mcp.memoryFolder", { root, folder }),
    install: (app, replace) => transport.call("mcp.install", replace ? { app, replace } : { app }),
    instruct: (app) => transport.call("mcp.install", { app, instructions: true }),
    disconnect: (app) => transport.call("mcp.disconnect", { app }),
    setupStatus: () => transport.call("mcp.setupStatus", {}),
    revealSetup: async (app, what) => void (await transport.call("mcp.revealSetup", { app, what })),
    skillLinks: (root, on) => transport.call("mcp.skillLinks", on === undefined ? { root } : { root, on }),
    spaceLabel: (root) => transport.call("mcp.spaceLabel", { root }),
    terminal: (on) => transport.call("mcp.terminal", on === undefined ? {} : { on }),
    memoryHistory: async () => ((await transport.call("mcp.memoryHistory", {})) as { changes: MemoryHistoryChange[] }).changes,
    memoryChange: async (id) => (await transport.call("mcp.memoryHistory", { id })) as MemoryHistoryText,
    proposals: () => transport.call("mcp.proposals", {}),
    proposal: (id) => transport.call("mcp.proposal", { id }),
    settle: (id, status) => transport.call("mcp.settle", { id, status }),
    onRequest: (listener) => events.onRequest(listener),
    onPending: (listener) => events.onPending(listener),
    onProposals: (listener) => events.onProposals(listener),
    onMemories: (listener) => events.onMemories(listener),
  };
}

export function createRemotePlatform(transport: Transport, kind: Platform["kind"], events?: MeaningEvents): Platform {
  return {
    servers: remoteServers(transport),
    agents: remoteAgents(transport),
    links: remoteLinks(transport),
    updates: remoteUpdates(transport),
    diagnostics: remoteDiagnostics(transport),
    kind,
    pickVaultFolder: () => transport.call("vault.pick", {}),
    recentVaults: () => transport.call("vault.recent", {}),
    inspectFolder: (root) => transport.call("vault.inspect", { root }),
    openVault: (root) => openRemoteVault(transport, root, events),
    pickImportSource: (sourceKind) => transport.call("source.pick", { kind: sourceKind }),
    openImportSource: (location) => RemoteSourceHost.open(transport, location),
    async pickImage() {
      const picked = await transport.call("image.pick", {});
      if (!picked) return null;
      return { name: picked.name, bytes: await transport.call("image.read", { image: picked.image }) };
    },
    saveFile: (name, bytes) => transport.call("file.save", { name }, bytes),
    async saveFiles(base, files) {
      const body = new Uint8Array(files.reduce((n, f) => n + f.bytes.length, 0));
      let at = 0;
      for (const f of files) {
        body.set(f.bytes, at);
        at += f.bytes.length;
      }
      const sizes = files.map((f) => f.bytes.length);
      const reply = await transport.call("file.save_many", { base, sizes, exts: files.map((f) => f.ext) }, body);
      if (!("saved" in reply)) return null;
      return { names: reply.saved, reveal: async () => void (await transport.call("file.reveal_saved", { folder: reply.folder })) };
    },
    openedFile: {
      stat: (token) => transport.call("opened.stat", { token }),
      read: (token) => transport.call("opened.read", { token }),
      write: (token, bytes, expectedHash) => transport.call("opened.write", { token, expectedHash }, bytes),
      copy: (token, name, bytes) => transport.call("opened.copy", { token, name }, bytes),
    },
  };
}
