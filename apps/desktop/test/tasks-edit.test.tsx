// @vitest-environment jsdom
// Ticking, dates and Undo from the Tasks view (0.18.0, spec 5.4): one span of the file changes, bound to the hash the
// row was indexed with, and inside the page's session when the page is open in this window.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent } from "@testing-library/react";
import { localDay } from "@thoth/app-ui/timeline/timeline.ts";
import { caretAtEnd, cleanup, editorBox, openApp, screen, waitFor, within, type Harness } from "./support/render.tsx";
import { tempDirs } from "./support/node-platform.ts";
import { seed } from "./support/fixtures.ts";
import { Vault } from "@thoth/local-store";
import { EditorView } from "@codemirror/view";

const dirs = tempDirs();
let root: string;

const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return localDay(d.getTime());
};
const TODAY = day(0);

beforeEach(async () => {
  localStorage.clear();
  root = await dirs.dir();
});
afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  await dirs.cleanup();
});

const PLAN = `# Plan\n- [ ] First 📅 ${day(-2)}\n- [ ] Second 📅 ${day(-1)}\n- [ ] No date yet\n- [ ] Every week 📅 ${day(3)} 🔁 every week\n- [ ] Odd 📅 someday\n`;

async function openTasks(app: Harness) {
  await screen.findByRole("tree");
  await app.user.click(within(screen.getByRole("group", { name: "Views" })).getByRole("button", { name: "Tasks" }));
  const view = await screen.findByTestId("tasks");
  await within(view).findByRole("list", { name: /^Overdue/ });
  return view;
}
/** The row whose text starts with `text` (a repeating task's text keeps its 🔁 rule). */
const row = (view: HTMLElement, text: string) => [...view.querySelectorAll<HTMLElement>(".tasks-row")].find((li) => li.querySelector(".tasks-text")?.textContent?.startsWith(text))!;
const rowTexts = (view: HTMLElement) => within(view).queryAllByRole("listitem").map((li) => li.querySelector(".tasks-text")?.textContent);

async function start(files: Record<string, string> = { "Plan.md": PLAN }) {
  await seed(root, files);
  const app = await openApp(root);
  return { app, view: await openTasks(app) };
}

describe("a tick", () => {
  it("Space on a row ticks it: the file gets [x] in exactly one byte, the row leaves, focus moves on, and it is said", async () => {
    const { app, view } = await start();
    row(view, "First").focus();
    await app.user.keyboard(" ");
    await waitFor(async () => expect(await app.read("Plan.md")).toBe(PLAN.replace("- [ ] First", "- [x] First")));
    await waitFor(() => expect(rowTexts(view)).not.toContain("First"));
    expect(document.activeElement).toBe(row(view, "Second"));
    expect(await screen.findByText("Ticked “First”")).toBeTruthy();
  });

  it("a click on its checkbox ticks it; without reduced motion it is struck through first", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
    const { app, view } = await start();
    await app.user.click(within(row(view, "Second")).getByRole("checkbox", { name: "Done: Second" }));
    await waitFor(() => expect(row(view, "Second").classList.contains("tasks-row-ticked")).toBe(true));
    await waitFor(() => expect(rowTexts(view)).not.toContain("Second"));
    expect(await app.read("Plan.md")).toBe(PLAN.replace("- [ ] Second", "- [x] Second"));
  });

  it("Undo within 5 s puts back [ ]", async () => {
    const { app, view } = await start();
    row(view, "First").focus();
    await app.user.keyboard(" ");
    const undo = await screen.findByRole("button", { name: "Undo" });
    await app.user.click(undo);
    await waitFor(async () => expect(await app.read("Plan.md")).toBe(PLAN));
    await waitFor(() => expect(rowTexts(view)).toContain("First"));
  });

  it("Undo brings the row back unticked, after it left and while it is still struck through", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
    const { app, view } = await start();
    for (const left of [true, false]) {
      row(view, "First").focus();
      await app.user.keyboard(" ");
      await waitFor(() => expect(row(view, "First").classList.contains("tasks-row-ticked")).toBe(true));
      const undo = await screen.findByRole("button", { name: "Undo" });
      if (left) await waitFor(() => expect(rowTexts(view)).not.toContain("First"));
      await app.user.click(undo);
      await waitFor(async () => expect(await app.read("Plan.md")).toBe(PLAN));
      await waitFor(() => expect(rowTexts(view)).toContain("First"));
      await waitFor(() => expect(row(view, "First").classList.contains("tasks-row-ticked")).toBe(false));
      expect(within(row(view, "First")).getByRole<HTMLInputElement>("checkbox").checked).toBe(false);
      await waitFor(() => expect(screen.queryByRole("button", { name: "Undo" })).toBeNull());
    }
  });

  it("a stale Undo says This task changed since and writes nothing", async () => {
    const { app, view } = await start();
    row(view, "First").focus();
    await app.user.keyboard(" ");
    const undo = await screen.findByRole("button", { name: "Undo" });
    const changed = PLAN.replace("- [ ] First", "- [x] First").replace("# Plan", "# Plan, edited");
    await app.external("Plan.md", changed);
    await app.user.click(undo);
    expect(await screen.findByText("This task changed since")).toBeTruthy();
    expect(await app.read("Plan.md")).toBe(changed);
  });
});

