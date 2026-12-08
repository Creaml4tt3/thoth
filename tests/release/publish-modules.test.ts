/**
 * scripts/publish-modules.ts (ADR-0055, plan §5a): the OCR module's files are gzip, listed with the size and SHA-256 of
 * the `.gz` as downloaded, hosted only under download.thothnotes.com/modules/, and the model list is signed with a key
 * that only ever travels in the environment.
 */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterAll, describe, expect, it, vi } from "vitest";
import { fillList, fillMeaning, gzipTo, type MeaningList, type ModelList, signList } from "../../scripts/publish-modules.ts";

const dirs: string[] = [];
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});
const tmp = async () => {
  const dir = await mkdtemp(join(tmpdir(), "thoth-modules-"));
  dirs.push(dir);
  return dir;
};

const BASE = "https://download.thothnotes.com/modules/";
const list = (serial: number, url = `${BASE}models/fast/v1/det.onnx.gz`): ModelList => ({
  serial,
  models: [{ id: "fast", version: "v1", preset: "openthai", minApp: "0.12.0", protocol: 1, files: [{ name: "det.onnx", url, size: 0, sha256: "" }] }],
  test: { file: { name: "ocr-test.png", url: `${BASE}test/ocr-test.png.gz`, size: 0, sha256: "" }, expect: ["Q4"] },
});

/** The `.gz` files where the list's URLs say, under `<root>/modules/...`. */
const staged = async () => {
  const root = await tmp();
  for (const [key, body] of [["modules/models/fast/v1/det.onnx", "detector"], ["modules/test/ocr-test.png", "png"]] as const) {
    await mkdir(dirname(join(root, key)), { recursive: true });
    await writeFile(join(root, key), body);
    await gzipTo(join(root, key), join(root, `${key}.gz`));
  }
  return root;
};

