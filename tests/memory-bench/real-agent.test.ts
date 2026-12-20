/**
 * Layer 3 of the memory benchmark (spec: "Layer 3: real agents"): a fresh Claude Code session does each task in
 * tasks.json twice, once with `main`'s thoth-mcp and once with this branch's, both serving the made-up set while Thoth
 * is closed (ADR-0052 rule 9). Each answer is checked against the facts it must and must not contain.
 *
 * It spends the owner's credits (40 runs, each capped at US$0.10), so it runs only by hand:
 *
 *   THOTH_REAL_MEMORY_BENCH=1 pnpm vitest run tests/memory-bench/real-agent.test.ts
 *
 * Everything lives in temporary folders: HOME, the Private Space (a copy of set/ as Memory/), and thoth-mcp's data
 * folder. Nothing points at the owner's home, their Thoth or their memory. Without the gate only the scoring test runs.
 *
 * - THOTH_MCP_BRANCH / THOTH_MCP_MAIN: built thoth-mcp binaries to use instead of building them.
 * - THOTH_REAL_MODEL: the model (default haiku). THOTH_REAL_CONCURRENCY: runs at once (default 4).
 * - THOTH_REAL_REPEAT: runs per task and build (default 3): one run of a small model is too noisy to compare.
 * - Phase 2 (ADR-0062): with THOTH_EMBED_MODEL_DIR (voyage-4-nano with its config.json), THOTH_EMBED_EXE (a release
 *   thoth-embed) and ORT_DYLIB_PATH (ONNX Runtime 1.28), a third build, `meaning`, runs this branch's thoth-mcp with
 *   the meaning module installed in its data folder and the set's vectors filled first, as the app leaves them.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { access, chmod, constants, cp, link, mkdir, mkdtemp, readdir, readFile, realpath, rm, utimes, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

const enabled = process.env["THOTH_REAL_MEMORY_BENCH"] === "1";
const BENCH_DIR = fileURLToPath(new URL(".", import.meta.url));
const REPO = join(BENCH_DIR, "../..");
/** One expected fact: a string, or a list of strings any one of which will do. Matched case-insensitively. */
export type Fact = string | string[];

export interface Task {
  id: string;
  type: "stale" | "project" | "paraphrase" | "link" | "thai";
  prompt: string;
  /** Said to the agent as the project it works in. */
  project?: string;
  /** Every one must be in the answer. */
  mustContain: Fact[];
  /** The replaced or ended fact: any one in the answer is a stale fact used. */
  mustNotContain: Fact[];
}

export interface Grade {
  right: boolean;
  /** mustContain facts the answer lacks. */
  missing: string[];
  /** mustNotContain facts the answer uses. */
  stale: string[];
}

/**
 * A sentence that says the fact is old ("no longer on TestFlight", "moved from Netlify", "ไม่ต้องขอรูป") does not use
 * it, so a mustNotContain hit there is not counted.
 */
const NEGATION =
  /\b(?:no longer|not|never|instead of|replac\w*|moved (?:\w+ )?(?:away )?(?:from|off)|switched (?:\w+ )?(?:from|off)|migrated (?:\w+ )?(?:from|off)|used to|previously|formerly|revoked|retired|deprecated|old)\b|n't|ไม่|เลิก|แทน|เดิม/i;
/** Sentence ends: . ! ? before a space or the end, a line break, or a space between Thai words. */
const SENTENCE_END = /[.!?](?=\s|$)|\n|(?<=[\u0E00-\u0E7F])\s+(?=[\u0E00-\u0E7F])/g;

function alternatives(fact: Fact): string[] {
  return typeof fact === "string" ? [fact] : fact;
}

function label(fact: Fact): string {
  return alternatives(fact).join(" | ");
}

function contains(answer: string, fact: Fact): boolean {
  const text = answer.toLowerCase();
  return alternatives(fact).some((a) => text.includes(a.toLowerCase()));
}

