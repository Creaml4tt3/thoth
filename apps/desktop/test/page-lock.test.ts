// @vitest-environment jsdom
// A page takes no changes while its file moves; a template's mark follows a rename without its half-done fill (ADR-0060).
import { describe, expect, it } from "vitest";
import { isMoving, whileMoving } from "../src/features/shell/page-lock.ts";
import { freshMark, markFresh, moveFresh, renameEnded, takeTemplate, templateDone } from "../src/features/templates/fresh.ts";

const gate = () => {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => (open = resolve));
  return { wait, open };
};

describe("whileMoving", () => {
  it("covers the page, or the folder's pages, until its own job ends, whatever else moves", async () => {
    const [a, b] = [gate(), gate()];
    const first = whileMoving("Docs", () => a.wait);
    const second = whileMoving("Beta.md", () => b.wait);
    expect(["Docs/Inner.md", "Beta.md", "Docs 2/Inner.md", "Alpha.md"].map(isMoving)).toEqual([true, true, false, false]);
    b.open();
    await second;
    expect(["Docs/Inner.md", "Beta.md"].map(isMoving)).toEqual([true, false]);
    a.open();
    await first;
    expect(isMoving("Docs/Inner.md")).toBe(false);
  });

  it("ends when the job fails", async () => {
    await expect(whileMoving("Alpha.md", () => Promise.reject(new Error("taken")))).rejects.toThrow("taken");
    expect(isMoving("Alpha.md")).toBe(false);
  });
});

it("a page renamed while its template is filled in is not left waiting for it", () => {
  markFresh("Untitled.md", "starter:weekly", "# Untitled\n");
  renameEnded("Untitled.md");
  expect(takeTemplate("Untitled.md")?.id).toBe("starter:weekly");
  expect(freshMark("Untitled.md")?.applying).toBe(true);
  moveFresh("Untitled.md", "Week.md");
  templateDone("Untitled.md");
  expect(freshMark("Week.md")).toEqual({ renaming: false });
});
