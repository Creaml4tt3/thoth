/**
 * `node scripts/publish-modules.ts <dir> [--meaning] [--publish]`: prepares, and with --publish signs and uploads, the OCR
 * module (ADR-0055, plan §5a) for .github/workflows/release-ocr.yml, or with --meaning the meaning search module
 * (ADR-0062) for release-meaning.yml:
 *   modules/meaning/program/<version>/<target>/{thoth-embed[.exe], NOTICE.txt}   the program, listed per target
 *   modules/meaning/models/<id>/<version>/...   the model files, as modules/meaning.json (its unsigned source) names them
 * written to <dir> as meaning.json + meaning.json.sig. It never writes models.json: shipped apps reject unknown ids there.
 * ONNX Runtime is not in it: the app takes the one in runtime.json, shared with OCR.
 *
 * <dir> holds the plain files at their published keys, `<dir>/modules/...`:
 *   modules/ocr/<version>/<target>/{thoth-ocr[.exe], ONNX Runtime library, NOTICE.txt}   program code: changes with the app
 *   modules/models/<id>/<version>/...   model files, as modules/models.json (the list's unsigned source) names them
 *   modules/test/...                    the list's test image
 * Each becomes a `.gz`; the list and runtime.json give the size and SHA-256 of the `.gz` as downloaded. Written to <dir>:
 *   models.json, models.json.sig        the signed model list, uploaded last (5-minute cache) so it never names a
 *                                       file that is not there yet
 *   runtime.json                        the program files per target, compiled into the app
 *                                       (crates/thoth-host/src/modules/runtime.json, committed by a person)
 *
 * Every URL must be under https://download.thothnotes.com/modules/, and the list's serial must be above the published
 * one. The list is signed with THOTH_MODULES_SIGNING_KEY (+ _PASSWORD) through Tauri's signer, as updates are
 * (ADR-0034), with its own key; the key is passed in the environment only and never printed. Uploads use the AWS CLI
 * against R2, with the same environment as publish-downloads.ts.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { gzipSync } from "node:zlib";
import { BUCKET } from "./publish-downloads.ts";

export const MODULES_BASE = "https://download.thothnotes.com/modules/";
const HOST_ROOT = "https://download.thothnotes.com/";

export interface ModuleFile {
  name: string;
  url: string;
  size: number;
  sha256: string;
  /** Only on these targets (a file for every target when absent). The Intel Mac detectors differ (ADR-0055 Decision 2). */
  targets?: string[];
  executable?: boolean;
}

export interface ModelEntry {
  id: "fast" | "second";
  version: string;
  preset: "openthai" | "pp5";
  minApp: string;
  protocol: number;
  files: ModuleFile[];
}

export interface ModelList {
  serial: number;
  models: ModelEntry[];
  test: { file: ModuleFile; expect: string[] };
}

export interface MeaningEntry {
  id: string;
  version: string;
  minApp: string;
  protocol: number;
  files: ModuleFile[];
  testQuery: string;
  testPassage: string;
  testMin: number;
  floor: number;
  sure: number;
  k: number;
}

export interface MeaningList {
  serial: number;
  program: { version: string; protocol: number; targets: Record<string, ModuleFile[]> };
  models: MeaningEntry[];
}

export interface Runtime {
  version: string;
  protocol: number;
  onnxruntime: string;
  targets: Record<string, ModuleFile[]>;
}

/** The URL itself, refused unless it is a plain https address under download.thothnotes.com/modules/. */
export function checkUrl(url: string): string {
  let href = "";
  try {
    href = new URL(url).href;
  } catch {
    // reported below
  }
  if (href !== url || !url.startsWith(MODULES_BASE)) throw new Error(`${url}: files are hosted only under ${MODULES_BASE}`);
  return url;
}

/** The local file a URL is published from. */
const localOf = (root: string, url: string) => join(root, ...checkUrl(url).slice(HOST_ROOT.length).split("/"));

/** gzip with no name or time in the header, so the same file always gives the same bytes and hash. */
export function gzipTo(src: string, dst: string): void {
  writeFileSync(dst, gzipSync(readFileSync(src), { level: 9 }));
}

function filled(root: string, file: ModuleFile): ModuleFile {
  const gz = readFileSync(localOf(root, file.url));
  return { ...file, size: gz.length, sha256: createHash("sha256").update(gz).digest("hex") };
}

/** The list with each `.gz`'s size and SHA-256 from <root>; refuses a foreign URL or a serial not above `published`. */
export function fillList(list: ModelList, root: string, published: number): ModelList {
  if (!Number.isInteger(list.serial) || list.serial <= published) throw new Error(`serial ${list.serial} must be above the published ${published}`);
  return {
    ...list,
    models: list.models.map((m) => ({ ...m, files: m.files.map((f) => filled(root, f)) })),
    test: { ...list.test, file: filled(root, list.test.file) },
  };
}

