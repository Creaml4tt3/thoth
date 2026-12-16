import { mkdir, mkdtemp, readFile, rename, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { newStableId, sha256Hex } from "@thoth/domain";
import { Vault } from "../src/index.ts";
import { NodeSqlDriver, NodeVaultFs, openNodeVault } from "../src/node/index.ts";

const TODAY = "2026-12-16";
let root: string;
let vault: Vault;

async function put(path: string, content: string) {
  await mkdir(join(root, path, ".."), { recursive: true });
  await writeFile(join(root, path), content);
}

const texts = async (query: Partial<Parameters<Vault["listTasks"]>[0]> = {}) => (await vault.listTasks({ today: TODAY, limit: 50, ...query })).rows.map((r) => r.text);

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "thoth-tasks-"));
  await put("Daily/2026-12-16.md", "# Today\n- [ ] Call the bank 📅 2026-12-16\n- [x] Old done\n- [ ] Read a book\n");
  await put("Projects/Plan.md", "# Plan\n## Next\n- [ ] Write the plan 📅 2026-12-10\n- [ ] Ship it 📅 2026-12-20\n");
  await put("Notes.md", "- [ ] Two dates 📅 2026-12-01 📅 2026-12-02\n");
  ({ vault } = await openNodeVault(root));
});

afterEach(async () => {
  await vault.close();
  await rm(root, { recursive: true, force: true });
});

