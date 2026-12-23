// One page session per page per window (ADR-0030 rule 10): two editors on one page save once, with no conflict.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canType, type EditorBridge, type PageStore } from "../src/editor/page-session.ts";
import { createSessionPool, editPageOnDisk, poolFor, type SessionPool } from "../src/editor/session-pool.ts";

class Conflict extends Error {}

/** A page in memory with compare-and-swap writes, like a file. */
function memoryStore(initial: string) {
  let source = initial;
  let version = 1;
  const writes: string[] = [];
  const store: PageStore = {
    kind: "file",
    read: async () => ({ source, hash: `h${version}`, editable: true }),
    write: async (next, expected) => {
      if (expected !== `h${version}`) throw new Conflict("stale");
      source = next;
      version += 1;
      writes.push(next);
      return `h${version}`;
    },
    writeCopy: async () => ({ ref: "copy", label: "copy" }),
    isConflict: (e) => e instanceof Conflict,
  };
  return {
    store,
    writes,
    disk: () => source,
    /** Someone else changes the file. */
    change(next: string) {
      source = next;
      version += 1;
    },
  };
}

function fakeEditor(): EditorBridge & { text: string; loads: number; editable: boolean } {
  const ed = {
    text: "",
    loads: 0,
    editable: true,
    markdown: () => ed.text,
    load(s: string) {
      ed.text = s;
      ed.loads += 1;
    },
    setEditable(e: boolean) {
      ed.editable = e;
    },
  };
  return ed;
}

let flushers: Set<() => Promise<boolean>>;
/** A page already left: only closing the window waits for it. */
let closers: Set<() => Promise<boolean>>;
let pool: SessionPool;
const flushToClose = async () => (await Promise.all([...flushers, ...closers].map((f) => f()))).every(Boolean);
const flushAll = async () => (await Promise.all([...flushers].map((f) => f()))).every(Boolean);
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  flushers = new Set();
  closers = new Set();
  pool = createSessionPool({
    autosaveMs: 0,
    now: () => new Date(0),
    syncMs: 20,
    registerFlush: (f, _name, onlyClosing) => {
      const set = onlyClosing ? closers : flushers;
      set.add(f);
      return () => void set.delete(f);
    },
  });
});
afterEach(() => vi.useRealTimers());

async function twoEditors(text = "# A\n") {
  const page = memoryStore(text);
  const a = fakeEditor();
  const b = fakeEditor();
  const ma = pool.acquire("file\nroot\nA.md", { store: page.store, editor: { current: a }, onWritten: () => undefined });
  await settle();
  const mb = pool.acquire("file\nroot\nA.md", { store: page.store, editor: { current: b }, onWritten: () => undefined });
  await settle();
  return { page, a, b, ma, mb };
}