/** The `.gz` files under <root>/modules/<path>/<target>/, per target; `program` (and `program.exe`) is marked executable. */
function targetsIn(root: string, path: string, program: string): Record<string, ModuleFile[]> {
  const dir = join(root, "modules", ...path.split("/"));
  const targets: Record<string, ModuleFile[]> = {};
  for (const target of readdirSync(dir).sort()) {
    targets[target] = readdirSync(join(dir, target))
      .filter((n) => n.endsWith(".gz"))
      .sort()
      .map((gz) => {
        const name = gz.slice(0, -3);
        const file = filled(root, { name, url: `${MODULES_BASE}${path}/${target}/${gz}`, size: 0, sha256: "" });
        return name === program || name === `${program}.exe` ? { ...file, executable: true } : file;
      });
  }
  return targets;
}

/** runtime.json from the `.gz` files under <root>/modules/ocr/<version>/<target>/. */
export function runtimeFor(root: string, version: string, onnxruntime: string, protocol: number): Runtime {
  return { version, protocol, onnxruntime, targets: targetsIn(root, `ocr/${version}`, "thoth-ocr") };
}

/**
 * The meaning list with the program's files per target (from <root>/modules/meaning/program/<version>/) and each
 * model file's `.gz` size and SHA-256. Refuses what the app would refuse or never offer: a serial not above
 * `published`, a program version other than thoth-embed's, a target without the program, a model whose protocol is
 * not the program's, thresholds that make no sense.
 */
export function fillMeaning(list: MeaningList, root: string, published: number, version: string): MeaningList {
  if (!Number.isInteger(list.serial) || list.serial <= published) throw new Error(`serial ${list.serial} must be above the published ${published}`);
  if (list.program.version !== version) throw new Error(`modules/meaning.json names program ${list.program.version}, but thoth-embed is ${version}`);
  const targets = targetsIn(root, `meaning/program/${version}`, "thoth-embed");
  for (const [target, files] of Object.entries(targets)) {
    if (!files.some((f) => f.executable)) throw new Error(`${target}: thoth-embed is missing`);
  }
  if (Object.keys(targets).length === 0) throw new Error("no thoth-embed was built");
  for (const m of list.models) {
    const sensible = m.floor >= -1 && m.floor <= m.sure && m.sure <= 1 && m.testMin >= -1 && m.testMin <= 1 && Number.isInteger(m.k) && m.k >= 1;
    if (m.protocol !== list.program.protocol || !sensible || !m.testQuery || !m.testPassage) throw new Error(`the meaning model ${m.id} ${m.version} is not valid`);
  }
  return {
    ...list,
    program: { ...list.program, targets },
    models: list.models.map((m) => ({ ...m, files: m.files.map((f) => filled(root, f)) })),
  };
}

/**
 * What to upload, given what is already published at each key (`null`: nothing there). A published version never
 * changes: apps already shipped pin these files by SHA-256 (runtime.json, the signed list). The same bytes again are
 * skipped; different bytes stop the publish before anything is uploaded. A new program or model is a new version folder.
 */
export function uploadsFor(local: Record<string, string>, published: Record<string, string | null>): string[] {
  const changed = Object.keys(local).filter((k) => published[k] != null && published[k] !== local[k]);
  if (changed.length > 0) throw new Error(`already published with other bytes (bump the version instead): ${changed.join(", ")}`);
  return Object.keys(local).filter((k) => published[k] == null);
}

type Run = (args: string[], env: NodeJS.ProcessEnv) => void;
const runTauri: Run = (args, env) => execFileSync("pnpm", ["--filter", "@thoth/desktop", "exec", "tauri", ...args], { env, stdio: ["ignore", "ignore", "inherit"] });

/** Writes `<file>.sig` with the module list key from `env`; stops before anything runs when the key is missing. */
export function signList(file: string, env: NodeJS.ProcessEnv, run: Run = runTauri): void {
  const key = env.THOTH_MODULES_SIGNING_KEY;
  if (!key) throw new Error("THOTH_MODULES_SIGNING_KEY is missing: the model list would be unsigned");
  const { THOTH_MODULES_SIGNING_KEY: _, THOTH_MODULES_SIGNING_KEY_PASSWORD: password, ...rest } = env;
  // Absolute: `pnpm --filter … exec` runs in apps/desktop, where a relative path names nothing.
  run(["signer", "sign", resolve(file)], { ...rest, TAURI_SIGNING_PRIVATE_KEY: key, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: password ?? "" });
}

/** Every plain file under <dir>, as paths relative to it with `/`. */
function walk(dir: string, base = dir): string[] {
  return readdirSync(dir).flatMap((n) => {
    const path = join(dir, n);
    return statSync(path).isDirectory() ? walk(path, base) : [relative(base, path).split(sep).join("/")];
  });
}

/** The published list's serial, 0 when there is none yet. */
async function publishedSerial(name: "models.json" | "meaning.json"): Promise<number> {
  const res = await fetch(`${MODULES_BASE}${name}`, { redirect: "error" });
  if (res.status === 404) return 0;
  if (!res.ok) throw new Error(`reading the published ${name}: HTTP ${res.status}`);
  return ((await res.json()) as { serial: number }).serial;
}

