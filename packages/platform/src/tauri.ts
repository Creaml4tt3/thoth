/**
 * `Transport` over Tauri IPC (desktop). Each contract command `a.b` is the
 * Rust command `a_b`. Request bytes travel as the raw IPC body with the JSON
 * arguments percent-encoded in the `x-thoth-args` header; byte results come
 * back as a raw `ArrayBuffer`. Host events arrive as `vault:changed` (Tauri
 * event names cannot contain "."). Exported from `@thoth/platform/tauri`.
 *
 * `@tauri-apps/api` is a dependency of the app, not of this package, so by
 * default this binds to the same `window.__TAURI_INTERNALS__` entry points
 * that `@tauri-apps/api/core#invoke` and `@tauri-apps/api/event#listen` (2.x)
 * call. The app may pass those functions instead via `createTauriPlatform(api)`.
 */
import type { ConnectedApps, Platform, Windows } from "./index.ts";
import type { CommandName, Commands, InstallState, McpRequest, MeaningBuildProgress, MeaningFillProgress, MeaningModuleStatus, MemoryWritten, ModuleStatus, Transport, VaultChangedEvent } from "./ipc.ts";
import { HostCallError, createRemotePlatform, isHostErrorShape, remoteConnectedApps, remoteModules, remoteUpdates } from "./remote.ts";

/** Header carrying the JSON arguments when the body is raw bytes. */
export const ARGS_HEADER = "x-thoth-args";
export const VAULT_CHANGED_EVENT = "vault:changed";
/** Sent by the shell to the other windows when the user closes one (ADR-0019). */
export const WINDOW_CLOSED_EVENT = "thoth:window-closed";
/** Sent by the shell to a window whose close button (or Quit) was used: write the edits, then `window_close` (ADR-0019). */
export const CLOSE_REQUESTED_EVENT = "thoth:close-requested";
export const CLOSE_CANCELLED_EVENT = "thoth:close-cancelled";
/** Sent by the shell to the window that has a Private Space open, to open one of its pages (Open With, ADR-0057). */
export const OPEN_PAGE_EVENT = "thoth:open-page";
/** Connected apps (ADR-0021): a request for one window to answer, and the apps waiting for Allow or Deny. */
export const MCP_REQUEST_EVENT = "thoth:mcp-request";
export const MCP_PENDING_EVENT = "thoth:mcp-pending";
export const MCP_PROPOSALS_EVENT = "thoth:mcp-proposals";
export const MCP_MEMORIES_EVENT = "thoth:mcp-memories";
/** In-app updates (ADR-0034): the host's `update.progress`. */
export const UPDATE_PROGRESS_EVENT = "thoth:update-progress";
/** The OCR module (ADR-0055): the host's `module.progress` and `ocr.progress`. */
export const MODULE_PROGRESS_EVENT = "thoth:module-progress";
export const OCR_PROGRESS_EVENT = "thoth:ocr-progress";
/** Meaning search over all notes: the host's `meaning.build.progress` (`MeaningBuildProgress`). */
export const MEANING_BUILD_EVENT = "thoth:meaning-build-progress";
/** The host's `meaning.fill.progress` (memories made ready) and `module.meaning.progress` (the card's status). */
export const MEANING_FILL_EVENT = "thoth:meaning-fill-progress";
export const MEANING_MODULE_EVENT = "thoth:meaning-module-progress";

export type TauriInvoke = (command: string, args?: Record<string, unknown> | Uint8Array, options?: { headers: Record<string, string> }) => Promise<unknown>;
export type TauriListen = <T>(event: string, handler: (event: { payload: T }) => void) => Promise<() => void>;

export interface TauriApi {
  invoke: TauriInvoke;
  listen: TauriListen;
  /** This window's label. A listener hears events sent to any window, so events meant for one window name it. */
  label?(): string | undefined;
}

