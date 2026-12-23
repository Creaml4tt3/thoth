// @vitest-environment jsdom
// A page takes no changes while its file moves; a template's mark follows a rename without its half-done fill (ADR-0060).
import { describe, expect, it } from "vitest";
import { isMoving, refusesChange, whileMoving, writeThenLock } from "../src/features/shell/page-lock.ts";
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

describe("writeThenLock", () => {
  it("locks only once nothing came in during a write, so nothing is refused while the file is still there", async () => {
    let writes = 0;
    const refused: boolean[] = [];
    await whileMoving("Alpha.md", async (lock) => {
      const flush = async () => {
        // Typed while the first two writes run.
        if (++writes < 3) refused.push(refusesChange("Alpha.md"));
        return true;
      };
      expect(await writeThenLock(flush, lock)).toBe(true);
      expect(isMoving("Alpha.md")).toBe(true);
    });
    expect([writes, refused]).toEqual([3, [false, false]]);
  });

  it("never locks when an edit could not be written", async () => {
    let writes = 0;
    await whileMoving("Alpha.md", async (lock) => {
      const flush = async () => ++writes === 1 && !refusesChange("Alpha.md");
      expect(await writeThenLock(flush, lock)).toBe(false);
      expect(isMoving("Alpha.md")).toBe(false);
    });
    expect(writes).toBe(2);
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
