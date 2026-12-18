import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { parseOne } from "@thoth/local-store";

const app = resolve(import.meta.dirname, "..");
const dist = join(app, "dist");

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
}

describe("production build", () => {
  it("builds with Vite and the bundle has no node: imports", () => {
    const vite = join(app, "node_modules/.bin/vite");
    const result = spawnSync(vite, ["build"], { cwd: app, encoding: "utf8", env: { ...process.env, FORCE_COLOR: "0" } });
    expect(result.status, result.stdout + result.stderr).toBe(0);

    const built = files(dist);
    expect(built.some((f) => f.endsWith("index.html"))).toBe(true);
    const code = built.filter((f) => /\.(js|css|html)$/.test(f));
    expect(code.length).toBeGreaterThan(1);
    const offenders: string[] = [];
    for (const file of code) {
      const text = readFileSync(file, "utf8");
      if (/from\s*["']node:|import\(\s*["']node:|require\(\s*["']node:|["']node:(fs|path|os|crypto|sqlite|child_process|url|stream|zlib|buffer)["']/.test(text)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
    // The page parse worker loads and answers with no DOM, as in a Web Worker (a `document` at load would make every
    // page fall back to the main thread): what it sends back is what parseOne gives.
    const parseWorker = built.find((f) => /\/parse\.worker-[\w-]+\.js$/.test(f));
    expect(parseWorker).toBeDefined();
    const listeners: ((event: { data: unknown }) => void)[] = [];
    const replies: unknown[] = [];
    const self = { addEventListener: (_: string, fn: (event: { data: unknown }) => void) => listeners.push(fn), postMessage: (m: unknown) => replies.push(m) };
    runInNewContext(readFileSync(parseWorker!, "utf8"), { self, TextDecoder, TextEncoder, URL, crypto, console });
    const input = { path: "Notes/A.md", bytes: new TextEncoder().encode("---\ntitle: A &amp; B\n---\n# A &copy;\n\n- [ ] Call [[B]] 📅 2026-12-20\n") };
    listeners[0]!({ data: { id: 1, inputs: [input] } });
    expect(JSON.stringify(replies)).toBe(JSON.stringify([{ id: 1, outputs: [parseOne(input)] }]));
    const js = built.filter((f) => f.endsWith(".js")).reduce((n, f) => n + statSync(f).size, 0);
    expect(js).toBeGreaterThan(50_000);

    // Fonts ship inside the app (Inter latin + latin-ext, Noto Sans Thai), never from the network or the system.
    const fonts = built.filter((f) => f.endsWith(".woff2")).map((f) => f.slice(f.lastIndexOf("/") + 1));
    for (const face of ["inter-latin-opsz-normal", "inter-latin-ext-opsz-normal", "noto-sans-thai-thai-wght-normal"]) {
      expect(fonts.some((f) => f.startsWith(face)), face).toBe(true);
    }
    expect(fonts).toHaveLength(3);
    // Inter with its optical-size axis is about 233 KB with Thai (ADR-0063); the budget keeps it near that.
    expect(built.filter((f) => f.endsWith(".woff2")).reduce((n, f) => n + statSync(f).size, 0)).toBeLessThan(260_000);
    const css = built.filter((f) => f.endsWith(".css")).map((f) => readFileSync(f, "utf8")).join("\n");
    const sources = [...css.matchAll(/@font-face\s*{[^}]*?src:\s*url\(([^)]+)\)/g)].map((m) => m[1]!.replace(/["']/g, ""));
    expect(sources).toHaveLength(3);
    for (const src of sources) expect(src, src).toMatch(/^(\.\/|\/assets\/)[\w.-]+\.woff2$/);
    expect(css).not.toMatch(/fonts\.googleapis\.com|fonts\.gstatic\.com|@import\s+url\(\s*["']?https?:/);
    expect(css).toMatch(/--thoth-font-sans:\s*"Inter Variable",\s*"Noto Sans Thai"/);
    // The fonts' SIL Open Font License travels with them in the app.
    for (const name of ["OFL-Inter.txt", "OFL-NotoSansThai.txt"]) {
      expect(readFileSync(join(dist, "fonts", name), "utf8"), name).toContain("SIL Open Font License, Version 1.1");
    }
  }, 120_000);
});
