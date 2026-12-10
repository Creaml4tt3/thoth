/**
 * Builds `thoth-mcp` (ADR-0021) and `thoth`, the CLI (ADR-0064), for the desktop bundle: Tauri's `externalBin`
 * (`apps/desktop/src-tauri/tauri.sidecar.conf.json`) expects `src-tauri/binaries/<program>-<target triple>[.exe]`, and
 * puts each next to the app's own program, where Settings → Connected apps points apps (and the PATH switch) to it. One
 * `cargo build -p thoth-mcp` builds both.
 *
 *   node scripts/build-mcp-sidecar.ts <target triple | universal-apple-darwin>
 *
 * The universal macOS build is the two Apple builds joined with `lipo`, and each is kept under its own name too. The release workflow runs this before
 * `tauri build --config src-tauri/tauri.sidecar.conf.json`.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
export const BINARIES = join(REPO, "apps", "desktop", "src-tauri", "binaries");

export interface SidecarPlan {
  /** `cargo build` argument lists, one per target. */
  builds: string[][];
  /** The built programs, in the order of `builds`. */
  built: string[];
  /** The file Tauri bundles. */
  output: string;
  /**
   * Each built program under its own target's name: a universal build compiles each architecture on its own, and
   * Tauri's build script looks for that architecture's sidecar then.
   */
  copies: [string, string][];
  /** Join the built programs with `lipo` (universal macOS) instead of copying the one. */
  lipo: boolean;
}

/** The programs of the `thoth-mcp` crate that ship in the bundle. */
export const PROGRAMS = ["thoth-mcp", "thoth"] as const;

export function sidecarPlan(
  target: string,
  targetDir = process.env.CARGO_TARGET_DIR ?? join(REPO, "target"),
  program: (typeof PROGRAMS)[number] = "thoth-mcp",
): SidecarPlan {
  if (!/^[a-z0-9_]+(-[a-z0-9_]+){2,3}$/.test(target)) throw new Error(`Not a target triple: ${target}`);
  const targets = target === "universal-apple-darwin" ? ["aarch64-apple-darwin", "x86_64-apple-darwin"] : [target];
  const exe = target.includes("windows") ? ".exe" : "";
  return {
    builds: targets.map((t) => ["build", "--release", "--locked", "-p", "thoth-mcp", "--target", t]),
    built: targets.map((t) => join(targetDir, t, "release", `${program}${exe}`)),
    output: join(BINARIES, `${program}-${target}${exe}`),
    copies: targets.map((t) => [join(targetDir, t, "release", `${program}${exe}`), join(BINARIES, `${program}-${t}${exe}`)]),
    lipo: targets.length > 1,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = process.argv[2];
  if (!target) {
    console.error("usage: node scripts/build-mcp-sidecar.ts <target triple | universal-apple-darwin>");
    process.exit(2);
  }
  const plans = PROGRAMS.map((program) => sidecarPlan(target, undefined, program));
  // The builds are the same for every program of the crate: run them once.
  for (const args of plans[0]!.builds) execFileSync("cargo", args, { cwd: REPO, stdio: "inherit" });
  mkdirSync(BINARIES, { recursive: true });
  for (const plan of plans) {
    for (const [from, to] of plan.copies) copyFileSync(from, to);
    if (plan.lipo) execFileSync("lipo", ["-create", "-output", plan.output, ...plan.built], { stdio: "inherit" });
    console.log(`${plan.output}`);
  }
}