describe("tasks index", () => {
  it("indexes each task with its page, line, check offset and due date", async () => {
    const { rows, total } = await vault.listTasks({ today: TODAY, limit: 50 });
    expect(rows.map((r) => [r.path, r.text, r.due])).toEqual([
      ["Projects/Plan.md", "Write the plan", "2026-12-10"],
      ["Daily/2026-12-16.md", "Call the bank", "2026-12-16"],
      ["Projects/Plan.md", "Ship it", "2026-12-20"],
      ["Daily/2026-12-16.md", "Read a book", null],
      ["Notes.md", "Two dates 📅 2026-12-01 📅 2026-12-02", null],
    ]);
    expect(total).toBe(5);
    const plan = rows[0]!;
    const page = await vault.readPage("Projects/Plan.md");
    expect(plan).toMatchObject({ title: "Plan", line: 3, heading: "Next", dueFixed: false, repeats: false, hash: page.hash, pageId: (await vault.pageByPath("Projects/Plan.md"))!.id });
    expect(page.source.slice(plan.check - 1, plan.check + 2)).toBe("[ ]");
    expect(rows[4]!.dueFixed).toBe(true);
  });

  it("groups by date in SQL", async () => {
    expect(await texts({ due: "overdue" })).toEqual(["Write the plan"]);
    expect(await texts({ due: "today" })).toEqual(["Call the bank"]);
    expect(await texts({ due: "upcoming" })).toEqual(["Ship it"]);
    expect(await texts({ due: "none" })).toEqual(["Read a book", "Two dates 📅 2026-12-01 📅 2026-12-02"]);
    expect(await vault.taskCounts({ today: TODAY })).toEqual({ overdue: 1, today: 1, upcoming: 1, none: 2, done: 1 });
  });

  it("only open tasks are listed", async () => {
    expect(await texts()).not.toContain("Old done");
  });

  it("pages with limit and offset, total counted before them", async () => {
    const page = await vault.listTasks({ today: TODAY, limit: 2, offset: 1 });
    expect(page.rows.map((r) => r.text)).toEqual(["Call the bank", "Ship it"]);
    expect(page.total).toBe(5);
  });

  it("follows moves and deletes made in Thoth", async () => {
    await vault.move("Projects/Plan.md", "Archive/Plan.md");
    expect((await vault.listTasks({ today: TODAY, limit: 50, due: "overdue" })).rows[0]!.path).toBe("Archive/Plan.md");
    const notes = await vault.readPage("Notes.md");
    await vault.deleteFileAtomic("Notes.md", { expectedHash: notes.hash });
    expect(await texts({ due: "none" })).toEqual(["Read a book"]);
  });

  it("follows changes made outside Thoth", async () => {
    await writeFile(join(root, "Notes.md"), "- [ ] Changed outside\n");
    await rename(join(root, "Projects/Plan.md"), join(root, "Plan moved.md"));
    await unlink(join(root, "Daily/2026-12-16.md"));
    await vault.reconcile();
    const { rows } = await vault.listTasks({ today: TODAY, limit: 50 });
    expect(rows.map((r) => [r.path, r.text])).toEqual([
      ["Plan moved.md", "Write the plan"],
      ["Plan moved.md", "Ship it"],
      ["Notes.md", "Changed outside"],
    ]);
  });

  it("survives a rebuild and a duplicate-id reassignment", async () => {
    const before = await vault.listTasks({ today: TODAY, limit: 50 });
    await vault.rebuildIndex();
    expect(await vault.listTasks({ today: TODAY, limit: 50 })).toEqual(before);

    const id = newStableId(Date.now());
    await put("A/Twin.md", `---\nthoth_id: ${id}\n---\n- [ ] Twin A\n`);
    await put("B/Twin.md", `---\nthoth_id: ${id}\n---\n- [ ] Twin B\n`);
    await vault.reconcile();
    const owner = async (path: string) => (await vault.pageByPath(path))!.id;
    const twins = async () => (await vault.listTasks({ today: TODAY, limit: 50, words: "Twin" })).rows.map((r) => [r.path, r.pageId]);
    expect(await twins()).toEqual([
      ["A/Twin.md", await owner("A/Twin.md")],
      ["B/Twin.md", await owner("B/Twin.md")],
    ]);
    await unlink(join(root, "A/Twin.md"));
    await vault.reconcile();
    expect(await owner("B/Twin.md")).toBe(id);
    expect(await twins()).toEqual([["B/Twin.md", id]]);
  });

  it("a tick that leaves the file the same size is indexed", async () => {
    const page = await vault.readPage("Daily/2026-12-16.md");
    await vault.writeFileAtomic("Daily/2026-12-16.md", new TextEncoder().encode(page.source.replace("- [ ] Call", "- [x] Call")), { expectedHash: page.hash });
    expect(await texts({ due: "today" })).toEqual([]);
  });

  it("exclusions run before counts and limits", async () => {
    await put("Templates/Daily.md", "- [ ] From a template\n");
    await put("Memory/Note.md", "- [ ] From a memory\n");
    await put("Projects/templates/x.md", "- [ ] Nested templates folder is kept\n");
    await vault.reconcile();
    const { rows, total } = await vault.listTasks({ today: TODAY, limit: 50, exclude: ["templates", "Memory"] });
    expect(rows.map((r) => r.text)).not.toContain("From a template");
    expect(rows.map((r) => r.text)).not.toContain("From a memory");
    expect(rows.map((r) => r.text)).toContain("Nested templates folder is kept");
    expect(total).toBe(6);
    expect(await vault.taskCounts({ today: TODAY, exclude: ["Templates", "Memory"] })).toEqual({ overdue: 1, today: 1, upcoming: 1, none: 3, done: 1 });
    // Ticked tasks are counted under the same exclusions (the view's "All done." versus "No open tasks").
    await put("Memory/Done.md", "- [x] A done memory\n");
    await vault.reconcile();
    expect((await vault.taskCounts({ today: TODAY, exclude: ["Memory"] })).done).toBe(1);
    expect((await vault.taskCounts({ today: TODAY })).done).toBe(2);
  });

  it("matches folders by whole segments, never as a pattern (Review Focus 4)", async () => {
    await put("a_b/x.md", "- [ ] In a_b\n");
    await put("aXb/y.md", "- [ ] In aXb\n");
    await put("Proj/z.md", "- [ ] In Proj\n");
    await put("100%/w.md", "- [ ] In 100%\n");
    await put("100x/v.md", "- [ ] In 100x\n");
    await vault.reconcile();
    expect(await texts({ folder: "a_b" })).toEqual(["In a_b"]);
    expect(await texts({ folder: "Proj" })).toEqual(["In Proj"]);
    const kept = await texts({ exclude: ["100%"] });
    expect(kept).not.toContain("In 100%");
    expect(kept).toContain("In 100x");
  });

  it("words match the task text or the page title, Thai substrings included", async () => {
    await put("งาน.md", "- [ ] ส่งงานลูกค้า\n");
    await vault.reconcile();
    expect(await texts({ words: "ส่ง" })).toEqual(["ส่งงานลูกค้า"]);
    expect(await texts({ words: "bank call" })).toEqual(["Call the bank"]);
    expect(await texts({ words: "plan" })).toEqual(["Write the plan", "Ship it"]);
  });

  it("an upgrade from version 5 that stops halfway is done again in full on the next open", async () => {
    await vault.close();
    const file = join(root, ".thoth", "index.sqlite");
    const old = new NodeSqlDriver(file);
    await old.run("UPDATE schema_meta SET value = '5' WHERE key = 'version'", []);
    await old.exec("DELETE FROM tasks");
    await old.close();
    // The app stops after the first table is dropped.
    const crashing = new NodeSqlDriver(file);
    let drops = 0;
    const exec = crashing.exec.bind(crashing);
    crashing.exec = async (statement: string) => {
      if (statement.startsWith("DROP TABLE") && ++drops === 2) throw new Error("the app stopped");
      return exec(statement);
    };
    await expect(Vault.open({ fs: new NodeVaultFs(root), sql: crashing })).rejects.toThrow("the app stopped");
    await crashing.close().catch(() => undefined);
    ({ vault } = await openNodeVault(root));
    expect(await texts({ due: "today" })).toEqual(["Call the bank"]);
  });

  it("an index from version 5 is rebuilt with tasks", async () => {
    await vault.close();
    const sql = new NodeSqlDriver(join(root, ".thoth", "index.sqlite"));
    await sql.run("UPDATE schema_meta SET value = '5' WHERE key = 'version'", []);
    await sql.exec("DROP TABLE IF EXISTS tasks");
    await sql.close();
    ({ vault } = await openNodeVault(root));
    expect(await texts({ due: "today" })).toEqual(["Call the bank"]);
    expect(sha256Hex(await readFile(join(root, "Notes.md")))).toBeTruthy();
  });
});