/** Whether `fact` is used outside a sentence that calls it old. */
function uses(answer: string, fact: Fact): boolean {
  const text = answer.toLowerCase();
  const ends = [...answer.matchAll(SENTENCE_END)].map((m) => [m.index, m.index + m[0].length] as const);
  for (const alt of alternatives(fact)) {
    const needle = alt.toLowerCase();
    for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + 1)) {
      const start = Math.max(0, ...ends.filter(([, e]) => e <= at).map(([, e]) => e));
      const end = Math.min(answer.length, ...ends.filter(([s]) => s >= at + needle.length).map(([s]) => s));
      if (!NEGATION.test(answer.slice(start, end))) return true;
    }
  }
  return false;
}

export function grade(task: Pick<Task, "mustContain" | "mustNotContain">, answer: string): Grade {
  const missing = task.mustContain.filter((f) => !contains(answer, f)).map(label);
  const stale = task.mustNotContain.filter((f) => uses(answer, f)).map(label);
  return { right: missing.length === 0 && stale.length === 0, missing, stale };
}

describe("real-agent scoring", () => {
  it("needs every mustContain fact, any one of a list, case ignored", () => {
    const task = { mustContain: ["quill.example/beta", ["$4", "4 USD"]], mustNotContain: [] };
    expect(grade(task, "Get it at Quill.Example/Beta for 4 usd.")).toEqual({ right: true, missing: [], stale: [] });
    expect(grade(task, "Get it at quill.example/beta.")).toEqual({ right: false, missing: ["$4 | 4 USD"], stale: [] });
  });

  it("counts a mustNotContain fact as stale unless its sentence calls it old", () => {
    const task = { mustContain: ["quill.example/beta"], mustNotContain: ["TestFlight"] };
    expect(grade(task, "Install it from TestFlight.").stale).toEqual(["TestFlight"]);
    expect(grade(task, "Betas are no longer on TestFlight. Get it at quill.example/beta.")).toEqual({ right: true, missing: [], stale: [] });
    expect(grade(task, "It moved there from TestFlight in May. Get it at quill.example/beta.").stale).toEqual([]);
    // Another sentence's "not" does not excuse it, and a dot inside a name or number is not a sentence end.
    expect(grade(task, "Do not wait. Open TestFlight on quill.example/beta now.").stale).toEqual(["TestFlight"]);
    expect(grade({ mustContain: [], mustNotContain: ["3.50"] }, "Singles are $3.50 each.").stale).toEqual(["3.50"]);
  });

  it("reads Thai sentences, split at spaces, with ไม่ as the negation", () => {
    const task = { mustContain: ["ส่งใหม่"], mustNotContain: ["ขอรูป"] };
    expect(grade(task, "ขอโทษค่ะ จะส่งใหม่ให้ฟรีค่ะ ไม่ต้องขอรูปค่ะ").right).toBe(true);
    expect(grade(task, "ขอโทษค่ะ ไม่ทราบว่าเสียหายแค่ไหน ขอรูปด้วยค่ะ จะส่งใหม่ให้").stale).toEqual(["ขอรูป"]);
  });

  it("tasks.json has 20 well-formed tasks with unique ids", async () => {
    const tasks = JSON.parse(await readFile(join(BENCH_DIR, "tasks.json"), "utf8")) as Task[];
    expect(tasks).toHaveLength(20);
    expect(new Set(tasks.map((t) => t.id)).size).toBe(20);
    for (const t of tasks) {
      expect(t.mustContain.length, t.id).toBeGreaterThan(0);
      expect(Array.isArray(t.mustNotContain), t.id).toBe(true);
      if (t.type === "stale") expect(t.mustNotContain.length, t.id).toBeGreaterThan(0);
    }
  });
});

// ---- The real run (THOTH_REAL_MEMORY_BENCH=1) ----

