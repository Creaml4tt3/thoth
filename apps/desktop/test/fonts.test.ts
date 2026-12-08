import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { brotliDecompressSync } from "node:zlib";
import { describe, expect, it } from "vitest";

/**
 * The bundled fonts (apps/desktop/src/fonts/fonts.css, and the web client's apps/web/src/fonts.css, which takes the same
 * files from @fontsource-variable/inter): every @font-face points at a file that exists, and Inter's files carry the
 * optical-size axis that `font-optical-sizing: auto` on body uses (ADR-0063, spec 3.2).
 */

/** The variation axes in a woff2 file's `fvar` table, as [tag, min, max]. */
function axes(file: string): [string, number, number][] {
  const b = readFileSync(file);
  expect(b.toString("latin1", 0, 4)).toBe("wOF2");
  const tables = b.readUInt16BE(12);
  const compressed = b.readUInt32BE(20);
  let p = 48;
  const base128 = () => {
    let v = 0;
    for (;;) {
      const x = b[p++]!;
      v = v * 128 + (x & 127);
      if (!(x & 128)) return v;
    }
  };
  // The woff2 table directory: known tags are an index (fvar is 47), others are spelled out. glyf (10) and loca (11)
  // are transformed when their version is 0, every other table when it is not; a transformed table gives its length.
  const directory: [number | string, number][] = [];
  for (let i = 0; i < tables; i++) {
    const flags = b[p++]!;
    const known = flags & 63;
    let tag: number | string = known;
    if (known === 63) (tag = b.toString("latin1", p, p + 4)), (p += 4);
    let length = base128();
    const version = flags >> 6;
    if (known === 10 || known === 11 ? version === 0 : version !== 0) length = base128();
    directory.push([tag, length]);
  }
  const data = brotliDecompressSync(b.subarray(p, p + compressed));
  let at = 0;
  for (const [tag, length] of directory) {
    if (tag === 47 || tag === "fvar") {
      const offset = data.readUInt16BE(at + 4), count = data.readUInt16BE(at + 8), size = data.readUInt16BE(at + 10);
      return Array.from({ length: count }, (_, i) => {
        const a = at + offset + i * size;
        return [data.toString("latin1", a, a + 4), data.readInt32BE(a + 4) / 65536, data.readInt32BE(a + 12) / 65536] as [string, number, number];
      });
    }
    at += length;
  }
  return [];
}

const faces = (css: string) => [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => ({
  family: /font-family:\s*"([^"]+)"/.exec(m[1]!)?.[1],
  src: /src:\s*url\("([^"]+)"\)/.exec(m[1]!)?.[1] ?? "",
}));

const desktop = new URL("../src/fonts/fonts.css", import.meta.url);
const web = new URL("../../web/src/fonts.css", import.meta.url);
const fromWeb = createRequire(fileURLToPath(web));

const clients: [string, URL, (src: string) => string][] = [
  ["desktop", desktop, (src) => fileURLToPath(new URL(src, desktop))],
  ["web", web, (src) => fromWeb.resolve(src)],
];

describe.each(clients)("%s fonts", (_name, css, resolve) => {
  const declared = faces(readFileSync(css, "utf8"));

  it("declares Inter latin and latin-ext and Noto Sans Thai, each from a file that exists", () => {
    expect(declared.map((f) => f.family)).toEqual(["Inter Variable", "Inter Variable", "Noto Sans Thai"]);
    for (const face of declared) expect(existsSync(resolve(face.src)), face.src).toBe(true);
  });

  it("uses Inter's opsz files, which carry the optical-size (14 to 32) and weight (100 to 900) axes", () => {
    const inter = declared.filter((f) => f.family === "Inter Variable");
    expect(inter.map((f) => f.src.slice(f.src.lastIndexOf("/") + 1))).toEqual(["inter-latin-opsz-normal.woff2", "inter-latin-ext-opsz-normal.woff2"]);
    for (const face of inter) expect(axes(resolve(face.src)), face.src).toEqual([["opsz", 14, 32], ["wght", 100, 900]]);
  });
});

it("the desktop app ships the same Inter files as the web client's pinned @fontsource-variable/inter", () => {
  for (const name of ["inter-latin-opsz-normal.woff2", "inter-latin-ext-opsz-normal.woff2"]) {
    const ours = readFileSync(new URL(`../src/fonts/${name}`, import.meta.url));
    expect(ours.equals(readFileSync(fromWeb.resolve(`@fontsource-variable/inter/files/${name}`))), name).toBe(true);
  }
});

it("turns on optical sizing for the whole app", () => {
  const ui = readFileSync(new URL("../../../packages/app-ui/src/ui.css", import.meta.url), "utf8");
  expect(ui).toMatch(/^body \{[^}]*font-optical-sizing:\s*auto/m);
});
