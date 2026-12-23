// @vitest-environment jsdom
// A page takes no changes while its file moves; a template's mark follows a rename without its half-done fill (ADR-0060).
import { describe, expect, it, vi } from "vitest";
import { isMoving, refusesChange, whileMoving, writeThenMove } from "../src/features/shell/page-lock.ts";
import { freshMark, markFresh, moveFresh, renameEnded, takeTemplate, templateDone } from "../src/features/templates/fresh.ts";

const gate = () => {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => (open = resolve));
  return { wait, open };
};

describe("whileMoving", () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

  it("covers the page, or the folder's pages, from its own turn until its job ends", async () => {
    const [a, b] = [gate(), gate()];
    const first = whileMoving("Docs", (lock) => (lock(), a.wait));
    const second = whileMoving("Beta.md", (lock) => (lock(), b.wait));
    await tick();
    // Beta waits for its turn: what is typed there is written before it moves.
    expect(["Docs/Inner.md", "Beta.md", "Docs 2/Inner.md", "Alpha.md"].map(isMoving)).toEqual([true, false, false, false]);
    a.open();
    await first;
    await tick();
    expect(["Docs/Inner.md", "Beta.md"].map(isMoving)).toEqual([false, true]);
    b.open();
    await second;
    expect(isMoving("Beta.md")).toBe(false);
  });

  it("runs one move at a time, each to its end, and the next also after one that failed", async () => {
    const a = gate();
    const order: string[] = [];
    const page = whileMoving("Docs/A.md", async () => {
      await a.wait;
      order.push("page");
      throw new Error("no");
    });
    const folder = whileMoving("Docs", async () => void order.push("folder"));
    await tick();
    expect(order).toEqual([]);
    a.open();
    await expect(page).rejects.toThrow("no");
    await folder;
    expect(order).toEqual(["page", "folder"]);
  });

  it("ends when the job fails", async () => {
    await expect(whileMoving("Alpha.md", (lock) => (lock(), Promise.reject(new Error("taken"))))).rejects.toThrow("taken");
    expect(isMoving("Alpha.md")).toBe(false);
  });
});

describe("writeThenMove", () => {
  const unsaved = () => new Error("unsaved");

  it("locks only when the file moves: what came in before that is written, and the move starts again", async () => {
    const log: string[] = [];
    const typed = (when: string) => log.push(refusesChange("Alpha.md") ? `refused ${when}` : when);
    await whileMoving("Alpha.md", async (lock) => {
      const write = async () => {
        log.push("write");
        if (log.length === 1) typed("during the write");
        return true;
      };
      let moves = 0;
      const moved = await writeThenMove(write, lock, unsaved, async (before) => {
        log.push("move");
        if (++moves === 1) typed("before the file moved");
        before();
        typed("after");
        return moves;
      });
      expect(moved).toBe(2);
    });
    expect(log).toEqual(["write", "during the write", "write", "move", "before the file moved", "write", "move", "refused after"]);
  });

  it("typing that never stops does not hold the move for ever", async () => {
    let moves = 0;
    await whileMoving("Alpha.md", (lock) =>
      writeThenMove(async () => true, lock, unsaved, async (before) => {
        moves++;
        refusesChange("Alpha.md");
        before();
      }),
    );
    expect(moves).toBe(4);
  });

  it("nor does typing during every write", async () => {
    let [writes, refused] = [0, 0];
    await whileMoving("Alpha.md", (lock) =>
      writeThenMove(async () => {
        if (++writes > 9) throw new Error("for ever");
        if (refusesChange("Alpha.md")) refused++;
        return true;
      }, lock, unsaved, async (before) => before()),
    );
    expect([writes, refused]).toEqual([4, 1]);
  });

  it("a write that never ends lets the move go after a while, and the next one has its turn; a slow one is waited for", async () => {
    vi.useFakeTimers();
    try {
      const run = (path: string, write: () => Promise<boolean>) => whileMoving(path, (lock) => writeThenMove(write, lock, unsaved, async (before) => (before(), path)));
      const stuck = expect(run("Alpha.md", () => new Promise(() => {}))).rejects.toThrow("unsaved");
      const slow = run("Beta.md", () => new Promise((resolve) => setTimeout(() => resolve(true), 15_000)));
      await vi.advanceTimersByTimeAsync(40_000);
      await stuck;
      expect(await slow).toBe("Beta.md");
      expect(isMoving("Alpha.md")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("nothing moves, and nothing is locked, when an edit could not be written", async () => {
    await whileMoving("Alpha.md", async (lock) => {
      await expect(writeThenMove(async () => false, lock, unsaved, () => Promise.reject(new Error("moved")))).rejects.toThrow("unsaved");
      expect(isMoving("Alpha.md")).toBe(false);
    });
  });
});

it("a page renamed while its template is filled in is not left waiting for it", () => {
  markFresh("Untitled.md", "starter:weekly", "# Untitled\n");
  renameEnded("Untitled.md", true);
  expect(takeTemplate("Untitled.md")?.id).toBe("starter:weekly");
  expect(freshMark("Untitled.md")?.applying).toBe(true);
  moveFresh("Untitled.md", "Week.md");
  templateDone("Untitled.md");
  expect(freshMark("Week.md")).toMatchObject({ renaming: false });
  expect(freshMark("Week.md")).not.toHaveProperty("applying");
});
