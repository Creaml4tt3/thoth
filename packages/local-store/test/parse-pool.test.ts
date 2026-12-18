import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decodeText, parsePageTree, parseTasks } from "@thoth/content";
import { sha256Hex } from "@thoth/domain";
import { inThreadPool, parseOne, type ParseInput, type ParsePool } from "../src/parse-pool.ts";
import { Vault } from "../src/vault.ts";
import { NodeSqlDriver, NodeVaultFs } from "../src/node/index.ts";

/** A frozen copy of the parse `reconcileFiles` did inline before the pool (0.19.0 speed plan, Task 4): the oracle. */
function reference({ path, bytes }: ParseInput): unknown {
  try {
    const hash = sha256Hex(bytes);
    const text = decodeText(bytes).text;
    const { doc, tree } = parsePageTree(path, text);
    return { path, hash, doc, tasks: parseTasks(text, { tree, bodyOffset: doc.bodyOffset }) };
  } catch (error) {
    return { path, error: String((error as Error).message) };
  }
}

const CONTENT_SAMPLE = `---
# keep this comment
title: Overview
aliases: [Home, Start]
tags:
  - project
custom_plugin_key: { nested: true }
---
# Overview

See [[Architecture]] and [[Architecture#Goals|the goals]] or [[Notes/Daily#^abc123]].

> [!warning] Careful
> Mind the [link](../Other%20Page.md#Intro "title").

- [ ] open task
- [x] done task

![[diagram.svg]]

![alt](<Assets/my image.png>)

| col | link |
|-----|------|
| a   | [[Table Target\\|alias]] |

\`\`\`ts
const x = "[[NotALink]]";
\`\`\`

Inline \`[[AlsoNot]]\` and #inline-tag and https://example.com/#nottag.

Paragraph with anchor ^para-1

[ref-def]: Reference%20Target.md

<details><summary>[[InHtml]]</summary></details>
`;

/** Every Markdown sample in packages/content/test/content.test.ts and tasks.test.ts, then the edge cases. */
const CORPUS: string[] = [
  CONTENT_SAMPLE,
  "---\ntitle: x\nno close",
  "Hello\n",
  "\uFEFF---\r\na: 1\r\n---\r\nBody\r\n",
  "---\na: [unclosed\n---\nbody",
  "Just text with [[Link]].\n",
  "[[x]]",
  "---\naliases: [Start]\ntitle: 'Quoted'\nlist:\n    - deep indent\n---\nBody\n",
  "---\na: 1\nnested:\n  x: 1\n  y: 2\nb: [1, 2]\n---\nBody\n",
  "---\na: 1\n---\nBody",
  "---\nthoth_id: a\nthoth_id: b\n---\nBody\n",
  "---\na: 1\n---\nBody\r\nMore\r\n",
  "---\r\na: 1\r\n---\r\nBody\nMore\n",
  "- a\n- [ ] b\n  - [x] c\n- d\n",
  "1. [ ] one\n* [X] two\n+ [ ] three\n",
  "```\n- [ ] x\n```\n",
  "    - [ ] x\n",
  "<div>\n- [ ] x\n</div>\n",
  "<!--\n- [ ] x\n-->\n",
  '---\nt: "- [ ] x"\n---\n',
  '---\nt: "- [ ] x"\n---\n- [ ] real\n',
  "> - [ ] q\n",
  "> [!note]\n> - [ ] c\n",
  ...["📅 2026-12-20", "📅️ 2026-12-20", "📆 2026-12-20", "🗓 2026-12-20", "🗓️ 2026-12-20", "[due:: 2026-12-20]", "(due:: 2026-12-20)"].map((m) => `- [ ] Pay rent ${m}\n`),
  ...["`📅 2026-12-20`", "[x](📅 2026-12-20)", "[[📅 2026-12-20]]", "\\📅 2026-12-20", "%%📅 2026-12-20%%"].map((r) => `- [ ] Pay ${r}\n`),
  ...["📅 2026-12-20 [due:: 2026-12-21]", "📅 2026-02-30", "📅 2026-13-01"].map((r) => `- [ ] Pay ${r}\n`),
  ...["🔁 every week", "[repeat:: every week]", "(repeat:: every week)"].map((r) => `- [ ] Water plants ${r}\n`),
  "- [ ] Once\n",
  "- [ ] Do it  \r\n",
  "- [ ] Do it",
  "- [ ] Do ⏳ 2026-12-01 ✅ 2026-12-02 ^ab12\n",
  "- [ ] Do 🔁 every day ❌ 2026-12-02\n",
  "- [ ] Do it ^ab12\n",
  "- [ ] Call [[People/Mali|Mali]] about [the plan](Plan.md) 📅 2026-12-20\n",
  "- [ ] See [[Plan]]\n",
  "- [ ] w\n# A\n- [ ] x\n## B\n- [ ] y\n",
  "# H\r\n- [ ] a\n- [ ] b\r\n- [ ] c",
  "\uFEFF- [ ] x",
  "- [ ] ก่อนนี้ 🚀 ส่งงาน 📅 2026-12-20",
  "- [ ]\n- [ ] 📅 2026-12-20\n- [ ]   \n",
  "\uFEFF---\ntitle: Plan\n---\n# Week\n\n- [ ] Call the bank 📅 2026-12-16\n  - [x] Nested\n\n```\n- [ ] not a task\n```\n",
  // Thai text, emoji, CRLF and a BOM together.
  "\uFEFF---\r\ntitle: บันทึกประจำวัน 🌏\r\ntags: [งาน]\r\n---\r\n# หัวข้อ 🎯\r\n\r\nไปที่ [[หน้าอื่น|ลิงก์]] 👩‍👩‍👧 #แท็ก\r\n\r\n- [ ] ส่งรายงาน 📅 2026-12-24\r\n",
];