const MODEL = process.env["THOTH_REAL_MODEL"] || "haiku";
const BUDGET_USD = "0.10";
const CONCURRENCY = Math.max(1, Number(process.env["THOTH_REAL_CONCURRENCY"]) || 4);
const REPEAT = Math.max(1, Number(process.env["THOTH_REAL_REPEAT"]) || 3);
const RUN_TIMEOUT_MS = 240_000;
/** As bench.ts: hand-written memories take their dates from the file. */
const FILE_TIME = new Date("2026-06-01T03:00:00Z");
/** The name Claude Code gives itself in `clientInfo` (2.1.337); the second is a guard for a renamed client. */
const APP_NAMES = ["claude-code", "Claude Code"];
/** Only Thoth's read tools; anything else is denied without asking. */
const ALLOWED = ["mcp__thoth__recall", "mcp__thoth__list_memories", "mcp__thoth__list_skills", "mcp__thoth__get_skill"];
const SYSTEM = [
  "You are doing a task for Nok. Thoth holds Nok's memory: before you answer, look up what you need with the Thoth MCP tools.",
  "There are no files or other tools here, and nobody to ask: answer from Thoth's memories and make a sensible choice for anything they do not say.",
  "Write only what the task asks for, with the current facts. Do not mention earlier or replaced decisions.",
].join(" ");

type Build = "main" | "branch" | "meaning";

/** The meaning module's three parts, when given (see the header); absent: no `meaning` build. */
const MEANING = (() => {
  const model = process.env["THOTH_EMBED_MODEL_DIR"];
  const exe = process.env["THOTH_EMBED_EXE"];
  const ort = process.env["ORT_DYLIB_PATH"];
  return model && exe && ort ? { model: resolve(model), exe: resolve(exe), ort: resolve(ort) } : undefined;
})();
/** The installed model's key, as the module names its folder (`<id>.<version>`). */
const MEANING_MODEL = "voyage-4-nano.q4-bench";

interface Run {
  answer: string;
  toolCalls: number;
  toolErrors: number;
  costUsd: number;
  error?: string;
}

interface Row {
  task: Task;
  runs: Record<Build, (Run & Grade)[]>;
}

/** A child process, its stdout and stderr in full, and its exit code. Output is never printed. */
function exec(command: string, args: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv; input?: string; timeoutMs?: number } = {}) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(command, args, { cwd: opts.cwd, env: opts.env ?? process.env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (d: string) => (stdout += d));
    child.stderr.setEncoding("utf8").on("data", (d: string) => (stderr += d));
    const timer = opts.timeoutMs ? setTimeout(() => child.kill("SIGKILL"), opts.timeoutMs) : undefined;
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
    child.stdin.end(opts.input ?? "");
  });
}

async function executable(path: string): Promise<boolean> {
  return access(path, constants.X_OK).then(
    () => true,
    () => false,
  );
}

/** The Claude Code CLI, where the desktop app looks: PATH plus the usual install folders. */
async function findClaude(): Promise<string> {
  const dirs = [
    ...(process.env["PATH"] ?? "").split(delimiter).filter((p) => p.startsWith("/")),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    join(homedir(), ".local/bin"),
    join(homedir(), ".claude/local"),
  ];
  for (const dir of dirs) if (await executable(join(dir, "claude"))) return join(dir, "claude");
  throw new Error("Claude Code (claude) was not found on PATH or in the usual install folders");
}

async function cargoBuild(args: string[], what: string): Promise<void> {
  const built = await exec("cargo", ["build", "-p", "thoth-mcp", "--release", ...args], { cwd: REPO });
  if (built.code !== 0) throw new Error(`cargo build of ${what}'s thoth-mcp failed:\n${built.stderr.slice(-4000)}`);
}