describe("two editors on one page", () => {
  it("share one session, and the second starts with the page", async () => {
    const { a, b, ma, mb } = await twoEditors();
    expect(mb.session).toBe(ma.session);
    expect(a.text).toBe("# A\n");
    expect(b.text).toBe("# A\n");
    expect(flushers.size).toBe(1);
    expect(pool.size()).toBe(1);
  });

  it("an edit in one reaches the other, and is saved once, with no conflict", async () => {
    const { page, a, b, ma, mb } = await twoEditors();
    a.text = "# A\n\nfrom the left\n";
    ma.edited();
    await new Promise((r) => setTimeout(r, 40));
    expect(b.text).toBe(a.text);
    // Then the right one is edited, after it got focus.
    mb.focused();
    b.text = "# A\n\nfrom the left\n\nand the right\n";
    mb.edited();
    expect(await flushAll()).toBe(true);
    expect(page.writes).toEqual(["# A\n\nfrom the left\n\nand the right\n"]);
    expect(ma.session.getState().conflict).toBeNull();
    // A second flush writes nothing more.
    expect(await flushAll()).toBe(true);
    expect(page.writes.length).toBe(1);
  });

  it("focus brings the other's last edit at once, before the delay", async () => {
    const { a, b, ma, mb } = await twoEditors();
    a.text = "# A\n\ntyped\n";
    ma.edited();
    mb.focused();
    expect(b.text).toBe("# A\n\ntyped\n");
    expect(mb.owner()).toBe(true);
    expect(ma.owner()).toBe(false);
  });

  it("a change on disk reaches both editors", async () => {
    const { page, a, b, ma } = await twoEditors();
    page.change("# A\n\nchanged elsewhere\n");
    await ma.session.checkDisk();
    expect(a.text).toBe("# A\n\nchanged elsewhere\n");
    expect(b.text).toBe("# A\n\nchanged elsewhere\n");
    expect(ma.session.getState().conflict).toBeNull();
  });

  it("only one of them shows the conflict dialog", async () => {
    const { page, a, ma, mb } = await twoEditors();
    a.text = "# A\n\nmine\n";
    ma.edited();
    page.change("# A\n\ntheirs\n");
    await ma.session.checkDisk();
    expect(ma.session.getState().conflict).not.toBeNull();
    expect([ma.owner(), mb.owner()]).toEqual([true, false]);
  });

  it("an editor that leaves with an edit gives it to the other, which saves it", async () => {
    const { page, a, b, ma } = await twoEditors();
    a.text = "# A\n\nlast words\n";
    ma.edited();
    ma.release();
    expect(b.text).toBe("# A\n\nlast words\n");
    expect(await flushAll()).toBe(true);
    expect(page.writes).toEqual(["# A\n\nlast words\n"]);
  });
});