/** A crate's version from its Cargo.toml. */
function crateVersion(repo: string, crate: string): string {
  const version = /^version = "([^"]+)"/m.exec(readFileSync(join(repo, "crates", crate, "Cargo.toml"), "utf8"))?.[1];
  if (!version) throw new Error(`no version in crates/${crate}/Cargo.toml`);
  return version;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const publish = args.includes("--publish");
  const meaning = args.includes("--meaning");
  const dir = args.find((a) => !a.startsWith("--"));
  if (!dir) throw new Error("usage: node scripts/publish-modules.ts <dir> [--meaning] [--publish]");
  // Stops before anything is uploaded (and before the long steps) when the key is missing.
  if (publish && !process.env.THOTH_MODULES_SIGNING_KEY) throw new Error("THOTH_MODULES_SIGNING_KEY is missing: the model list would be unsigned");
  const repo = join(import.meta.dirname, "..");
  const plain = walk(join(dir, "modules")).filter((k) => !k.endsWith(".gz"));
  for (const key of plain) gzipTo(join(dir, "modules", key), join(dir, "modules", `${key}.gz`));

  const listName = meaning ? "meaning.json" : "models.json";
  if (meaning) {
    const source = JSON.parse(readFileSync(join(repo, "modules", "meaning.json"), "utf8")) as MeaningList;
    // A build-only run (pull requests) checks the files, not the serial: the published list may be this very one.
    const list = fillMeaning(source, dir, publish ? await publishedSerial(listName) : 0, crateVersion(repo, "thoth-embed"));
    for (const f of [...Object.values(list.program.targets).flat(), ...list.models.flatMap((m) => m.files)]) checkUrl(f.url);
    writeFileSync(join(dir, listName), `${JSON.stringify(list, null, 2)}\n`);
    console.log(JSON.stringify(list, null, 2));
  } else {
    prepareOcr(repo, dir, publish ? await publishedSerial(listName) : 0);
  }
  if (!publish) return;
  await upload(dir, listName, plain);
}

function prepareOcr(repo: string, dir: string, published: number): void {
  const source = JSON.parse(readFileSync(join(repo, "modules", "models.json"), "utf8")) as ModelList;
  // A build-only run (pull requests) checks the files, not the serial: the published list may be this very one.
  const list = fillList(source, dir, published);
  const version = crateVersion(repo, "thoth-ocr");
  const protocols = new Set(list.models.map((m) => m.protocol));
  if (protocols.size !== 1) throw new Error("every model in the list must name the same protocol for this release");
  const runtime = runtimeFor(dir, version, "1.28.0", [...protocols][0]!);
  // Every listed file must have been built and staged: a list naming a missing file would fail every install.
  for (const f of [...list.models.flatMap((m) => m.files), list.test.file, ...Object.values(runtime.targets).flat()]) checkUrl(f.url);
  writeFileSync(join(dir, "models.json"), `${JSON.stringify(list, null, 2)}\n`);
  writeFileSync(join(dir, "runtime.json"), `${JSON.stringify(runtime, null, 2)}\n`);
  console.log(JSON.stringify({ runtime, list }, null, 2));
}

/** Signs <dir>/<listName>, uploads every `.gz` not yet published, then the signature and the list. */
async function upload(dir: string, listName: "models.json" | "meaning.json", plain: string[]): Promise<void> {
  signList(join(dir, listName), process.env);
  const account = process.env.R2_ACCOUNT_ID;
  if (!account || !/^[0-9a-f]{32}$/.test(account)) throw new Error("R2_ACCOUNT_ID must be the 32-character Cloudflare account ID");
  if (!process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) throw new Error("AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY (the R2 token) are required");
  const endpoint = `https://${account}.r2.cloudflarestorage.com`;
  const put = (local: string, key: string, type: string, cache: string) => {
    execFileSync("aws", ["s3api", "put-object", "--endpoint-url", endpoint, "--bucket", BUCKET, "--key", key, "--body", local, "--content-type", type, "--cache-control", cache], { stdio: ["ignore", "ignore", "inherit"] });
    console.log(`uploaded ${key}`);
  };
  // A published version never changes: a new model or program is a new version folder (see uploadsFor).
  const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
  const local = Object.fromEntries(plain.map((key) => [`modules/${key}.gz`, sha(join(dir, "modules", `${key}.gz`))]));
  const published: Record<string, string | null> = {};
  for (const key of Object.keys(local)) {
    // A query string past the CDN cache: a plain request for a file not uploaded yet left its 404 cached for 4 hours.
    const res = await fetch(`${HOST_ROOT}${key}?check=${Date.now()}`, { redirect: "error", cache: "no-store" });
    if (res.status !== 404 && !res.ok) throw new Error(`reading the published ${key}: HTTP ${res.status}`);
    published[key] = res.status === 404 ? null : createHash("sha256").update(new Uint8Array(await res.arrayBuffer())).digest("hex");
  }
  for (const key of uploadsFor(local, published)) put(join(dir, key), key, "application/gzip", "public, max-age=31536000, immutable");
  put(join(dir, `${listName}.sig`), `modules/${listName}.sig`, "text/plain; charset=utf-8", "public, max-age=300");
  put(join(dir, listName), `modules/${listName}`, "application/json", "public, max-age=300");
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(`publish-modules: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