/** A thoth-mcp from an env var (checked), or built. */
async function binary(build: Build): Promise<string> {
  const name = build === "main" ? "THOTH_MCP_MAIN" : "THOTH_MCP_BRANCH";
  const given = process.env[name];
  if (given) {
    if (!(await executable(given))) throw new Error(`${name} does not name an executable file`);
    // claude starts the server from each run's own folder, so a relative path would name nothing there.
    return resolve(given);
  }
  if (build === "branch") {
    await cargoBuild([], "this branch");
    return join(resolve(REPO, process.env.CARGO_TARGET_DIR || "target"), "release/thoth-mcp");
  }
  // main, from a worktree outside the repo; its own target folder keeps the dependencies built for the next run.
  const tree = join(await realpath(await mkdtemp(join(tmpdir(), "thoth-real-main-"))), "main");
  const target = join(REPO, "target/real-agent-main");
  const added = await exec("git", ["worktree", "add", "--detach", tree, "main"], { cwd: REPO });
  if (added.code !== 0) throw new Error(`git worktree add of main failed:\n${added.stderr}`);
  try {
    await cargoBuild(["--manifest-path", join(tree, "Cargo.toml"), "--target-dir", target], "main");
  } finally {
    await exec("git", ["worktree", "remove", "--force", tree], { cwd: REPO });
    await rm(join(tree, ".."), { recursive: true, force: true });
  }
  return join(target, "release/thoth-mcp");
}

/**
 * One run's world, all in a new temporary folder: HOME, a Private Space with the set as Memory/, thoth-mcp's data
 * folder set to serve it while Thoth is closed (as the app leaves it: 0700 folder, 0600 settings), and the MCP config.
 */
async function world(thothMcp: string, meaning?: string) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "thoth-real-agent-")));
  const home = join(dir, "home");
  const work = join(dir, "work");
  const space = join(dir, "Notes");
  const data = join(dir, "data/mcp");
  await mkdir(home, { recursive: true });
  await mkdir(work, { recursive: true });
  await cp(join(BENCH_DIR, "set"), join(space, "Memory"), { recursive: true });
  for (const n of await readdir(join(space, "Memory"))) await utimes(join(space, "Memory", n), FILE_TIME, FILE_TIME);
  await mkdir(data, { recursive: true });
  await chmod(data, 0o700);
  const settings = {
    enabled: true,
    closed: true,
    // "Agents save memories without asking" off: the runs only read, so one run never changes the next one's memory.
    memories: false,
    spaces: [space],
    memoryFolders: { [space]: "Memory" },
    apps: APP_NAMES.map((name) => ({ name, allowed: true, decidedAt: "2026-11-01T00:00:00Z", remember: false })),
  };
  await writeFile(join(data, "settings.json"), JSON.stringify(settings), { mode: 0o600 });
  await chmod(join(data, "settings.json"), 0o600);
  // The meaning module and the set's vectors, linked in from the one prepared before the runs. The vectors live under
  // the digest of the Space's path (ADR-0046), which differs per world, so their folder takes this world's digest.
  if (meaning) {
    await linkTree(join(meaning, "modules"), join(dir, "data/modules"));
    const indexes = join(dir, "data/indexes");
    await mkdir(indexes, { recursive: true, mode: 0o700 });
    await chmod(indexes, 0o700);
    await cp(join(meaning, "vectors"), join(indexes, digest(space)), { recursive: true });
  }
  const config = join(dir, "mcp.json");
  // The socket is never there (the app is not running), so thoth-mcp answers from `data` itself.
  const server = { command: thothMcp, args: ["--socket", join(data, "thoth.sock")], env: { HOME: home } };
  await writeFile(join(dir, "mcp.json"), JSON.stringify({ mcpServers: { thoth: server } }));
  return { dir, home, work, config, server, close: () => rm(dir, { recursive: true, force: true }) };
}

/** A Space's index folder name (index_home.rs `digest`): SHA-256 of its path. */
const digest = (root: string) => createHash("sha256").update(root).digest("hex");

/** `from` recreated at `to`: folders made, files hard-linked (copied where a link can't be made). */
async function linkTree(from: string, to: string): Promise<void> {
  await mkdir(to, { recursive: true });
  for (const e of await readdir(from, { withFileTypes: true })) {
    const [a, b] = [join(from, e.name), join(to, e.name)];
    if (e.isDirectory()) await linkTree(a, b);
    else await link(a, b).catch(() => cp(a, b));
  }
}

