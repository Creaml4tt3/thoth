// @vitest-environment jsdom
// The Board's "Turn into a page" opens its new page with the caret under "In my words" (0.13.0): a caret request the
// page's editor takes once, in either mode, without changing the file.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { requestCaretAt, requestCaretUnder, takeCaretRequest } from "@thoth/app-ui/editor/caret-request.ts";
import { setDefaultEditorMode } from "@thoth/app-ui/editor/mode.ts";
import { cleanup, editorBox, openApp, waitFor } from "./support/render.tsx";
import { tempDirs } from "./support/node-platform.ts";
import { seed } from "./support/fixtures.ts";

const dirs = tempDirs();
let root: string;
const PAGE = "# thoth\n\n## In my words\n\n\n\n## From memories\n\n- [[Memory/1|Point 1]]\n";

beforeEach(async () => {
  localStorage.clear();
  root = await dirs.dir();
  await seed(root, { "thoth.md": PAGE });
});
afterEach(async () => {
  cleanup();
  localStorage.clear();
  setDefaultEditorMode("blocks");
  await dirs.cleanup();
});

/** The text of the line the caret is on. */
const caretLine = (): string => {
  const node = document.getSelection()?.focusNode;
  const el = node instanceof Element ? node : node?.parentElement;
  return el?.closest("p, .cm-line")?.textContent ?? "(none)";
};
/** The text of the nearest line with text above the caret's line (Plain keeps a blank line under a heading). */
const lineBefore = (): string => {
  const node = document.getSelection()?.focusNode;
  const el = node instanceof Element ? node : node?.parentElement;
  let line = el?.closest("p, .cm-line")?.previousElementSibling;
  while (line && line.textContent === "") line = line.previousElementSibling;
  return line?.textContent ?? "(none)";
};

describe("a caret request", () => {
  for (const mode of ["blocks", "plain"] as const) {
    it(`${mode}: the page opens focused on the empty line under the heading, the file unchanged`, async () => {
      setDefaultEditorMode(mode);
      requestCaretUnder("thoth.md", "In my words");
      const app = await openApp(root, { autosaveMs: 0 });
      const box = await editorBox();
      await waitFor(() => expect(box.contains(document.activeElement)).toBe(true));
      expect(caretLine()).toBe("");
      expect(lineBefore()).toMatch(/In my words$/);
      await new Promise((r) => setTimeout(r, 50));
      expect(await app.read("thoth.md")).toBe(PAGE);
    });
  }
});

// The Tasks view (0.18.0) opens a task's page with the caret on that task: an offset into the page's Markdown.
const TASKS = "---\ntags: [plan]\n---\n# Plan\n\n- [ ] Call the bank 📅 2026-12-20\n- [ ] Second\n";

describe("a caret request at an offset", () => {
  /** The task line (Blocks: its list item; Plain: its line) the caret is in. */
  const caretItem = (): string => {
    const node = document.getSelection()?.focusNode;
    const el = node instanceof Element ? node : node?.parentElement;
    return el?.closest("li, .cm-line")?.textContent ?? "(none)";
  };

  for (const mode of ["blocks", "plain"] as const) {
    it(`${mode}: the page opens focused on that task's line, the file unchanged`, async () => {
      await seed(root, { "thoth.md": TASKS });
      setDefaultEditorMode(mode);
      requestCaretAt("thoth.md", TASKS.indexOf("[ ] Call") + 1);
      const app = await openApp(root, { autosaveMs: 0 });
      const box = await editorBox();
      await waitFor(() => expect(box.contains(document.activeElement)).toBe(true));
      expect(caretItem()).toContain("Call the bank");
      expect(caretItem()).not.toContain("Second");
      await new Promise((r) => setTimeout(r, 50));
      expect(await app.read("thoth.md")).toBe(TASKS);
    });
  }

  it("is taken once, and a heading request still reads as one", () => {
    requestCaretAt("p.md", 12);
    expect(takeCaretRequest("p.md")).toEqual({ offset: 12 });
    expect(takeCaretRequest("p.md")).toBeNull();
    requestCaretUnder("p.md", "In my words");
    expect(takeCaretRequest("p.md")).toEqual({ heading: "In my words" });
  });
});
