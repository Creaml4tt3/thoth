import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { thirdPartyLicenses } from "../../scripts/third-party-licenses.ts";

/** The bundled fonts' SIL Open Font License texts, which must travel with the fonts (OFL 1.1 condition 2). */
const FONT_LICENSES = ["OFL-Inter.txt", "OFL-NotoSansThai.txt"];

function fontLicenses(): Plugin {
  return {
    name: "thoth-font-licenses",
    apply: "build",
    generateBundle() {
      for (const name of FONT_LICENSES) {
        this.emitFile({ type: "asset", fileName: `fonts/${name}`, source: readFileSync(new URL(`./src/fonts/${name}`, import.meta.url)) });
      }
    },
  };
}

/**
 * Web Workers have no `document`: in a worker, the page parser's entity decoder takes its own worker build (its `worker`
 * export), not the `browser` one, which decodes with `document.createElement`. Build only: in dev (`vite`, `tauri dev`)
 * workers share the page's module graph and optimized deps, so the parse worker fails to load there and the pool parses
 * on the main thread (correct, just not off the main thread).
 */
function workerEntities(): Plugin {
  return {
    name: "thoth-worker-entities",
    enforce: "pre",
    async resolveId(source, importer, options) {
      if (source !== "decode-named-character-reference") return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      return resolved && { ...resolved, id: resolved.id.replace(/index\.dom\.js$/, "index.js") };
    },
  };
}

export default defineConfig({
  plugins: [react(), fontLicenses(), thirdPartyLicenses()],
  clearScreen: false,
  envPrefix: ["VITE_", "TAURI_ENV_"],
  server: { port: 1420, strictPort: true },
  // Two pages: the app, and the hidden window that prints a page (Export as PDF, `export_open` in the shell).
  build: { outDir: "dist", emptyOutDir: true, target: "safari15", rollupOptions: { input: { main: fileURLToPath(new URL("./index.html", import.meta.url)), export: fileURLToPath(new URL("./export.html", import.meta.url)) } } },
  worker: { plugins: () => [workerEntities()] },
});