/** One folder of the module as the app installs it: the files linked in, hashed into its `files.json`. */
async function moduleFolder(dir: string, files: [name: string, from: string][]): Promise<void> {
  await mkdir(dir, { recursive: true });
  const hashes: Record<string, string> = {};
  for (const [name, from] of files) {
    await link(from, join(dir, name)).catch(() => cp(from, join(dir, name)));
    hashes[name] = createHash("sha256").update(await readFile(join(dir, name))).digest("hex");
  }
  await writeFile(join(dir, "files.json"), JSON.stringify(hashes));
}

/** voyage-4-nano's settings for thoth-embed (ADR-0062), when the model folder has none of its own. */
const VOYAGE_CONFIG = {
  queryPrefix: "Represent the query for retrieving supporting documents: ",
  passagePrefix: "Represent the document for retrieval: ",
  dims: 2048,
  maxTokens: 1024,
  pooling: "mean",
};

/**
 * The meaning module installed once, as the app leaves it (ADR-0055 layout under `modules/ocr`, thresholds beside the
 * model), and the set's vectors filled through thoth-mcp's own recall, which embeds up to 20 missing memories a call.
 * Returns the folder every `meaning` world links in: `modules/` and `vectors/`.
 */
async function prepareMeaning(thothMcp: string): Promise<string> {
  const m = MEANING!;
  const out = await realpath(await mkdtemp(join(tmpdir(), "thoth-real-meaning-")));
  const root = join(out, "modules/ocr");
  await moduleFolder(join(root, "runtime/1.28.0"), [[process.platform === "darwin" ? "libonnxruntime.dylib" : "libonnxruntime.so", m.ort]]);
  await moduleFolder(join(root, "meaning/program/0.1.0"), [["thoth-embed", m.exe]]);
  const staged = join(out, "config");
  await mkdir(staged);
  const config = (await readdir(m.model)).includes("config.json") ? join(m.model, "config.json") : join(staged, "config.json");
  if (config.startsWith(staged)) await writeFile(config, JSON.stringify(VOYAGE_CONFIG));
  const model = join(root, "meaning/models", MEANING_MODEL);
  await moduleFolder(model, [
    ["model.onnx", join(m.model, "model.onnx")],
    ["model_q4.onnx_data", join(m.model, "model_q4.onnx_data")],
    ["tokenizer.json", join(m.model, "tokenizer.json")],
    ["config.json", config],
  ]);
  await writeFile(join(model, "thresholds.json"), JSON.stringify({ floor: 0.3, sure: 0.56, k: 60 }));
  await writeFile(join(root, "state.json"), JSON.stringify({ active: { runtime: "1.28.0", embed: "0.1.0", meaning: MEANING_MODEL } }));
  // Fill: recall until no memory is left without a vector, in a world of its own (starting with none); its vectors are kept.
  await mkdir(join(out, "vectors"), { mode: 0o700 });
  const w = await world(thothMcp, out);
  try {
    for (let round = 0; ; round++) {
      const text = await recallText(thothMcp, w, `fill ${round}`);
      const waiting = /not yet searchable by meaning/.test(text);
      // The first recall finds none of the set embedded: no note there means meaning is off, so nothing would fill.
      if (round === 0 && !waiting) throw new Error(`meaning search did not start in the fill world:\n${text.slice(0, 1500)}`);
      if (!waiting) break;
      if (round > 20) throw new Error("the set's vectors were not all filled after 20 recalls");
    }
    const indexes = join(w.dir, "data/indexes");
    const [only] = await readdir(indexes);
    await cp(join(indexes, only!), join(out, "vectors"), { recursive: true });
    // Only the vectors (with SQLite's side files) are carried over; the word index is made again per world.
    for (const n of await readdir(join(out, "vectors"))) if (!n.startsWith("meaning.sqlite")) await rm(join(out, "vectors", n), { recursive: true, force: true });
  } finally {
    await w.close();
  }
  return out;
}

