/** `TauriTransport` framing against a fake Tauri API: command names, raw bytes, args header, errors and events. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HostCallError } from "@thoth/platform/remote";
import { ARGS_HEADER, CLOSE_CANCELLED_EVENT, CLOSE_REQUESTED_EVENT, TauriTransport, VAULT_CHANGED_EVENT, WINDOW_CLOSED_EVENT, createTauriPlatform, internalsApi, tauriWindows, type TauriApi } from "@thoth/platform/tauri";

function fakeApi(reply: (command: string, args: unknown, options?: { headers: Record<string, string> }) => unknown): { api: TauriApi; calls: unknown[][] } {
  const calls: unknown[][] = [];
  return {
    calls,
    api: {
      invoke: async (command, args, options) => {
        calls.push([command, args, options]);
        return reply(command, args, options);
      },
      listen: async (event, handler) => {
        calls.push(["listen", event]);
        handler({ payload: { vault: "v", paths: ["a.md"], rescan: false } as never });
        return () => undefined;
      },
    },
  };
}

describe("TauriTransport", () => {
  it("maps commands, sends JSON args, raw bytes with a percent-encoded args header, and returns raw bytes", async () => {
    const { api, calls } = fakeApi((command) => (command === "fs_read" ? new Uint8Array([1, 2]).buffer : null));
    const t = new TauriTransport(api);
    expect(await t.call("fs.read", { vault: "v", path: "ก.md" })).toEqual(new Uint8Array([1, 2]));
    await t.call("fs.write", { vault: "v", path: "ก.md", exclusive: true }, new Uint8Array([9]));
    expect(calls[0]).toEqual(["fs_read", { args: { vault: "v", path: "ก.md" } }, undefined]);
    const [name, body, options] = calls[1] as [string, Uint8Array, { headers: Record<string, string> }];
    expect(name).toBe("fs_write");
    expect(body).toEqual(new Uint8Array([9]));
    expect(JSON.parse(decodeURIComponent(options.headers[ARGS_HEADER]!))).toEqual({ vault: "v", path: "ก.md", exclusive: true });
    expect(/^[\x20-\x7e]*$/.test(options.headers[ARGS_HEADER]!)).toBe(true);
  });

  it("re-throws host errors with their code and forwards vault.changed events", async () => {
    const { api, calls } = fakeApi(() => {
      throw { code: "EEXIST", message: "exists" };
    });
    const t = new TauriTransport(api);
    const error = await t.call("fs.mkdirp", { vault: "v", dir: "x" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HostCallError);
    expect(error).toMatchObject({ code: "EEXIST", message: "exists" });
    const seen: unknown[] = [];
    await t.listen("vault.changed", (p) => seen.push(p));
    expect(calls).toContainEqual(["listen", VAULT_CHANGED_EVENT]);
    expect(seen).toEqual([{ vault: "v", paths: ["a.md"], rescan: false }]);
  });

  it("sends link previews, clearing and opening to the host's link commands (ADR-0020)", async () => {
    const preview = { url: "https://a.example/", finalUrl: "https://a.example/", title: "A" };
    const { api, calls } = fakeApi((command) => (command === "link_preview" ? preview : null));
    const links = createTauriPlatform(api).links!;
    expect(await links.preview("https://a.example/")).toEqual(preview);
    await links.clearPreviews();
    await links.open("https://a.example/x");
    expect(calls.map((c) => [c[0], c[1]])).toEqual([
      ["link_preview", { args: { url: "https://a.example/" } }],
      ["link_preview_clear", { args: {} }],
      ["link_open", { args: { url: "https://a.example/x" } }],
    ]);
    const shell = readFileSync(join(import.meta.dirname, "../../crates/thoth-host/src/lib.rs"), "utf8");
    expect(shell).toContain(`"link.preview", "link.preview.clear", "link.open",`);
  });

  it("sends the update notice's questions to the host's two update commands (ADR-0022)", async () => {
    const settings = { available: true, current: "0.1.3", notify: true, skipped: null, lastChecked: null };
    const { api, calls } = fakeApi((command) => (command === "update_check" ? { state: "current", checkedAt: 1 } : settings));
    const updates = createTauriPlatform(api).updates!;
    expect(await updates.check()).toEqual({ state: "current", checkedAt: 1 });
    await updates.check({ force: true });
    await updates.settings();
    await updates.setNotify(false);
    await updates.skip("0.2.0");
    expect(calls.map((c) => [c[0], c[1]])).toEqual([
      ["update_check", { args: {} }],
      ["update_check", { args: { force: true } }],
      ["update_settings", { args: {} }],
      ["update_settings", { args: { notify: false } }],
      ["update_settings", { args: { skip: "0.2.0" } }],
    ]);
    const host = readFileSync(join(import.meta.dirname, "../../crates/thoth-host/src/lib.rs"), "utf8");
    expect(host).toContain(`"update.check", "update.settings",`);
  });

  it("sends Update, Cancel and Restart to the host's in-app update commands, and hears its progress (ADR-0034)", async () => {
    const { api, calls } = fakeApi((command) => (command === "update_restart" ? { state: "busy", runs: 1 } : { phase: "idle" }));
    const updates = createTauriPlatform(api).updates!;
    await updates.install();
    await updates.cancel();
    expect(await updates.status()).toEqual({ phase: "idle" });
    expect(await updates.restart()).toEqual({ state: "busy", runs: 1 });
    await updates.restart({ evenIfRunning: true });
    await updates.setInstall(false);
    await updates.setInstallOnQuit(true);
    const heard: unknown[] = [];
    await updates.onProgress((state) => heard.push(state));
    expect(calls.map((c) => [c[0], c[1]])).toEqual([
      ["update_install", { args: {} }],
      ["update_cancel", { args: {} }],
      ["update_status", { args: {} }],
      ["update_restart", { args: {} }],
      ["update_restart", { args: { evenIfRunning: true } }],
      ["update_settings", { args: { install: false } }],
      ["update_settings", { args: { installOnQuit: true } }],
      ["listen", "thoth:update-progress"],
    ]);
    expect(heard).toHaveLength(1);
    const shell = readFileSync(join(import.meta.dirname, "../../apps/desktop/src-tauri/src/lib.rs"), "utf8");
    expect(shell).toContain(`UPDATE_PROGRESS_EVENT: &str = "thoth:update-progress"`);
  });

  it("sends the OCR module's commands to the host, the image as raw bytes, and hears both progress events (ADR-0055)", async () => {
    const status = { available: false, runtime: null, models: [], autoUpdate: false, job: { state: "idle" } };
    const { api, calls } = fakeApi((command) => (command === "ocr_read" ? { model: "fast", pages: [] } : command === "ocr_cancel" ? null : status));
    const modules = createTauriPlatform(api).modules!;
    expect(await modules.status()).toEqual(status);
    await modules.status({ refresh: true });
    await modules.install("fast");
    await modules.cancel();
    await modules.remove("second");
    await modules.restore("second");
    await modules.setAutoUpdate(true);
    expect(await modules.read("image", new Uint8Array([1, 2]), "second")).toEqual({ model: "fast", pages: [] });
    await modules.cancelRead();
    await modules.onProgress(() => undefined);
    await modules.onReadProgress(() => undefined);
    expect(calls.map((c) => [c[0], c[0] === "ocr_read" ? JSON.parse(decodeURIComponent((c[2] as { headers: Record<string, string> }).headers[ARGS_HEADER]!)) : c[1]])).toEqual([
      ["module_status", { args: {} }],
      ["module_status", { args: { refresh: true } }],
      ["module_install", { args: { model: "fast" } }],
      ["module_cancel", { args: {} }],
      ["module_remove", { args: { model: "second" } }],
      ["module_restore", { args: { model: "second" } }],
      ["module_settings", { args: { autoUpdate: true } }],
      ["ocr_read", { kind: "image", model: "second" }],
      ["ocr_cancel", { args: {} }],
      ["listen", "thoth:module-progress"],
      ["listen", "thoth:ocr-progress"],
    ]);
    expect(calls[7]![1]).toEqual(new Uint8Array([1, 2]));
    const shell = readFileSync(join(import.meta.dirname, "../../apps/desktop/src-tauri/src/lib.rs"), "utf8");
    expect(shell).toContain(`MODULE_PROGRESS_EVENT: &str = "thoth:module-progress"`);
    expect(shell).toContain(`OCR_PROGRESS_EVENT: &str = "thoth:ocr-progress"`);
    const host = readFileSync(join(import.meta.dirname, "../../crates/thoth-host/src/lib.rs"), "utf8");
    expect(host).toContain(`"module.status", "module.install", "module.cancel", "module.remove", "module.restore", "module.settings", "ocr.read", "ocr.cancel",`);
  });

  it("sends meaning search's card as the same module commands with module: meaning, and hears its three events", async () => {
    const status = { available: true, reason: null, installed: null, job: { state: "idle" } };
    const { api, calls } = fakeApi(() => status);
    const meaning = createTauriPlatform(api).modules!.meaning!;
    expect(await meaning.status()).toEqual(status);
    await meaning.status({ refresh: true });
    await meaning.install();
    await meaning.cancel();
    await meaning.remove();
    await meaning.setAutoUpdate(true);
    await meaning.onProgress(() => undefined);
    await meaning.onFillProgress(() => undefined);
    expect(calls.map((c) => [c[0], c[1]])).toEqual([
      ["module_status", { args: { module: "meaning" } }],
      ["module_status", { args: { refresh: true, module: "meaning" } }],
      ["module_install", { args: { module: "meaning" } }],
      ["module_cancel", { args: { module: "meaning" } }],
      ["module_remove", { args: { module: "meaning" } }],
      ["module_settings", { args: { autoUpdate: true, module: "meaning" } }],
      ["listen", "thoth:meaning-module-progress"],
      ["listen", "thoth:meaning-fill-progress"],
    ]);
    const shell = readFileSync(join(import.meta.dirname, "../../apps/desktop/src-tauri/src/lib.rs"), "utf8");
    expect(shell).toContain(`MEANING_MODULE_EVENT: &str = "thoth:meaning-module-progress"`);
    expect(shell).toContain(`MEANING_FILL_EVENT: &str = "thoth:meaning-fill-progress"`);
  });

  it("binds to window.__TAURI_INTERNALS__ like @tauri-apps/api", async () => {
    const invoked: unknown[][] = [];
    const api = internalsApi({
      __TAURI_INTERNALS__: {
        invoke: async (command, args, options) => {
          invoked.push([command, args, options]);
          return command === "plugin:event|listen" ? 7 : null;
        },
        transformCallback: () => 42,
      },
    });
    const unlisten = await api.listen(VAULT_CHANGED_EVENT, () => undefined);
    expect(invoked[0]).toEqual(["plugin:event|listen", { event: "vault:changed", target: { kind: "Any" }, handler: 42 }, undefined]);
    await unlisten();
    expect(invoked[1]).toEqual(["plugin:event|unlisten", { event: "vault:changed", eventId: 7 }, undefined]);
  });
});

describe("Thoth's windows over Tauri (ADR-0019)", () => {
  it("opens a window with the shell's own command, asks it to close this one, and hears when another closes", async () => {
    const calls: unknown[][] = [];
    const heard: string[] = [];
    let closedHandler: ((event: { payload: unknown }) => void) | undefined;
    const api: TauriApi = {
      invoke: async (command, args) => {
        calls.push([command, args]);
        if (command === "window_close") return true;
        if (command === "window_open" && (args as { args: { id: string } }).args.id === "space-taken") throw { code: "BAD_ARGUMENT", message: "That window is open already" };
        return null;
      },
      listen: async (event, handler) => {
        calls.push(["listen", event]);
        closedHandler = handler as (event: { payload: unknown }) => void;
        return () => undefined;
      },
    };
    const windows = tauriWindows(api);
    await windows.open({ id: "space-ab12", root: "/Notes", tabs: "{}", at: { x: 1, y: 2 } });
    expect(calls[0]).toEqual(["window_open", { args: { id: "space-ab12", root: "/Notes", tabs: "{}", at: { x: 1, y: 2 } } }]);
    await expect(windows.open({ id: "space-taken", root: "/Notes", tabs: "{}" })).rejects.toMatchObject({ code: "BAD_ARGUMENT" });
    expect(await windows.closeThis()).toBe(true);
    expect(calls[2]).toEqual(["window_close", { args: {} }]);
    await windows.onClosed((id) => heard.push(id));
    expect(calls).toContainEqual(["listen", WINDOW_CLOSED_EVENT]);
    closedHandler!({ payload: "space-ab12" });
    expect(heard).toEqual(["space-ab12"]);
    expect(createTauriPlatform(api).windows).toBeDefined();
  });

  it("listens to the events under the names the desktop shell sends them by", () => {
    const shell = readFileSync(join(import.meta.dirname, "../../apps/desktop/src-tauri/src/lib.rs"), "utf8");
    expect(shell).toContain(`pub const WINDOW_CLOSED_EVENT: &str = "${WINDOW_CLOSED_EVENT}";`);
    expect(shell).toContain(`pub const CLOSE_REQUESTED_EVENT: &str = "${CLOSE_REQUESTED_EVENT}";`);
    expect(shell).toContain(`pub const CLOSE_CANCELLED_EVENT: &str = "${CLOSE_CANCELLED_EVENT}";`);
  });

  it("hears its close button and then closes itself, even as the last window", async () => {
    const calls: unknown[][] = [];
    let requested: ((event: { payload: unknown }) => void) | undefined;
    const api: TauriApi = {
      invoke: async (command, args) => {
        calls.push([command, args]);
        return true;
      },
      listen: async (event, handler) => {
        calls.push(["listen", event]);
        requested = handler as (event: { payload: unknown }) => void;
        return () => undefined;
      },
    };
    const windows = tauriWindows(api);
    let asked = 0;
    let request = -1;
    await windows.onCloseRequested((n) => (asked++, (request = n)));
    expect(calls).toEqual([["listen", CLOSE_REQUESTED_EVENT]]);
    requested!({ payload: { window: "main", request: 7 } });
    expect(asked).toBe(1);
    // The answer carries the request's number: a late answer to an older request never closes the window.
    expect(request).toBe(7);
    expect(await windows.closeThis({ evenIfLast: true, request })).toBe(true);
    expect(calls.at(-1)).toEqual(["window_close", { args: { evenIfLast: true, request: 7 } }]);
    // Or, when its edits could not be written, it says it stays (the shell reads the `saved` flag of window_close).
    await windows.keepOpen!(7);
    expect(calls.at(-1)).toEqual(["window_close", { args: { evenIfLast: true, request: 7, saved: false } }]);
    // Or the person chose to lose them and close.
    await windows.closeThis({ discard: true });
    expect(calls.at(-1)).toEqual(["window_close", { args: { discard: true } }]);
    // The page's language, for the shell's own question if the page stops answering.
    await windows.setLanguage!("th");
    expect(calls.at(-1)).toEqual(["window_language", { args: { lang: "th" } }]);
    // The shell giving a request up names it: only that request's lock goes.
    const cancelled: number[] = [];
    await windows.onCloseCancelled!((n) => cancelled.push(n));
    requested!({ payload: { window: "main", request: 7 } });
    requested!({ payload: { window: "main" } });
    expect(cancelled).toEqual([7]);
    const shell = readFileSync(join(import.meta.dirname, "../../apps/desktop/src-tauri/src/lib.rs"), "utf8");
    expect(shell).toContain(`app.emit_to(label, CLOSE_CANCELLED_EVENT, serde_json::json!({ "window": label, "request": request }))`);
    expect(shell).toContain(`flag("saved", true)`);
    expect(shell).toContain(`"request": request`);
  });

  it("answers only a close request that names this window: closing one window leaves the others open", async () => {
    let requested: ((event: { payload: unknown }) => void) | undefined;
    const api: TauriApi = {
      invoke: async () => true,
      listen: async (_event, handler) => {
        requested = handler as (event: { payload: unknown }) => void;
        return () => undefined;
      },
      label: () => "space-ab12",
    };
    let asked = 0;
    await tauriWindows(api).onCloseRequested(() => asked++);
    requested!({ payload: { window: "main", request: 1 } });
    expect(asked, "a request for another window").toBe(0);
    requested!({ payload: { window: "space-ab12", request: 2 } });
    expect(asked).toBe(1);
    // The label comes from Tauri's own window metadata when the app passes none.
    expect(internalsApi({ __TAURI_INTERNALS__: { invoke: async () => 1, transformCallback: () => 1, metadata: { currentWindow: { label: "space-x" } } } }).label!()).toBe("space-x");
  });

  it("the shell sends the close request with the window's label, and refuses an answer from a window it did not ask", () => {
    const shell = readFileSync(join(import.meta.dirname, "../../apps/desktop/src-tauri/src/lib.rs"), "utf8");
    expect(shell).toContain(`app.emit_to(label, CLOSE_REQUESTED_EVENT, serde_json::json!({ "window": label, "request": request }))`);
    expect(shell).toContain("locked(&CLOSING).answer(&caller, request, saved)");
  });
});