describe("refused edits", () => {
  it("a stale row: nothing is written, the list refreshes, and it says This task changed", async () => {
    const { app, view } = await start();
    const changed = PLAN.replace("# Plan", "# Plan, edited elsewhere");
    await app.external("Plan.md", changed); // no watcher event: the list still has the old hash
    row(view, "First").focus();
    await app.user.keyboard(" ");
    expect(await within(view).findByText("This task changed. The list is up to date now.")).toBeTruthy();
    expect(await app.read("Plan.md")).toBe(changed);
  });

  it("the page is open with unsaved edits in this window: Save the open page first, with Open page", async () => {
    await seed(root, { "Plan.md": PLAN });
    const app = await openApp(root);
    await app.user.click(within(await screen.findByRole("tree")).getByRole("treeitem", { name: "Plan" }));
    await editorBox();
    // Tasks beside the page (a tab switch would unmount the editor, which saves its edits).
    await openTasks(app);
    fireEvent.contextMenu(screen.getAllByRole("tab", { name: "Tasks" })[0]!, { clientX: 10, clientY: 10 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Split right" }));
    const box = await editorBox();
    await waitFor(() => expect(box.textContent).toContain("First"));
    // Typed but not saved (autosave is off in tests).
    box.focus();
    caretAtEnd(box.querySelector("h1")!);
    await app.user.keyboard(" typed");
    await waitFor(() => expect(box.querySelector("h1")?.textContent).toBe("Plan typed"));
    // The split mounted the view again.
    const view = await screen.findByTestId("tasks");
    row(view, "First").focus();
    await app.user.keyboard(" ");
    expect(await within(view).findByText("Save the open page first")).toBeTruthy();
    expect(await app.read("Plan.md")).toBe(PLAN);
    await app.user.click(within(view).getByRole("button", { name: "Open page" }));
    // The Tasks pane shows the page now, as the other pane does.
    await waitFor(() => expect(screen.getAllByRole("tab", { selected: true }).map((t) => t.textContent)).toEqual([expect.stringContaining("Plan"), expect.stringContaining("Plan")]));
  });

  it("a mode switch while a tick is writing gives a read-only editor until the ticked version is loaded", async () => {
    await seed(root, { "Plan.md": PLAN });
    const app = await openApp(root);
    await app.user.click(within(await screen.findByRole("tree")).getByRole("treeitem", { name: "Plan" }));
    await editorBox();
    await openTasks(app);
    fireEvent.contextMenu(screen.getAllByRole("tab", { name: "Tasks" })[0]!, { clientX: 10, clientY: 10 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Split right" }));
    await waitFor(async () => expect((await editorBox()).textContent).toContain("First"));
    // The tick's write waits until released.
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let writing!: () => void;
    const begun = new Promise<void>((r) => (writing = r));
    const original = Vault.prototype.writeFileAtomic;
    vi.spyOn(Vault.prototype, "writeFileAtomic").mockImplementation(async function (this: Vault, ...args: Parameters<Vault["writeFileAtomic"]>) {
      writing();
      await gate;
      return original.apply(this, args);
    });
    const view = await screen.findByTestId("tasks");
    row(view, "First").focus();
    await app.user.keyboard(" ");
    await begun;
    await app.user.click(within(screen.getByRole("group", { name: "Editor mode" })).getByRole("button", { name: "Plain" }));
    const content = await waitFor(() => document.querySelector<HTMLElement>(".cm-content") ?? Promise.reject(new Error("not Plain yet")));
    expect(content.getAttribute("contenteditable")).toBe("false");
    release();
    await waitFor(async () => expect(await app.read("Plan.md")).toBe(PLAN.replace("- [ ] First", "- [x] First")));
    await waitFor(() => expect(EditorView.findFromDOM(content)?.state.doc.toString()).toContain("- [x] First"));
    await waitFor(() => expect(content.getAttribute("contenteditable")).toBe("true"));
  });

  it("a repeating task's checkbox does not tick: it says so and opens the page at the line; its date chip still opens the picker", async () => {
    const { app, view } = await start();
    await app.user.click(within(row(view, "Every week")).getByRole("button", { name: /^Due .*Change the date$/ }));
    expect(screen.getByRole("dialog", { name: "Choose a date" })).toBeTruthy();
    await app.user.keyboard("{Escape}");
    await app.user.click(within(row(view, "Every week")).getByRole("checkbox", { name: /^Done: Every week/ }));
    expect(await screen.findByText("Repeating tasks are ticked in their page")).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("tab", { selected: true }).textContent).toContain("Plan"));
    expect(await app.read("Plan.md")).toBe(PLAN);
  });

  it("an unreadable date: the chip is shown but disabled, and D does nothing", async () => {
    const { app, view } = await start();
    const odd = row(view, "Odd 📅 someday");
    expect((within(odd).getByRole("button", { name: "Add a date" }) as HTMLButtonElement).disabled).toBe(true);
    odd.focus();
    await app.user.keyboard("d");
    expect(screen.queryByRole("dialog", { name: "Choose a date" })).toBeNull();
  });
});

describe("dates", () => {
  for (const [pick, offset] of [["Today", 0], ["Tomorrow", 1], ["Next week", 7]] as const) {
    it(`D opens the picker; ${pick} writes 📅 in the right place, is said, and focus returns to the chip`, async () => {
      const { app, view } = await start();
      row(view, "No date yet").focus();
      await app.user.keyboard("d");
      const dialog = screen.getByRole("dialog", { name: "Choose a date" });
      await app.user.click(within(dialog).getByRole("button", { name: pick }));
      await waitFor(async () => expect(await app.read("Plan.md")).toBe(PLAN.replace("- [ ] No date yet", `- [ ] No date yet 📅 ${day(offset)}`)));
      expect(await within(view).findByText(new RegExp(`^No date yet: due `))).toBeTruthy();
      await waitFor(() => {
        expect(document.activeElement?.closest("li")?.textContent).toContain("No date yet");
        expect(document.activeElement?.classList.contains("tasks-chip")).toBe(true);
      });
    });
  }

  it("a click on the chip and a grid day replaces the date; Remove date removes it", async () => {
    const { app, view } = await start();
    await app.user.click(within(row(view, "First")).getByRole("button", { name: /^Due / }));
    let dialog = screen.getByRole("dialog", { name: "Choose a date" });
    await app.user.keyboard("{ArrowRight}{Enter}");
    await waitFor(async () => expect(await app.read("Plan.md")).toBe(PLAN.replace(`First 📅 ${day(-2)}`, `First 📅 ${day(-1)}`)));
    await waitFor(() => expect(within(row(view, "Second")).getByRole("button", { name: /^Due / })).toBeTruthy());
    await app.user.click(within(row(view, "Second")).getByRole("button", { name: /^Due / }));
    dialog = screen.getByRole("dialog", { name: "Choose a date" });
    await app.user.click(within(dialog).getByRole("button", { name: "Remove date" }));
    await waitFor(async () => expect(await app.read("Plan.md")).toContain("- [ ] Second\n"));
    expect(await within(view).findByText("Second: no date")).toBeTruthy();
  });

  it("a date set elsewhere while the picker is open: the pick writes nothing and says This task changed", async () => {
    const { app, view } = await start();
    row(view, "No date yet").focus();
    await app.user.keyboard("d");
    const dialog = screen.getByRole("dialog", { name: "Choose a date" });
    const elsewhere = PLAN.replace("- [ ] No date yet", `- [ ] No date yet 📅 ${TODAY}`);
    await app.external("Plan.md", elsewhere);
    await app.user.click(within(dialog).getByRole("button", { name: "Tomorrow" }));
    expect(await within(view).findByText("This task changed. The list is up to date now.")).toBeTruthy();
    expect(await app.read("Plan.md")).toBe(elsewhere);
  });
});