interface TauriInternals {
  invoke: TauriInvoke;
  transformCallback(callback: (event: { payload: unknown }) => void, once?: boolean): number;
  metadata?: { currentWindow?: { label?: string } };
}

interface TauriGlobals {
  __TAURI_INTERNALS__?: TauriInternals;
  __TAURI_EVENT_PLUGIN_INTERNALS__?: { unregisterListener(event: string, eventId: number): void };
}

/** The `@tauri-apps/api` 2.x behaviour of `invoke` and `listen`, without importing it. */
export function internalsApi(globals: TauriGlobals = globalThis as TauriGlobals): TauriApi {
  const internals = (): TauriInternals => {
    const value = globals.__TAURI_INTERNALS__;
    if (!value) throw new Error("Not running inside Tauri");
    return value;
  };
  const invoke: TauriInvoke = (command, args, options) => internals().invoke(command, args ?? {}, options);
  const listen: TauriListen = async <T>(event: string, handler: (event: { payload: T }) => void) => {
    const callback = internals().transformCallback(handler as (event: { payload: unknown }) => void);
    const eventId = (await invoke("plugin:event|listen", { event, target: { kind: "Any" }, handler: callback })) as number;
    return async () => {
      globals.__TAURI_EVENT_PLUGIN_INTERNALS__?.unregisterListener(event, eventId);
      await invoke("plugin:event|unlisten", { event, eventId });
    };
  };
  return { invoke, listen, label: () => globals.__TAURI_INTERNALS__?.metadata?.currentWindow?.label };
}

export function tauriCommandName(command: CommandName): string {
  return command.replaceAll(".", "_");
}

function toError(error: unknown): Error {
  if (isHostErrorShape(error)) return new HostCallError(error.code, error.message);
  return error instanceof Error ? error : new HostCallError("INTERNAL", String(error));
}

export class TauriTransport implements Transport {
  private readonly api: TauriApi;

  constructor(api: TauriApi = internalsApi()) {
    this.api = api;
  }

  async call<C extends CommandName>(command: C, args: Commands[C]["args"], bytes?: Uint8Array): Promise<Commands[C]["result"]> {
    const name = tauriCommandName(command);
    let result: unknown;
    try {
      // Header values must be ISO-8859-1; percent-encoding keeps non-Latin paths intact.
      result =
        bytes === undefined
          ? await this.api.invoke(name, { args })
          : await this.api.invoke(name, bytes, { headers: { [ARGS_HEADER]: encodeURIComponent(JSON.stringify(args)) } });
    } catch (error) {
      throw toError(error);
    }
    if (result instanceof ArrayBuffer) return new Uint8Array(result) as Commands[C]["result"];
    return result as Commands[C]["result"];
  }

  async listen(_event: "vault.changed", handler: (payload: VaultChangedEvent) => void): Promise<() => void> {
    const unlisten = await this.api.listen<VaultChangedEvent>(VAULT_CHANGED_EVENT, (e) => handler(e.payload));
    return () => void unlisten();
  }
}

