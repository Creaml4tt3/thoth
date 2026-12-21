/**
 * The one place that names `@thoth/platform/tauri`. It binds the transport to
 * the app's own `@tauri-apps/api` (rather than Tauri internals), and is
 * imported dynamically so non-Tauri runs never load it; tests stub this file.
 */
import type { Platform } from "@thoth/platform";

export async function loadTauriPlatform(): Promise<Platform> {
  const [{ createTauriPlatform }, { invoke }, { listen }, { getCurrentWindow }] = await Promise.all([
    import("@thoth/platform/tauri"),
    import("@tauri-apps/api/core"),
    import("@tauri-apps/api/event"),
    import("@tauri-apps/api/window"),
  ]);
  return createTauriPlatform({
    invoke: (command, args, options) => invoke(command, args, options),
    listen: (event, handler) => listen(event, handler),
    label: () => getCurrentWindow().label,
  });
}

/** Export as PDF, the opener's side (`print.ts`): the shell's commands and events, an event to one window. */
export async function loadExportOpener(): Promise<import("../features/export/print.ts").OpenerApi> {
  const [{ WINDOW_CLOSED_EVENT }, { invoke }, { listen, emitTo }] = await Promise.all([import("@thoth/platform/tauri"), import("@tauri-apps/api/core"), import("@tauri-apps/api/event")]);
  return {
    invoke: (command, args) => invoke(command, args),
    listen: (event, handler) => listen(event, (e) => handler(e.payload as never)),
    emitTo: (label, event, payload) => emitTo(label, event, payload),
    closedEvent: WINDOW_CLOSED_EVENT,
  };
}

/**
 * Export as PDF, the export window's side: `label` is this window, `opener` the window that sends it the page. A Quit
 * or the close button asks every window to save: this one holds nothing, so it answers at once that it has, after
 * telling the opener it is done (the person closed the preview), so the opener stops waiting.
 */
export async function loadExportHooks(label: string, opener: string): Promise<import("../features/export/print.ts").ExportWindowHooks> {
  const [{ tauriWindows }, { invoke }, { listen, emitTo }, { EXPORT_DONE_EVENT, EXPORT_PAGE_EVENT, EXPORT_READY_EVENT, HANDSHAKE_MS }] = await Promise.all([
    import("@thoth/platform/tauri"),
    import("@tauri-apps/api/core"),
    import("@tauri-apps/api/event"),
    import("../features/export/print.ts"),
  ]);
  const windows = tauriWindows({ invoke: (command, args, options) => invoke(command, args, options), listen: (event, handler) => listen(event, handler), label: () => label });
  await windows.onCloseRequested(
    (request) =>
      void emitTo(opener, EXPORT_DONE_EVENT, { window: label, error: null })
        .catch(() => undefined)
        .then(() => windows.closeThis({ evenIfLast: true, request })),
  );
  return {
    receive: () =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("The page did not arrive")), HANDSHAKE_MS);
        void listen<{ window?: unknown; page?: unknown } | null>(EXPORT_PAGE_EVENT, ({ payload }) => {
          const page = payload?.page as import("../features/export/print.ts").ExportPayload | undefined;
          if (payload?.window !== label || typeof page?.title !== "string" || typeof page.markdown !== "string" || typeof page.media !== "object" || page.media === null) return;
          clearTimeout(timer);
          resolve(page);
        })
          .then(() => emitTo(opener, EXPORT_READY_EVENT, { window: label }))
          .catch(reject);
      }),
    print: async () => ((await invoke("export_print")) === "web" ? "web" : "native"),
    done: (error) => emitTo(opener, EXPORT_DONE_EVENT, { window: label, error }),
    close: async () => void (await windows.closeThis()),
  };
}