const encoder = new TextEncoder();
const inputs: ParseInput[] = [
  ...CORPUS.map((text, i) => ({ path: i % 2 ? `Notes/บันทึก ${i} 🚀.md` : `Page ${i}.md`, bytes: encoder.encode(text) })),
  { path: "Invalid.md", bytes: new Uint8Array([0xff, 0xfe, 0x41]) },
  { path: "Big.md", bytes: encoder.encode(`---\ntitle: Big\n---\n${Array.from({ length: 4000 }, (_, i) => `## Part ${i}\n\nText [[Link ${i}]] ส่วน ${i} 🚀\n- [ ] Task ${i} 📅 2026-12-${String((i % 28) + 1).padStart(2, "0")}\n`).join("")}`) },
];

describe("parseOne", () => {
  it("covers a 300 KB page", () => {
    expect(inputs.at(-1)!.bytes.length).toBeGreaterThan(300_000);
  });

  // About 3.5 s alone (the 300 KB page, parsed twice): over the 5 s default while other test files load the machine.
  it("gives exactly what the inline parse gave, for every page in the corpus", () => {
    for (const input of inputs) expect(JSON.stringify(parseOne(input)), input.path).toBe(JSON.stringify(reference(input)));
  }, 30_000);

  it("gives output that survives structuredClone (a worker reply)", () => {
    for (const input of inputs) {
      const out = parseOne(input);
      expect(JSON.stringify(structuredClone(out)), input.path).toBe(JSON.stringify(out));
    }
  });
});

describe("inThreadPool", () => {
  // The 300 KB page parsed twice, as in the parity test above: over the 5 s default under a full-suite load.
  it("maps parseOne, in input order", async () => {
    expect(JSON.stringify(await inThreadPool.parse(inputs))).toBe(JSON.stringify(inputs.map(reference)));
  }, 30_000);
});

describe("Vault.open with a parse pool", () => {
  it("reads the next chunk while the pool parses this one", async () => {
    const root = await mkdtemp(join(tmpdir(), "thoth-parse-overlap-"));
    try {
      for (let i = 0; i < 600; i++) await writeFile(join(root, `P${i}.md`), `# P${i}\n`);
      const fs = new NodeVaultFs(root);
      await fs.mkdirp(".thoth");
      let reads = 0;
      const counted = Object.create(fs) as NodeVaultFs;
      counted.readFiles = (paths: readonly string[]) => (reads++, fs.readFiles(paths));
      const readsAtParse: number[] = [];
      const parse = {
        parse: async (inputs: readonly ParseInput[]) => (readsAtParse.push(reads), inputs.map(parseOne)),
        close: () => undefined,
      };
      const { vault, report } = await Vault.open({ fs: counted, sql: new NodeSqlDriver(join(fs.root, ".thoth", "index.sqlite")), parse });
      try {
        // 600 pages: three chunks of `READ_MANY` (256); each parse starts with the next chunk's read already asked for.
        expect(readsAtParse).toEqual([2, 3, 3]);
        expect(report.added).toHaveLength(600);
      } finally {
        await vault.close();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("parses every page read through the pool given, and a page it could not parse gets a warning", async () => {
    const root = await mkdtemp(join(tmpdir(), "thoth-parse-pool-"));
    try {
      await mkdir(join(root, "Notes"));
      await writeFile(join(root, "Notes/A.md"), "# A\n\nSee [[B]].\n");
      await writeFile(join(root, "B.md"), "# B\n");
      const seen: string[] = [];
      const parse = {
        parse: async (inputs: readonly ParseInput[]) => {
          seen.push(...inputs.map((i) => i.path));
          return inputs.map((i) => (i.path === "B.md" ? { path: i.path, error: "worker said no" } : parseOne(i)));
        },
        close: () => undefined,
      };
      const fs = new NodeVaultFs(root);
      await fs.mkdirp(".thoth");
      const { vault, report } = await Vault.open({ fs, sql: new NodeSqlDriver(join(fs.root, ".thoth", "index.sqlite")), parse });
      try {
        expect(seen.sort()).toEqual(["B.md", "Notes/A.md"]);
        expect(report.added).toEqual(["Notes/A.md"]);
        expect(report.warnings).toContainEqual({ path: "B.md", code: "unreadable_file", message: "Not indexed: worker said no" });
      } finally {
        await vault.close();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("never sends a page whose mtime changed but content did not to the pool (a sync tool, a checkout)", async () => {
    const root = await mkdtemp(join(tmpdir(), "thoth-parse-pool-"));
    try {
      await writeFile(join(root, "A.md"), "# A\n\nSee [[B]].\n");
      await writeFile(join(root, "B.md"), "# B\n");
      const open = async (parse: ParsePool) => {
        const fs = new NodeVaultFs(root);
        await fs.mkdirp(".thoth");
        return Vault.open({ fs, sql: new NodeSqlDriver(join(fs.root, ".thoth", "index.sqlite")), parse });
      };
      await (await open(inThreadPool)).vault.close();
      await utimes(join(root, "A.md"), new Date(2020, 0, 1), new Date(2020, 0, 1));
      await writeFile(join(root, "B.md"), "# B changed\n");
      const seen: string[] = [];
      const counting: ParsePool = { parse: async (inputs) => (seen.push(...inputs.map((i) => i.path)), inputs.map(parseOne)), close: () => undefined };
      const { vault, report } = await open(counting);
      await vault.close();
      expect(seen).toEqual(["B.md"]);
      expect(report.updated).toEqual(["B.md"]);
      expect(report.unchanged).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