describe("the last editor", () => {
  it("a flush while a save is being written waits for it, and writes what was undone meanwhile", async () => {
    const { page, a, ma } = await twoEditors();
    const write = page.store.write;
    let go!: () => void;
    const gate = new Promise<void>((r) => (go = r));
    page.store.write = async (...args) => {
      page.store.write = write;
      await gate;
      return write(...args);
    };
    a.text = "# A\n\ntyped\n";
    ma.edited();
    const first = ma.session.save();
    await settle();
    // Undone: the editor is as the last text known on disk, which the write under way is about to change.
    a.text = "# A\n";
    ma.edited();
    const flushed = flushAll();
    go();
    await first;
    expect(await flushed).toBe(true);
    expect(page.disk()).toBe("# A\n");
  });

  it("a flush behind a save being written never puts older text over newer", async () => {
    const { page, a, ma } = await twoEditors();
    const write = page.store.write;
    let go!: () => void;
    const gate = new Promise<void>((r) => (go = r));
    page.store.write = async (...args) => {
      page.store.write = write;
      await gate;
      return write(...args);
    };
    const type = (text: string) => {
      a.text = text;
      ma.edited();
    };
    type("# A\n\none\n");
    void ma.session.save();
    await settle();
    type("# A\n");
    void ma.session.save();
    const flushed = flushAll();
    type("# A\n\nnewer\n");
    go();
    expect(await flushed).toBe(true);
    expect(page.disk()).toBe("# A\n\nnewer\n");
    expect(a.text).toBe("# A\n\nnewer\n");
  });

  it("the last editor leaving while a save is being written still saves what it showed", async () => {
    const { page, a, ma, mb } = await twoEditors();
    mb.release();
    const write = page.store.write;
    let go!: () => void;
    const gate = new Promise<void>((r) => (go = r));
    page.store.write = async (...args) => {
      page.store.write = write;
      await gate;
      return write(...args);
    };
    a.text = "# A\n\none\n";
    ma.edited();
    void ma.session.save();
    await settle();
    a.text = "# A\n";
    ma.edited();
    ma.release();
    a.text = "gone";
    go();
    await vi.waitFor(() => expect(pool.size()).toBe(0));
    expect(page.disk()).toBe("# A\n");
  });

  /** The next `method` of the page's store waits for `go()`, then does `act` (its own work by default). */
  const held = (store: PageStore, method: "read" | "write", act?: () => Promise<never>) => {
    const real = store[method] as (...args: unknown[]) => Promise<unknown>;
    let go!: () => void;
    const gate = new Promise<void>((r) => (go = r));
    (store as unknown as Record<string, unknown>)[method] = async (...args: unknown[]) => {
      (store as unknown as Record<string, unknown>)[method] = real;
      await gate;
      return act ? act() : real(...args);
    };
    return go;
  };

  it("a flush behind a look at the disk keeps the version that look loaded, also when the last editor leaves", async () => {
    for (const leave of [false, true]) {
      const { page, a, ma, mb } = await twoEditors();
      mb.release();
      a.text = "# A\n\none\n";
      ma.edited();
      a.text = "# A\n";
      const go = held(page.store, "read");
      const looked = ma.session.checkDisk();
      const flushed = flushAll();
      if (leave) ma.release();
      page.change("# A\n\ntheirs\n");
      go();
      await looked;
      expect(await flushed).toBe(true);
      await vi.waitFor(() => expect(pool.size()).toBe(leave ? 0 : 1));
      expect(page.disk()).toBe("# A\n\ntheirs\n");
      if (!leave) ma.release();
      await vi.waitFor(() => expect(pool.size()).toBe(0));
    }
  });

  it("a save that lost to another writer, whose version can't be read, is an error and never hangs a flush", async () => {
    const { page, a, ma } = await twoEditors();
    a.text = "# A\n\nmine\n";
    ma.edited();
    const go = held(page.store, "write");
    const saved = ma.session.save();
    await settle();
    page.change("# A\n\ntheirs\n");
    held(page.store, "read", () => Promise.reject(new Error("offline")))();
    const flushed = flushAll();
    go();
    expect(await saved).toBe("error");
    expect(await flushed).toBe(false);
    expect(ma.session.getState().save).not.toBe("saving");
    expect(page.disk()).toBe("# A\n\ntheirs\n");
  });

  it("Keep both keeps what was typed while the save that lost was being written", async () => {
    const { page, a, ma } = await twoEditors();
    const copies: string[] = [];
    page.store.writeCopy = async (text) => (copies.push(text), { ref: "copy", label: "copy" });
    a.text = "# A\n\nmine\n";
    ma.edited();
    const go = held(page.store, "write");
    const saved = ma.session.save();
    await settle();
    a.text = "# A\n\nmine and more\n";
    ma.edited();
    page.change("# A\n\ntheirs\n");
    go();
    expect(await saved).toBe("conflict");
    await ma.session.resolveConflict("both");
    expect(copies).toEqual(["# A\n\nmine and more\n"]);
  });

  it("the page's flush is known until the last editor's text is written, also when it left twice", async () => {
    const { page, a, ma, mb } = await twoEditors();
    mb.release();
    a.text = "# A\n\none\n";
    ma.edited();
    const go = held(page.store, "write");
    ma.release();
    expect([flushers.size, closers.size]).toEqual([0, 1]);
    const c = fakeEditor();
    const mc = pool.acquire("file\nroot\nA.md", { store: page.store, editor: { current: c }, onWritten: () => undefined });
    c.text = "# A\n\none two\n";
    expect([flushers.size, closers.size]).toEqual([1, 0]);
    mc.edited();
    mc.release();
    const flushed = flushToClose();
    go();
    expect(await flushed).toBe(true);
    expect(page.disk()).toBe("# A\n\none two\n");
    await vi.waitFor(() => expect(flushers.size + closers.size).toBe(0));
    expect(pool.size()).toBe(0);
  });

  it("a workspace page that was left never holds the window up while its server doesn't answer", async () => {
    const page = memoryStore("# A\n");
    const store = { ...page.store, kind: "workspace" as const };
    const a = fakeEditor();
    const ma = pool.acquire("workspace\ns\nA", { store, editor: { current: a }, onWritten: () => undefined });
    await settle();
    a.text = "# A\n\nlast words\n";
    ma.edited();
    const go = held(store, "write");
    ma.release();
    const flushed = await Promise.race([flushAll(), new Promise((r) => setTimeout(() => r("held up"), 50))]);
    expect(flushed).toBe(true);
    go();
    await vi.waitFor(() => expect(pool.size()).toBe(0));
    expect(page.disk()).toBe("# A\n\nlast words\n");
  });

  it("a file that was left holds up closing the window until its text is written, and nothing else", async () => {
    const { page, a, ma, mb } = await twoEditors();
    mb.release();
    a.text = "# A\n\nlast words\n";
    ma.edited();
    const go = held(page.store, "write");
    ma.release();
    expect(await flushAll()).toBe(true);
    const closed = flushToClose();
    expect(await Promise.race([closed, settle().then(() => "waits")])).toBe("waits");
    go();
    expect(await closed).toBe(true);
    expect(page.disk()).toBe("# A\n\nlast words\n");
    await vi.waitFor(() => expect(closers.size).toBe(0));
  });

  it("a file whose last write fails is told as not saved to a Quit that waited for it", async () => {
    const { page, a, ma, mb } = await twoEditors();
    mb.release();
    a.text = "# A\n\nlast words\n";
    ma.edited();
    const go = held(page.store, "write", () => Promise.reject(new Error("disk full")));
    ma.release();
    const flushed = flushToClose();
    go();
    expect(await flushed).toBe(false);
    await vi.waitFor(() => expect(pool.size()).toBe(0));
  });

  it("leaving flushes what it showed and lets the session go", async () => {
    const page = memoryStore("# A\n");
    const a = fakeEditor();
    const ma = pool.acquire("k", { store: page.store, editor: { current: a }, onWritten: () => undefined });
    await settle();
    a.text = "# A\n\nedited\n";
    ma.edited();
    ma.release();
    a.text = "gone"; // the editor is torn down after this; what it showed was read at once
    await settle();
    await settle();
    expect(page.writes).toEqual(["# A\n\nedited\n"]);
    expect(pool.size()).toBe(0);
    expect(flushers.size).toBe(0);
  });

  it("an editor that comes back before that flush ends joins the session with the text", async () => {
    const page = memoryStore("# A\n");
    const a = fakeEditor();
    const ma = pool.acquire("k", { store: page.store, editor: { current: a }, onWritten: () => undefined });
    await settle();
    a.text = "# A\n\nedited\n";
    ma.edited();
    ma.release();
    const b = fakeEditor();
    const mb = pool.acquire("k", { store: page.store, editor: { current: b }, onWritten: () => undefined });
    expect(mb.session).toBe(ma.session);
    expect(b.text).toBe("# A\n\nedited\n");
    await settle();
    await settle();
    expect(page.writes).toEqual(["# A\n\nedited\n"]);
    // Typing on: the next save is on the hash that flush wrote, so no conflict.
    b.text = "# A\n\nedited\n\nmore\n";
    mb.edited();
    expect(await flushAll()).toBe(true);
    expect(page.writes.at(-1)).toBe("# A\n\nedited\n\nmore\n");
    expect(mb.session.getState().conflict).toBeNull();
    expect(pool.size()).toBe(1);
  });

  it("different pages have different sessions", async () => {
    const one = memoryStore("# A\n");
    const two = memoryStore("# B\n");
    const ma = pool.acquire("a", { store: one.store, editor: { current: fakeEditor() }, onWritten: () => undefined });
    const mb = pool.acquire("b", { store: two.store, editor: { current: fakeEditor() }, onWritten: () => undefined });
    expect(ma.session).not.toBe(mb.session);
    expect(flushers.size).toBe(2);
  });
});

