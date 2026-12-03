// Restore (ADR-0059, spec §1.8): an earlier version written back as an ordinary save, through the page session.
import { describe, expect, it } from "vitest";
import type { Writer } from "@thoth/platform";
import { createPageSession, type EditorBridge, type PageStore } from "../src/editor/page-session.ts";

class Conflict extends Error {}

function memoryStore(initial: string, kind: PageStore["kind"] = "file") {
  let source = initial;
  let version = 1;
  const writes: { text: string; by: Writer | undefined }[] = [];
  const store: PageStore = {
    kind,
    read: async () => ({ source, hash: `h${version}`, editable: true }),
    write: async (next, expected, by) => {
      if (expected !== `h${version}`) throw new Conflict("stale");
      source = next;
      version += 1;
      writes.push({ text: next, by });
      return `h${version}`;
    },
    writeCopy: async () => ({ ref: "copy", label: "copy" }),
    isConflict: (e) => e instanceof Conflict,
  };
  return {
    store,
    writes,
    disk: () => source,
    change(next: string) {
      source = next;
      version += 1;
    },
  };
}

function editor(): EditorBridge & { text: string } {
  const ed = { text: "", markdown: () => ed.text, load: (s: string) => void (ed.text = s), setEditable: () => undefined };
  return ed;
}

async function opened(initial: string, kind: PageStore["kind"] = "file") {
  const page = memoryStore(initial, kind);
  const ed = editor();
  const session = createPageSession({ store: page.store, editor: ed, autosaveMs: 0, now: () => new Date(0), onWritten: () => undefined });
  await session.open();
  return { page, ed, session };
}

const by: Writer = { kind: "restore", from: 3, at: 1000 };

describe("PageSession.restore", () => {
  it("saves pending edits first, then writes the old text on the known hash, by restore, into the editor", async () => {
    const { page, ed, session } = await opened("v1");
    ed.text = "v2, typed";
    session.noteEdited();
    // What it replaced is the text with the pending edits, so an Undo puts those back, not the version before them.
    expect(await session.restore("v0", by)).toEqual({ replaced: "v2, typed" });
    expect(page.writes).toEqual([
      { text: "v2, typed", by: undefined },
      { text: "v0", by },
    ]);
    expect(ed.text).toBe("v0");
    expect(session.getState().save).toBe("saved");
  });

  it("says what it replaced when there were no pending edits, and writes nothing for the same text", async () => {
    const { page, session } = await opened("v1");
    expect(await session.restore("v1", by)).toEqual({ replaced: "v1" });
    expect(page.writes).toEqual([]);
    expect(await session.restore("v0", by)).toEqual({ replaced: "v1" });
  });

  it("stops when saving the pending edits opens a conflict: nothing more is written", async () => {
    const { page, ed, session } = await opened("v1");
    page.change("changed elsewhere");
    ed.text = "mine";
    session.noteEdited();
    expect(await session.restore("v0", by)).toBe("conflict");
    expect(page.writes).toEqual([]);
    expect(session.getState().conflict).not.toBeNull();
  });

  it("writes nothing when the page changed since it was read, and follows the change", async () => {
    const { page, ed, session } = await opened("v1");
    page.change("changed elsewhere");
    expect(await session.restore("v0", by)).toBe("conflict");
    expect(page.writes).toEqual([]);
    expect(page.disk()).toBe("changed elsewhere");
    // checkDisk ran: with no edits here, the page reloaded the change.
    expect(ed.text).toBe("changed elsewhere");
  });

  it("treats a server's refusal (412) as a conflict", async () => {
    const { page, session } = await opened("v1", "workspace");
    page.change("a newer revision");
    expect(await session.restore("v0", by)).toBe("conflict");
    expect(page.writes).toEqual([]);
  });
});

describe("PageSession.restore with an expected text (ADR-0060 rule 5)", () => {
  const you: Writer = { kind: "you" };
  it("writes when the page, the editor and the disk are all the version that was seen", async () => {
    const { page, ed, session } = await opened("# A\n");
    expect(await session.restore("# A\n\n## Plan\n", you, { expected: "# A\n" })).toEqual({ replaced: "# A\n" });
    expect(page.disk()).toBe("# A\n\n## Plan\n");
    expect(ed.text).toBe("# A\n\n## Plan\n");
  });

  it("writes nothing over text typed since, and keeps that text", async () => {
    const { page, ed, session } = await opened("# A\n");
    ed.text = "# A\nx";
    session.noteEdited();
    expect(await session.restore("# A\n\n## Plan\n", you, { expected: "# A\n" })).toBe("conflict");
    expect(page.writes.map((w) => w.text)).not.toContain("# A\n\n## Plan\n");
    expect(ed.text).toBe("# A\nx");
  });

  it("writes nothing when the page it last read is not the one seen, or the disk changed", async () => {
    const { page, session } = await opened("# A\n");
    expect(await session.restore("T", you, { expected: "# B\n" })).toBe("conflict");
    page.change("# A\nfrom an agent");
    expect(await session.restore("T", you, { expected: "# A\n" })).toBe("conflict");
    expect(page.writes).toEqual([]);
  });
});