describe("publish-modules", () => {
  it("fills size and sha256 of each gz", async () => {
    const root = await staged();
    const filled = fillList(list(2), root, 1);
    const gz = await readFile(join(root, "modules/models/fast/v1/det.onnx.gz"));
    expect(gunzipSync(gz).toString()).toBe("detector");
    expect(filled.models[0]!.files[0]).toEqual({ name: "det.onnx", url: `${BASE}models/fast/v1/det.onnx.gz`, size: gz.length, sha256: createHash("sha256").update(gz).digest("hex") });
    expect(filled.test.file.size).toBeGreaterThan(0);
  });

  it("never changes a published file, and skips one already there", async () => {
    const { uploadsFor } = await import("../../scripts/publish-modules.ts");
    expect(uploadsFor({ "modules/a.gz": "1", "modules/b.gz": "2" }, { "modules/a.gz": "1", "modules/b.gz": null })).toEqual(["modules/b.gz"]);
    expect(() => uploadsFor({ "modules/a.gz": "1", "modules/b.gz": "2" }, { "modules/a.gz": "9", "modules/b.gz": null })).toThrow(/modules\/a\.gz/);
  });

  it("refuses a url outside download.thothnotes.com/modules/", async () => {
    const root = await staged();
    for (const url of ["https://download.thothnotes.com/v0.12.0/det.onnx.gz", "https://evil.example/modules/det.onnx.gz", "http://download.thothnotes.com/modules/det.onnx.gz", `${BASE}../latest.json`]) {
      expect(() => fillList(list(2, url), root, 1), url).toThrow(/download\.thothnotes\.com\/modules\//);
    }
  });

  it("refuses a serial not above the published one", async () => {
    const root = await staged();
    expect(() => fillList(list(3), root, 3)).toThrow(/serial 3 must be above the published 3/);
    expect(() => fillList(list(2), root, 3)).toThrow(/serial/);
    expect(fillList(list(4), root, 3).serial).toBe(4);
  });

  it("signs with the key from the environment and never prints it", async () => {
    const KEY = "dW50cnVzdGVkIGNvbW1lbnQ6IHNlY3JldCBrZXk=";
    const logged: string[] = [];
    const spies = (["log", "error", "warn", "info"] as const).map((m) => vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logged.push(a.join(" "))));
    const calls: { args: string[]; env: NodeJS.ProcessEnv }[] = [];
    const run = (args: string[], env: NodeJS.ProcessEnv) => void calls.push({ args, env });
    try {
      signList("/out/models.json", { THOTH_MODULES_SIGNING_KEY: KEY, THOTH_MODULES_SIGNING_KEY_PASSWORD: "pw", PATH: "/bin" }, run);
      expect(calls).toHaveLength(1);
      expect(calls[0]!.args).toContain("/out/models.json");
      // A relative path is made absolute: the signer runs in another folder.
      signList("dist-ocr/models.json", { THOTH_MODULES_SIGNING_KEY: KEY, PATH: "/bin" }, run);
      expect(calls[1]!.args).toContain(join(process.cwd(), "dist-ocr/models.json"));
      calls.pop();
      expect(calls[0]!.args.join(" ")).not.toContain(KEY);
      expect(calls[0]!.env).toMatchObject({ TAURI_SIGNING_PRIVATE_KEY: KEY, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "pw", PATH: "/bin" });
      // A missing key stops before anything runs.
      expect(() => signList("/out/models.json", { PATH: "/bin" }, run)).toThrow(/THOTH_MODULES_SIGNING_KEY/);
      expect(calls).toHaveLength(1);
      expect(logged.join("\n")).not.toContain(KEY);
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });

  describe("meaning", () => {
    const P = `${BASE}meaning/`;
    const meaning = (serial: number, over: Partial<MeaningList["models"][number]> = {}): MeaningList => ({
      serial,
      program: { version: "0.1.0", protocol: 1, targets: {} },
      models: [
        { id: "voyage-4-nano", version: "q4-1", minApp: "0.15.0", protocol: 1, files: [{ name: "model.onnx", url: `${P}models/voyage-4-nano/q4-1/model.onnx.gz`, size: 0, sha256: "" }],
          testQuery: "q", testPassage: "p", testMin: 0.45, floor: 0.3, sure: 0.56, k: 60, ...over },
      ],
    });
    const stagedMeaning = async (programs: Record<string, string[]>) => {
      const root = await tmp();
      const keys = ["modules/meaning/models/voyage-4-nano/q4-1/model.onnx", ...Object.entries(programs).flatMap(([t, names]) => names.map((n) => `modules/meaning/program/0.1.0/${t}/${n}`))];
      for (const key of keys) {
        await mkdir(dirname(join(root, key)), { recursive: true });
        await writeFile(join(root, key), key);
        await gzipTo(join(root, key), join(root, `${key}.gz`));
      }
      return root;
    };

    it("lists thoth-embed per target as executable and fills each gz", async () => {
      const root = await stagedMeaning({ "aarch64-apple-darwin": ["thoth-embed", "NOTICE.txt"], "x86_64-pc-windows-msvc": ["thoth-embed.exe", "NOTICE.txt"] });
      const filled = fillMeaning(meaning(1), root, 0, "0.1.0");
      expect(Object.keys(filled.program.targets)).toEqual(["aarch64-apple-darwin", "x86_64-pc-windows-msvc"]);
      expect(filled.program.targets["aarch64-apple-darwin"]).toEqual([
        expect.objectContaining({ name: "NOTICE.txt", url: `${P}program/0.1.0/aarch64-apple-darwin/NOTICE.txt.gz` }),
        expect.objectContaining({ name: "thoth-embed", executable: true }),
      ]);
      expect(filled.program.targets["aarch64-apple-darwin"]![0]!.executable).toBeUndefined();
      expect(filled.program.targets["x86_64-pc-windows-msvc"]![1]).toMatchObject({ name: "thoth-embed.exe", executable: true });
      const gz = await readFile(join(root, "modules/meaning/models/voyage-4-nano/q4-1/model.onnx.gz"));
      expect(filled.models[0]!.files[0]).toMatchObject({ size: gz.length, sha256: createHash("sha256").update(gz).digest("hex") });
    });

    it("refuses what the app would refuse or never offer", async () => {
      const root = await stagedMeaning({ "aarch64-apple-darwin": ["thoth-embed"] });
      expect(() => fillMeaning(meaning(2), root, 2, "0.1.0")).toThrow(/serial 2 must be above the published 2/);
      expect(() => fillMeaning(meaning(1), root, 0, "0.2.0")).toThrow(/thoth-embed is 0\.2\.0/);
      expect(() => fillMeaning(meaning(1, { protocol: 2 }), root, 0, "0.1.0")).toThrow(/not valid/);
      expect(() => fillMeaning(meaning(1, { floor: 0.7, sure: 0.5 }), root, 0, "0.1.0")).toThrow(/not valid/);
      expect(() => fillMeaning(meaning(1, { testQuery: "" }), root, 0, "0.1.0")).toThrow(/not valid/);
      const noProgram = await stagedMeaning({ "x86_64-unknown-linux-gnu": ["NOTICE.txt"] });
      expect(() => fillMeaning(meaning(1), noProgram, 0, "0.1.0")).toThrow(/x86_64-unknown-linux-gnu: thoth-embed is missing/);
    });

    it("the repo's meaning list names the program's version and only files under modules/meaning/", async () => {
      const repo = join(import.meta.dirname, "..", "..");
      const source = JSON.parse(await readFile(join(repo, "modules/meaning.json"), "utf8")) as MeaningList;
      const crate = /^version = "([^"]+)"/m.exec(await readFile(join(repo, "crates/thoth-embed/Cargo.toml"), "utf8"))![1];
      expect(source.program.version).toBe(crate);
      for (const m of source.models) {
        expect(m.files.map((f) => f.name).sort()).toEqual(["NOTICE", "config.json", "model.onnx", "model_q4.onnx_data", "tokenizer.json"]);
        for (const f of m.files) expect(f.url).toBe(`${P}models/${m.id}/${m.version}/${f.name}.gz`);
      }
    });
  });
});