// Tasks view (0.18.0): a tick or a date written to the file, inside the page's session so no edit is lost.
describe("editOnDisk", () => {
  const KEY = "file\nroot\nA.md";
  async function oneEditor(text = "# A\n- [ ] x\n") {
    const page = memoryStore(text);
    const a = fakeEditor();
    const ma = pool.acquire(KEY, { store: page.store, editor: { current: a }, onWritten: () => undefined });
    await settle();
    return { page, a, ma };
  }
  const writer = (page: ReturnType<typeof memoryStore>, next: string, log?: string[]) => async () => {
    log?.push("write");
    page.change(next);
    return "done" as const;
  };

  it("runs at once when the page is not open in this window", async () => {
    const page = memoryStore("# A\n");
    expect(await pool.editOnDisk("elsewhere", writer(page, "# B\n"))).toBe("done");
    expect(page.disk()).toBe("# B\n");
    expect(pool.size()).toBe(0);
    // No pool for this window at all: still at once, and no pool is made.
    const host = {};
    expect(await editPageOnDisk(host, KEY, writer(page, "# C\n"))).toBe("done");
    expect(page.disk()).toBe("# C\n");
  });

  it("editPageOnDisk goes through this window's pool when it has one", async () => {
    const host = {};
    const own = poolFor(host, { autosaveMs: 0, now: () => new Date(0), registerFlush: () => () => undefined });
    const page = memoryStore("# A\n");
    const a = fakeEditor();
    own.acquire(KEY, { store: page.store, editor: { current: a }, onWritten: () => undefined });
    await settle();
    expect(await editPageOnDisk(host, KEY, writer(page, "# A\n\nnew\n"))).toBe("done");
    expect(a.text).toBe("# A\n\nnew\n");
  });

  it("waits for a save already running, then writes", async () => {
    const { page, a, ma } = await oneEditor();
    const log: string[] = [];
    const write = page.store.write;
    page.store.write = async (next, expected) => {
      await settle();
      log.push("save");
      return write(next, expected);
    };
    a.text = "# A\n- [ ] x\n\ntyped\n";
    ma.edited();
    const saving = ma.session.save();
    const edit = pool.editOnDisk(KEY, writer(page, "# A\n- [x] x\n\ntyped\n", log));
    expect(await saving).toBe("saved");
    expect(await edit).toBe("done");
    expect(log).toEqual(["save", "write"]);
    expect(a.text).toBe("# A\n- [x] x\n\ntyped\n");
  });

  it("unsaved edits in this window: nothing is written", async () => {
    const { page, a, ma } = await oneEditor();
    a.text = "# A\n- [ ] x\n\nunsaved\n";
    ma.edited();
    const write = vi.fn(writer(page, "# A\n- [x] x\n"));
    expect(await pool.editOnDisk(KEY, write)).toBe("unsaved");
    expect(write).not.toHaveBeenCalled();
    expect(page.disk()).toBe("# A\n- [ ] x\n");
    expect(a.text).toBe("# A\n- [ ] x\n\nunsaved\n");
  });

  it("an open conflict: nothing is written", async () => {
    const { page, a, ma } = await oneEditor();
    a.text = "# A\n\nmine\n";
    ma.edited();
    page.change("# A\n\ntheirs\n");
    await ma.session.checkDisk();
    expect(ma.session.getState().conflict).not.toBeNull();
    const write = vi.fn(writer(page, "x"));
    expect(await pool.editOnDisk(KEY, write)).toBe("unsaved");
    expect(write).not.toHaveBeenCalled();
  });

  it("after the write, a clean editor shows the new text", async () => {
    const { page, a, ma } = await oneEditor();
    const loads = a.loads;
    expect(await pool.editOnDisk(KEY, writer(page, "# A\n- [x] x\n"))).toBe("done");
    expect(a.loads).toBe(loads + 1);
    expect(a.text).toBe("# A\n- [x] x\n");
    expect(ma.session.known()).toBe("# A\n- [x] x\n");
    // Typing on saves on the new version, with no conflict.
    a.text = "# A\n- [x] x\n\nmore\n";
    ma.edited();
    expect(await ma.session.save()).toBe("saved");
    expect(ma.session.getState().conflict).toBeNull();
  });

  it("panes are read-only during the write, editable after, even when the write throws", async () => {
    const { page, a } = await oneEditor();
    let during: boolean | null = null;
    await pool.editOnDisk(KEY, async () => {
      during = a.editable;
      page.change("# A\n- [x] x\n");
    });
    expect(during).toBe(false);
    expect(a.editable).toBe(true);
    await expect(
      pool.editOnDisk(KEY, async () => {
        during = a.editable;
        throw new Error("disk full");
      }),
    ).rejects.toThrow("disk full");
    expect(during).toBe(false);
    expect(a.editable).toBe(true);
  });

  it("another window with unsaved edits sees the conflict", async () => {
    const { page } = await oneEditor();
    const other = createSessionPool({ autosaveMs: 0, now: () => new Date(0), registerFlush: () => () => undefined });
    const b = fakeEditor();
    const mb = other.acquire(KEY, { store: page.store, editor: { current: b }, onWritten: () => undefined });
    await settle();
    b.text = "# A\n- [ ] x\n\nwindow B\n";
    mb.edited();
    expect(await pool.editOnDisk(KEY, writer(page, "# A\n- [x] x\n"))).toBe("done");
    await mb.session.checkDisk();
    expect(mb.session.getState().conflict?.mine).toBe("# A\n- [ ] x\n\nwindow B\n");
    expect(b.text).toBe("# A\n- [ ] x\n\nwindow B\n");
  });

  /** A write that waits until `release()`, so a test can act while it is paused. */
  const paused = (page: ReturnType<typeof memoryStore>, next: string) => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let started!: () => void;
    const begun = new Promise<void>((r) => (started = r));
    const write = async () => {
      started();
      await gate;
      page.change(next);
      return "done" as const;
    };
    return { write, release, begun };
  };

  it("an editor that joins while a write is paused starts read-only, and is editable again after", async () => {
    const { page, a } = await oneEditor();
    const tick = paused(page, "# A\n- [x] x\n");
    const edit = pool.editOnDisk(KEY, tick.write);
    await tick.begun;
    const b = fakeEditor();
    pool.acquire(KEY, { store: page.store, editor: { current: b }, onWritten: () => undefined });
    expect(b.editable).toBe(false);
    expect(a.editable).toBe(false);
    tick.release();
    expect(await edit).toBe("done");
    expect([a.editable, b.editable]).toEqual([true, true]);
    expect(b.text).toBe("# A\n- [x] x\n");
  });

  it("typing that reaches the session while a write is paused is kept, as a conflict, never loaded over", async () => {
    const { page, a, ma } = await oneEditor();
    const tick = paused(page, "# A\n- [x] x\n");
    const edit = pool.editOnDisk(KEY, tick.write);
    await tick.begun;
    // An editor that was editable anyway (a mode switch that turned it back on) is typed into.
    a.text = "# A\n- [ ] x\n\ntyped\n";
    ma.edited();
    tick.release();
    expect(await edit).toBe("done");
    expect(a.text).toBe("# A\n- [ ] x\n\ntyped\n");
    expect(ma.session.getState().conflict).toEqual({ mine: "# A\n- [ ] x\n\ntyped\n", disk: { source: "# A\n- [x] x\n", hash: expect.any(String) } });
  });

  it("the session says it may not be typed in while a write is paused", async () => {
    const { page, ma } = await oneEditor();
    const tick = paused(page, "# A\n- [x] x\n");
    const edit = pool.editOnDisk(KEY, tick.write);
    await tick.begun;
    expect(canType(ma.session.getState())).toBe(false);
    tick.release();
    await edit;
    expect(canType(ma.session.getState())).toBe(true);
  });
});
