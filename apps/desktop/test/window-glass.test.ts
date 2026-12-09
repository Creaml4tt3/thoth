// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { createThemeStore } from "@thoth/app-ui/ui/theme.ts";
import { readFileSync } from "node:fs";
import { dragRegion, hasOverlayTitleBar, startWindowGlass } from "../src/platform/window-glass.ts";

const memory = () => {
  let v: string | null = "dark";
  return { read: () => v, write: (x: string) => void (v = x) };
};
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("window glass", () => {
  it("marks the page and keeps the window's appearance on Thoth's theme, System handing it back to the OS", async () => {
    const root = document.createElement("html");
    const store = createThemeStore(memory(), root);
    const seen: ("light" | "dark" | null)[] = [];
    const stop = startWindowGlass(true, store, async () => ({ setTheme: async (t) => void seen.push(t) }), root);
    expect(root.hasAttribute("data-os-effect")).toBe(true);
    store.set("light");
    store.set("system");
    await flush();
    expect(seen).toEqual(["dark", "light", null]);
    stop();
    store.set("dark");
    await flush();
    expect(seen).toHaveLength(3);
  });

  it("does nothing outside the macOS app", () => {
    const root = document.createElement("html");
    startWindowGlass(false, createThemeStore(memory(), root), async () => ({ setTheme: async () => undefined }), root, true);
    expect(root.hasAttribute("data-os-effect")).toBe(false);
    expect(hasOverlayTitleBar(root)).toBe(false);
    expect(dragRegion(root)).toEqual({});
  });

  it("marks the overlay title bar only where it was asked for: the main and Space windows, not a window on one file", () => {
    const space = document.createElement("html");
    startWindowGlass(true, createThemeStore(memory(), space), async () => ({ setTheme: async () => undefined }), space, true);
    expect(space.getAttribute("data-titlebar")).toBe("overlay");
    expect(dragRegion(space)).toEqual({ "data-tauri-drag-region": "" });
    const file = document.createElement("html");
    startWindowGlass(true, createThemeStore(memory(), file), async () => ({ setTheme: async () => undefined }), file, false);
    expect(file.hasAttribute("data-os-effect")).toBe(true);
    expect(hasOverlayTitleBar(file)).toBe(false);
  });
});

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("the macOS window (ADR-0063)", () => {
  it("draws the main window's title bar over the page with its buttons on the 16px edge; Windows and Linux keep theirs", () => {
    const mac = JSON.parse(read("../src-tauri/tauri.macos.conf.json")) as { app: { windows: Record<string, unknown>[] } };
    expect(mac.app.windows[0]).toMatchObject({ label: "main", titleBarStyle: "Overlay", hiddenTitle: true, trafficLightPosition: { x: 16, y: 24 } });
    const all = JSON.parse(read("../src-tauri/tauri.conf.json")) as { app: { windows: Record<string, unknown>[] } };
    for (const window of all.app.windows) {
      expect(window).not.toHaveProperty("titleBarStyle");
      expect(window).not.toHaveProperty("decorations", false);
    }
    // Space windows match the main window; a window on one file keeps the native title bar (lib.rs, build_window).
    const lib = read("../src-tauri/src/lib.rs");
    expect(lib).toMatch(/if overlay \{\s*builder = builder\.title_bar_style\(tauri::TitleBarStyle::Overlay\)/);
    expect(lib).toContain('build_window(app, &label, page, None, false)'); // the file window
  });
});

/** The grain tiles' palette: each entry's colour and alpha (the tiles are palette PNGs with a tRNS chunk). */
function palette(path: string): { rgb: number[]; alpha: number }[] {
  const png = readFileSync(new URL(path, import.meta.url));
  const chunks = new Map<string, Buffer>();
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at);
    chunks.set(png.toString("latin1", at + 4, at + 8), png.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const plte = chunks.get("PLTE")!;
  const trns = chunks.get("tRNS")!;
  return Array.from({ length: plte.length / 3 }, (_, i) => ({ rgb: [plte[i * 3]!, plte[i * 3 + 1]!, plte[i * 3 + 2]!], alpha: (trns[i] ?? 255) / 255 }));
}

describe("paper grain (spec 3.7)", () => {
  const tokens = read("../../../packages/ui/src/tokens.css");
  const hex = (scope: string) => {
    const value = new RegExp(`${scope}[^}]*?--thoth-bg-sidebar: #([0-9A-F]{6})`, "s").exec(tokens)![1]!;
    return [0, 2, 4].map((i) => Number.parseInt(value.slice(i, i + 2), 16));
  };
  const over = (rgb: number[], alpha: number, back: number[]) => back.map((b, i) => b + (rgb[i]! - b) * alpha);

  it.each([
    ["light", "grain-paper", ":root", [0, 0, 0], 0.045],
    ["night", "grain-night", String.raw`\[data-theme="night"\]\[data-theme\] \{`, [255, 255, 255], 0.008],
  ] as const)("in %s no pixel of the tile moves the sidebar ground more than the contrast test allows", (_theme, tile, scope, worst, strength) => {
    const ground = hex(scope);
    const limit = over([...worst], strength, ground);
    for (const { rgb, alpha } of palette(`../../../packages/app-ui/src/textures/${tile}.png`)) {
      over(rgb, alpha, ground).forEach((channel, i) => expect(Math.abs(channel - ground[i]!)).toBeLessThanOrEqual(Math.abs(limit[i]! - ground[i]!) + 1e-9));
    }
  });

  it("sits on the sidebar ground only: never on the page panel, the tab bar, menus or dialogs", () => {
    const css = read("../../../packages/app-ui/src/shell.css").replace(/\/\*[\s\S]*?\*\//g, "");
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*grain-(?:paper|night)\.png[^{}]*)\}/g)].map((m) => m[1]!.trim().replace(/^.*\{\s*/, ""));
    expect(rules.length).toBeGreaterThan(0);
    for (const selector of rules) expect(selector, selector).toMatch(/^(\[data-theme="(night|system)"\] )?(\.sidebar|\.shell\[data-frame\])$/);
  });
});