/** Thoth's own windows (ADR-0019): the shell's `window_open` and `window_close`, and its window-closed event. */
export function tauriWindows(api: TauriApi = internalsApi()): Windows {
  return {
    async open(request) {
      try {
        await api.invoke("window_open", { args: request });
      } catch (error) {
        throw toError(error);
      }
    },
    async closeThis(options) {
      try {
        const args = options?.discard === true ? { discard: true } : options?.evenIfLast === true ? { evenIfLast: true, request: options.request ?? 0 } : {};
        return (await api.invoke("window_close", { args })) === true;
      } catch (error) {
        throw toError(error);
      }
    },
    async keepOpen(request) {
      try {
        await api.invoke("window_close", { args: { evenIfLast: true, request, saved: false } });
      } catch (error) {
        throw toError(error);
      }
    },
    async onClosed(listener) {
      const unlisten = await api.listen<string>(WINDOW_CLOSED_EVENT, (e) => listener(e.payload));
      return () => void unlisten();
    },
    async onOpenPage(listener) {
      // Every window hears it (a page listens for any target); the payload names the one the shell chose (ADR-0057).
      const unlisten = await api.listen<{ window: string; root: string; page: string }>(OPEN_PAGE_EVENT, (e) => listener(e.payload));
      return () => void unlisten();
    },
    async promoteFile(token) {
      try {
        await api.invoke("file_promote", { args: { token } });
      } catch (error) {
        throw toError(error);
      }
    },
    async onCloseRequested(listener) {
      // Every window hears the request; only the one it names answers, with the request's number (the shell refuses
      // any other answer, and an answer to an older request).
      const unlisten = await api.listen<{ window?: unknown; request?: unknown } | null>(CLOSE_REQUESTED_EVENT, (e) => {
        const mine = api.label?.();
        const { window, request } = e.payload ?? {};
        if (typeof window === "string" && mine !== undefined && window !== mine) return;
        listener(typeof request === "number" ? request : 0);
      });
      return () => void unlisten();
    },
    async onCloseCancelled(listener) {
      const unlisten = await api.listen<{ window?: unknown; request?: unknown } | null>(CLOSE_CANCELLED_EVENT, (e) => {
        const mine = api.label?.();
        const { window, request } = e.payload ?? {};
        if (typeof request !== "number" || (typeof window === "string" && mine !== undefined && window !== mine)) return;
        listener(request);
      });
      return () => void unlisten();
    },
    async setLanguage(lang) {
      try {
        await api.invoke("window_language", { args: { lang } });
      } catch (error) {
        throw toError(error);
      }
    },
  };
}

/** Connected apps (ADR-0021, ADR-0048): the `mcp.*` commands and the shell's three events for them. */
export function tauriConnectedApps(transport: Transport, api: TauriApi = internalsApi()): ConnectedApps {
  return remoteConnectedApps(transport, {
    async onRequest(listener) {
      const unlisten = await api.listen<McpRequest>(MCP_REQUEST_EVENT, (e) => listener(e.payload));
      return () => void unlisten();
    },
    async onPending(listener) {
      const unlisten = await api.listen<{ apps: string[] }>(MCP_PENDING_EVENT, (e) => listener(e.payload.apps));
      return () => void unlisten();
    },
    async onProposals(listener) {
      const unlisten = await api.listen<{ open: number }>(MCP_PROPOSALS_EVENT, (e) => listener(e.payload.open));
      return () => void unlisten();
    },
    async onMemories(listener) {
      const unlisten = await api.listen<MemoryWritten>(MCP_MEMORIES_EVENT, (e) => listener(e.payload));
      return () => void unlisten();
    },
  });
}

export function createTauriPlatform(api?: TauriApi): Platform {
  const transport = new TauriTransport(api);
  const bound = api ?? internalsApi();
  const updates = remoteUpdates(transport, {
    async onProgress(listener) {
      const unlisten = await bound.listen<InstallState>(UPDATE_PROGRESS_EVENT, (e) => listener(e.payload));
      return () => void unlisten();
    },
  });
  const listen = <T>(event: string) => async (listener: (payload: T) => void) => {
    const unlisten = await bound.listen<T>(event, (e) => listener(e.payload));
    return () => void unlisten();
  };
  const modules = remoteModules(
    transport,
    {
      onProgress: listen<ModuleStatus>(MODULE_PROGRESS_EVENT),
      onReadProgress: listen<{ page: number; pages: number }>(OCR_PROGRESS_EVENT),
    },
    { onProgress: listen<MeaningModuleStatus>(MEANING_MODULE_EVENT), onFillProgress: listen<MeaningFillProgress>(MEANING_FILL_EVENT) },
  );
  return { ...createRemotePlatform(transport, "tauri", { onBuild: listen<MeaningBuildProgress>(MEANING_BUILD_EVENT) }), updates, modules, windows: tauriWindows(api), connectedApps: tauriConnectedApps(transport, api) };
}
