/**
 * The test host never sees the real home folder (plan 2026-12-03 Task 11): a harness started without `env.HOME` gets
 * a temporary home of its own (`HOME`, `USERPROFILE`, `CODEX_HOME`), removed when it closes, and a transport asked to
 * use the real home refuses before it starts anything. Otherwise the Connected apps cards would count the developer's
 * own Claude Code memories, and Set up could change their agents' settings.
 */
import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { StdioTransport } from "@thoth/platform/stdio";
import { buildHarness, tempDir } from "./harness.ts";

let transport: StdioTransport | undefined;
let data: string | undefined;
afterEach(async () => {
  await transport?.close();
  transport = undefined;
  if (data) await rm(data, { recursive: true, force: true });
});

it("gives the harness a home of its own, and removes it on close", async () => {
  // A data folder: Connected apps (and so the setup status) need one.
  transport = new StdioTransport({ binary: await buildHarness(), dataDir: (data = await tempDir("thoth-home-test-data-")) });
  const home = transport.home!;
  expect(home).toMatch(/thoth-home-/);
  expect(home.startsWith(join(homedir(), "."))).toBe(false);
  await mkdir(join(home, ".claude/projects/p/memory"), { recursive: true });
  await writeFile(join(home, ".claude/projects/p/memory/a.md"), "a");
  await writeFile(join(home, ".claude/projects/p/memory/b.md"), "b");
  const status = (await transport.call("mcp.setupStatus", {})) as Record<string, { memories?: unknown }>;
  // The host counted the two files planted in its own home, whatever the developer's home holds.
  expect(status["claude-code"]?.memories).toBe(2);
  await transport.close();
  transport = undefined;
  expect(await stat(home).then(() => true, () => false)).toBe(false);
});

it("sets an app up and takes Thoth out again, leaving its file as it was", async () => {
  transport = new StdioTransport({ binary: await buildHarness(), dataDir: (data = await tempDir("thoth-home-test-data-")) });
  await mkdir(join(transport.home!, ".cursor"));
  // As the host writes it: on macOS the temporary folder is behind a link.
  const file = join(await realpath(join(transport.home!, ".cursor")), "mcp.json");
  await writeFile(file, '{"mine" :1}');
  const cursor = async () => (await transport!.call("mcp.setupStatus", {})).cursor;
  expect(await cursor()).toEqual({ server: "none", files: [{ path: file, what: "server", backup: true }], names: [], lastUsed: null });
  await transport.call("mcp.install", { app: "cursor" });
  expect((await cursor()).server).toBe("this");
  const done = await transport.call("mcp.disconnect", { app: "cursor" });
  expect(done).toMatchObject({ server: "restored", files: [{ path: file, what: "server" }] });
  expect(done.files[0]!.backup).toMatch(/mcp\.json\.thoth\.bak$/);
  expect(await readFile(file, "utf8")).toBe('{"mine" :1}');
});

it("refuses the real home folder before it starts the harness", () => {
  for (const env of [{ HOME: homedir() }, { HOME: "/tmp/x", USERPROFILE: homedir() }, { HOME: "/tmp/x", CODEX_HOME: join(homedir(), ".codex") }]) {
    expect(() => new StdioTransport({ binary: "/nonexistent/thoth-host-stdio", env })).toThrow(/real home folder/);
  }
});

it("refuses a link to the real home folder, and a folder inside it reached through one", async () => {
  const dir = await mkdtemp(join(tmpdir(), "thoth-home-link-"));
  try {
    const link = join(dir, "home");
    await symlink(homedir(), link, process.platform === "win32" ? "junction" : "dir");
    for (const env of [{ HOME: link }, { HOME: join(link, "not-there-yet") }, { HOME: "/tmp/x", CODEX_HOME: join(link, ".codex") }]) {
      expect(() => new StdioTransport({ binary: "/nonexistent/thoth-host-stdio", env })).toThrow(/real home folder/);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