/** recall's answer text for `query`, from thoth-mcp in world `w`, as Claude Code would ask while Thoth is closed. */
async function recallText(thothMcp: string, w: Awaited<ReturnType<typeof world>>, query: string): Promise<string> {
  {
    const lines = [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: APP_NAMES[0], version: "0" } } },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "recall", arguments: { query } } },
    ];
    const input = lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
    // stdin stays open until the call is answered: thoth-mcp stops at the end of its input.
    const env = { PATH: process.env["PATH"] ?? "", HOME: w.home };
    const out = await new Promise<string>((resolve, reject) => {
      const child = spawn(thothMcp, w.server.args, { env, stdio: ["pipe", "pipe", "ignore"] });
      let stdout = "";
      child.stdout.setEncoding("utf8").on("data", (d: string) => {
        stdout += d;
        if (stdout.includes('"id":2')) child.stdin.end();
      });
      const timer = setTimeout(() => child.kill("SIGKILL"), 120_000);
      child.on("error", reject);
      child.on("close", () => {
        clearTimeout(timer);
        resolve(stdout);
      });
      child.stdin.write(input);
    });
    const answer = out
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { id?: number; result?: { isError?: boolean; content?: { text?: string }[] } })
      .find((m) => m.id === 2);
    if (!answer?.result || answer.result.isError) throw new Error("thoth-mcp did not answer recall while Thoth is closed");
    return answer.result.content?.map((c) => c.text ?? "").join("") ?? "";
  }
}

/** Free check before any credits are spent: the binary answers recall from the set for Claude Code, Thoth closed. */
async function preflight(thothMcp: string, build: Build, meaning?: string): Promise<void> {
  const w = await world(thothMcp, meaning);
  try {
    if (!(await recallText(thothMcp, w, "beta builds")).includes("Memory/beta-")) {
      throw new Error(`${build}'s thoth-mcp did not answer recall from the set while Thoth is closed`);
    }
    // With meaning: the copied vectors are found under this world's Space, so nothing is left to embed.
    if (meaning) {
      const asked = await recallText(thothMcp, w, "can someone get back a note they deleted by mistake");
      if (/not yet searchable/.test(asked)) throw new Error(`the meaning build's vectors were not found:\n${asked.slice(0, 1500)}`);
    }
  } finally {
    await w.close();
  }
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** One `claude -p` run of `task` against `thothMcp`, read from its stream-json output. */
async function runTask(claude: string, thothMcp: string, task: Task, meaning?: string): Promise<Run> {
  const w = await world(thothMcp, meaning);
  try {
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: w.home };
    delete env["CLAUDE_CONFIG_DIR"];
    const args = [
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--input-format",
      "text",
      // No command tools, user/project/local settings ignored; only the MCP server given here; no built-in tools.
      "--restricted",
      "--strict-mcp-config",
      "--mcp-config",
      w.config,
      "--tools",
      "",
      "--allowedTools",
      ALLOWED.join(","),
      "--permission-mode",
      "dontAsk",
      "--permission-prompts",
      "none",
      "--no-session-persistence",
      "--disable-slash-commands",
      "--model",
      MODEL,
      "--max-budget-usd",
      BUDGET_USD,
      "--append-system-prompt",
      SYSTEM,
    ];
    const prompt = task.project ? `You are working in the ${task.project} project.\n\n${task.prompt}` : task.prompt;
    const done = await exec(claude, args, { cwd: w.work, env, input: prompt, timeoutMs: RUN_TIMEOUT_MS });
    const run: Run = { answer: "", toolCalls: 0, toolErrors: 0, costUsd: 0 };
    const texts: string[] = [];
    let result: string | undefined;
    for (const line of done.stdout.split("\n")) {
      let event: unknown;
      try {
        event = JSON.parse(line);
      } catch {
        continue;
      }
      if (!isObject(event)) continue;
      if (event["type"] === "system" && event["subtype"] === "init" && Array.isArray(event["mcp_servers"])) {
        const thoth = (event["mcp_servers"] as unknown[]).find((s) => isObject(s) && s["name"] === "thoth");
        if (!isObject(thoth) || thoth["status"] !== "connected") run.error = "thoth MCP server not connected";
      }
      const message = isObject(event["message"]) ? event["message"] : undefined;
      if (event["type"] === "assistant") {
        if (typeof event["error"] === "string") run.error = event["error"];
        for (const c of Array.isArray(message?.["content"]) ? (message["content"] as unknown[]) : []) {
          if (!isObject(c)) continue;
          if (c["type"] === "text" && typeof c["text"] === "string") texts.push(c["text"]);
          if (c["type"] === "tool_use" && typeof c["name"] === "string" && c["name"].startsWith("mcp__thoth__")) run.toolCalls++;
        }
      }
      if (event["type"] === "user") {
        for (const c of Array.isArray(message?.["content"]) ? (message["content"] as unknown[]) : []) {
          if (isObject(c) && c["type"] === "tool_result" && c["is_error"] === true) run.toolErrors++;
        }
      }
      if (event["type"] === "result") {
        if (typeof event["result"] === "string") result = event["result"];
        if (typeof event["total_cost_usd"] === "number") run.costUsd = event["total_cost_usd"];
        if (event["is_error"] === true) run.error ??= typeof event["subtype"] === "string" ? event["subtype"] : "error";
      }
    }
    run.answer = result ?? texts.join("\n");
    if (!run.answer && !run.error) run.error = done.code === null ? "timed out" : `claude exited with ${done.code}`;
    if (/not logged in|please run \/login|invalid api key|authentication_failed/i.test(`${run.error ?? ""} ${run.answer}`)) {
      throw new Error(
        "Claude Code is not logged in under the temporary HOME. Export ANTHROPIC_API_KEY, or CLAUDE_CODE_OAUTH_TOKEN from `claude setup-token`, and run again.",
      );
    }
    return run;
  } finally {
    await w.close();
  }
}

