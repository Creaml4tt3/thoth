/**
 * The translucent sidebar (ADR-0053 amendment 2026-11-16). On macOS the window has the native Sidebar material
 * (tauri.macos.conf.json, and lib.rs for space-* windows); `data-os-effect` on <html> lets shell.css clear the page so
 * the material shows through the sidebar. The window's own appearance follows Thoth's theme, so a dark Thoth never sits
 * on light glass: "system" hands it back to the OS. Anywhere else (the browser, Windows, Linux) nothing changes.
 *
 * The main and Space windows on macOS also have an overlay title bar (ADR-0063, tauri.macos.conf.json and lib.rs): the
 * window buttons sit on the sidebar ground and `data-titlebar="overlay"` lets the shell keep room for them and mark its
 * empty bar space as the window's drag region. A window on one file keeps the native title bar.
 */
import type { ThemeStore } from "@thoth/app-ui/ui/theme.ts";

export interface GlassWindow {
  setTheme(theme: "light" | "dark" | null): Promise<void>;
}

export function startWindowGlass(isMacTauri: boolean, store: ThemeStore, window: () => Promise<GlassWindow>, root: HTMLElement = document.documentElement, overlay = false): () => void {
  if (!isMacTauri) return () => undefined;
  root.setAttribute("data-os-effect", "");
  if (overlay) root.setAttribute("data-titlebar", "overlay");
  const sync = () => {
    const theme = store.get();
    void window()
      .then((w) => w.setTheme(theme === "system" ? null : theme))
      .catch(() => undefined); // the page still reads right: shell.css keeps the sidebar 88–90% opaque
  };
  sync();
  return store.subscribe(sync);
}

/** True in Thoth's macOS app window, never in a browser. */
export const isMacTauri = (win: Window & { __TAURI_INTERNALS__?: unknown } = window): boolean =>
  win.__TAURI_INTERNALS__ !== undefined && /Mac OS X|Macintosh/.test(win.navigator.userAgent);

/** True in a window whose title bar is drawn over the page (the macOS main and Space windows). */
export const hasOverlayTitleBar = (root: HTMLElement = document.documentElement): boolean => root.getAttribute("data-titlebar") === "overlay";

/** Marks an element's own empty space as the window's drag region, in a window with an overlay title bar only. */
export const dragRegion = (root?: HTMLElement): { "data-tauri-drag-region"?: "" } => (hasOverlayTitleBar(root) ? { "data-tauri-drag-region": "" } : {});