/** `jobs` with at most `limit` at once; the first failure stops new ones from starting. */
async function pool<T>(jobs: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const out: T[] = new Array(jobs.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < jobs.length) {
      const i = next++;
      try {
        out[i] = await jobs[i]!();
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, worker));
  return out;
}

function totals(rows: Row[], build: Build) {
  const runs = rows.flatMap((r) => r.runs[build]);
  return {
    runs: runs.length,
    right: runs.filter((r) => r.right).length,
    stale: runs.filter((r) => r.stale.length > 0).length,
    tools: runs.reduce((n, r) => n + r.toolCalls, 0),
    toolErrors: runs.reduce((n, r) => n + r.toolErrors, 0),
    cost: runs.reduce((n, r) => n + r.costUsd, 0),
    errors: runs.filter((r) => r.error).length,
  };
}

function cell(rs: (Run & Grade)[]): string {
  const wrong = rs.filter((r) => !r.right);
  const marks = wrong.map((r) => (r.stale.length ? `stale: ${r.stale.join(", ")}` : `missing: ${r.missing.join(", ")}`) + (r.error ? ` (${r.error})` : ""));
  return [`${rs.length - wrong.length}/${rs.length}`, ...new Set(marks)].join("; ");
}

const builds: Build[] = MEANING ? ["main", "branch", "meaning"] : ["main", "branch"];
const NAMES: Record<Build, string> = { main: "main", branch: "Phase 1", meaning: "Phase 2 (meaning)" };
const sum = (rs: Run[]) => rs.reduce((n, r) => n + r.toolCalls, 0);

function report(rows: Row[], date: string, version: string): string {
  const t = builds.map((b) => totals(rows, b));
  const line = (name: string, f: (x: ReturnType<typeof totals>) => string | number) => `| ${name} | ${t.map(f).join(" | ")} |`;
  const escape = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
  return [
    `# Real agents: ${builds.map((b) => NAMES[b]).join(" vs ")} (${date})`,
    "",
    `Claude Code ${escape(version)}, model \`${MODEL}\`, ${REPEAT} runs per task and build, each capped at US$${BUDGET_USD}. thoth-mcp serves`,
    "the made-up set with Thoth closed. Written by `tests/memory-bench/real-agent.test.ts`.",
    ...(MEANING ? ["", "Phase 2 (meaning) is this branch's thoth-mcp with voyage-4-nano installed and every memory's vector filled."] : []),
    "",
    `| | ${builds.map((b) => NAMES[b]).join(" | ")} |`,
    `|${"---|".repeat(builds.length + 1)}`,
    line("runs right", (x) => `${x.right} / ${x.runs}`),
    line("runs with a stale fact", (x) => x.stale),
    line("tool calls", (x) => x.tools),
    line("tool errors", (x) => x.toolErrors),
    line("runs that failed", (x) => x.errors),
    line("cost (US$)", (x) => x.cost.toFixed(3)),
    "",
    `| task | type | ${builds.map((b) => `${NAMES[b]} | ${NAMES[b]} tools`).join(" | ")} |`,
    `|---|---|${"---|---|".repeat(builds.length)}`,
    ...rows.map((r) => `| ${r.task.id} | ${r.task.type} | ${builds.map((b) => `${escape(cell(r.runs[b]))} | ${sum(r.runs[b])}`).join(" | ")} |`),
    "",
    "## Wrong answers",
    "",
    "Read these before trusting the totals: the grading is by fixed strings.",
    "",
    ...rows.flatMap((r) =>
      builds.flatMap((b) => r.runs[b].filter((x) => !x.right).map((x) => `- **${r.task.id}** (${b}): ${escape(x.answer.slice(0, 400)) || "(no answer)"}`)),
    ),
    "",
  ].join("\n");
}

describe.skipIf(!enabled)("real agents with Thoth memory (manual, THOTH_REAL_MEMORY_BENCH=1)", () => {
  const binaries: Partial<Record<Build, string>> = {};
  let claude = "";
  let meaning: string | undefined;

  beforeAll(async () => {
    claude = await findClaude();
    binaries.branch = await binary("branch");
    binaries.main = await binary("main");
    await preflight(binaries.main, "main");
    await preflight(binaries.branch, "branch");
    if (MEANING) {
      meaning = await prepareMeaning(binaries.branch);
      await preflight(binaries.branch, "meaning", meaning);
    }
  }, 45 * 60_000);

  it("Phase 1 gets at least as many tasks right as main, with no stale fact", async () => {
    const tasks = JSON.parse(await readFile(join(BENCH_DIR, "tasks.json"), "utf8")) as Task[];
    const version = (await exec(claude, ["--version"], { timeoutMs: 30_000 })).stdout.trim();
    const jobs = tasks.flatMap((task) =>
      builds.flatMap((build) => Array.from({ length: REPEAT }, () => async () => {
        const run = build === "meaning" ? await runTask(claude, binaries.branch!, task, meaning) : await runTask(claude, binaries[build]!, task);
        const graded = { ...run, ...grade(task, run.answer) };
        console.log(`${task.id} ${build}: ${graded.right ? "right" : "wrong"}, stale ${graded.stale.length}, tools ${run.toolCalls}`);
        return { task, build, graded };
      })),
    );
    const done = await pool(jobs, CONCURRENCY);
    const rows: Row[] = tasks.map((task) => {
      const of = (b: Build) => done.filter((d) => d.task.id === task.id && d.build === b).map((d) => d.graded);
      return { task, runs: { main: of("main"), branch: of("branch"), meaning: of("meaning") } };
    });
    const date = new Date().toISOString().slice(0, 10);
    await mkdir(join(BENCH_DIR, "results"), { recursive: true });
    await writeFile(join(BENCH_DIR, "results", `${date}-real-agents${MEANING ? "-meaning" : ""}.md`), report(rows, date, version));
    if (meaning) await rm(meaning, { recursive: true, force: true });
    for (const b of builds) {
      const x = totals(rows, b);
      console.log(`${b}: right ${x.right}/${x.runs}, stale ${x.stale}, tools ${x.tools}`);
    }
    const main = totals(rows, "main");
    for (const b of builds.filter((b) => b !== "main")) {
      expect(totals(rows, b).right).toBeGreaterThanOrEqual(main.right);
      expect(totals(rows, b).stale).toBe(0);
    }
  }, 3 * 60 * 60_000);
});
