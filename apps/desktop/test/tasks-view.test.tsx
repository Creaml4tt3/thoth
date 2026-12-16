// @vitest-environment jsdom
// The Tasks view (0.18.0, spec 5.3): every open checkbox in the Private Space, grouped by due date, read from the index.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent } from "@testing-library/react";
import { setDefaultEditorMode } from "@thoth/app-ui/editor/mode.ts";
import { localDay } from "@thoth/app-ui/timeline/timeline.ts";
import { cleanup, editorBox, openApp, screen, waitFor, within, type Harness } from "./support/render.tsx";
import { createNodePlatform, tempDirs } from "./support/node-platform.ts";
import { FakeConnectedApps } from "./support/connected-apps.ts";
import { seed } from "./support/fixtures.ts";
import { msToMidnight } from "../src/features/tasks/today.ts";
import { axeViolations } from "../../../tests/helpers/axe.ts";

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
  vi.useRealTimers();
  localStorage.clear();
  setDefaultEditorMode("blocks");
  await dirs.cleanup();
});

const views = () => within(screen.getByRole("group", { name: "Views" }));
async function openTasks(app: Harness) {
  await screen.findByRole("tree");
  await app.user.click(views().getByRole("button", { name: "Tasks" }));
  return screen.findByTestId("tasks");
}
const groupNames = (view: HTMLElement) => within(view).queryAllByRole("list").map((l) => l.getAttribute("aria-label"));
const rowTexts = (list: HTMLElement) => within(list).queryAllByRole("listitem").map((li) => li.querySelector(".tasks-text")?.textContent);

const PAGES = {
  "Clients/Mali.md": `# Mali\n- [ ] Send the invoice 📅 ${day(-3)}\n- [x] Paid already 📅 ${day(-9)}\n`,
  "Admin.md": `# Admin\n- [ ] Renew the [[Domains|domain]] 📅 ${day(-1)}\n`,
  "Daily/today.md": `# Today\n- [ ] Call the bank 📅 ${TODAY}\n`,
  "Projects/Thoth.md": `# Thoth\n## Launch\n- [ ] Draft the post 📅 ${day(2)}\n- [ ] Read the PGlite docs\n`,
};

describe("the Tasks view", () => {
  it("the sidebar's fourth switch opens Tasks once, and the palette's Open Tasks does too", async () => {
    await seed(root, PAGES);
    const app = await openApp(root);
    await openTasks(app);
    expect(views().getAllByRole("button").map((b) => b.textContent)).toEqual(["Home", "Timeline", "Board", "Tasks"]);
    expect(views().getByRole("button", { name: "Tasks" }).getAttribute("aria-pressed")).toBe("true");
    await app.user.click(views().getByRole("button", { name: "Tasks" }));
    expect(screen.getAllByRole("tab", { name: "Tasks" })).toHaveLength(1);
    await app.user.click(views().getByRole("button", { name: "Timeline" }));
    await app.user.keyboard("{Control>}k{/Control}");
    const search = await screen.findByRole("dialog", { name: "Search" });
    await app.user.keyboard("> open tasks");
    await app.user.click(within(search).getByRole("option", { name: /^Open Tasks/ }));
    await screen.findByTestId("tasks");
    expect(screen.getAllByRole("tab", { name: "Tasks" })).toHaveLength(1);
  });

  it("groups Overdue, Today, Upcoming and No date, with counts; empty groups are hidden", async () => {
    await seed(root, { ...PAGES, "Daily/today.md": "# Today\n" });
    const app = await openApp(root);
    const view = await openTasks(app);
    await waitFor(() => expect(groupNames(view)).toEqual(["Overdue, 2 tasks", "Upcoming, 1 task", "No date, 1 task"]));
    expect(rowTexts(within(view).getByRole("list", { name: "Overdue, 2 tasks" }))).toEqual(["Send the invoice", "Renew the domain"]);
    expect(within(view).getByText("4 open")).toBeTruthy();
  });

  it("a row shows its text, date chip, and page as folder / title › heading", async () => {
    await seed(root, PAGES);
    const app = await openApp(root);
    const view = await openTasks(app);
    const today = await within(view).findByRole("list", { name: "Today, 1 task" });
    const chip = today.querySelector(".tasks-chip")!;
    expect(chip.textContent).toContain("Today");
    expect(chip.classList.contains("tasks-chip-today")).toBe(true);
    // The heading is left out when it only repeats the title (a task right under the page's own H1).
    expect(today.querySelector(".tasks-page")!.textContent).toBe("Daily / today");
    const overdue = within(view).getByRole("list", { name: "Overdue, 2 tasks" });
    expect(overdue.querySelector(".tasks-text")!.classList.contains("tasks-danger")).toBe(true);
    const none = within(view).getByRole("list", { name: "No date, 1 task" });
    expect(none.querySelector(".tasks-page")!.textContent).toBe("Projects / Thoth › Launch");
    expect(none.querySelector(".tasks-add")!.textContent).toBe("+ date");
    expect(within(view).getByRole("list", { name: "Upcoming, 1 task" }).querySelector(".tasks-chip-today")).toBeNull();
  });

  it("Templates and the recorded memory folder are left out; with nothing recorded, Memory/ tasks are listed", async () => {
    await seed(root, {
      "Templates/Daily.md": "- [ ] From a template\n",
      "AI/Memory/Note.md": "- [ ] From the memory folder\n",
      "Memory/Other.md": "- [ ] From Memory\n",
      "Notes.md": "- [ ] A real task\n",
    });
    const apps = new FakeConnectedApps();
    const platform = createNodePlatform({ vault: root, connectedApps: apps });
    apps.state = { ...apps.state, memoryFolders: { [root]: "AI/Memory" } };
    const app = await openApp(root, {}, platform);
    const view = await openTasks(app);
    const list = await within(view).findByRole("list", { name: /^No date/ });
    await waitFor(() => expect(rowTexts(list).sort()).toEqual(["A real task", "From Memory"]));
    cleanup();
    const plain = await openApp(root);
    const again = await openTasks(plain);
    await waitFor(() => expect(rowTexts(within(again).getByRole("list", { name: /^No date/ })).sort()).toEqual(["A real task", "From Memory", "From the memory folder"]));
  });

  it("opens on the memory folder the window already read, without asking the host again, and follows a new one", async () => {
    await seed(root, { "AI/Memory/Note.md": "- [ ] From the memory folder\n", "Notes.md": "- [ ] A real task\n" });
    const apps = new FakeConnectedApps();
    const platform = createNodePlatform({ vault: root, connectedApps: apps });
    const asked = vi.spyOn(apps, "settings");
    const app = await openApp(root, {}, platform);
    await waitFor(() => expect(asked).toHaveBeenCalled());
    const before = asked.mock.calls.length;
    const view = await openTasks(app);
    const list = await within(view).findByRole("list", { name: /^No date/ });
    await waitFor(() => expect(rowTexts(list).sort()).toEqual(["A real task", "From the memory folder"]));
    expect(asked.mock.calls.length).toBe(before);
    // An agent's first memory records the folder; the host tells the windows.
    apps.state = { ...apps.state, memoryFolders: { [root]: "AI/Memory" } };
    apps.emitPending();
    await waitFor(() => expect(rowTexts(within(view).getByRole("list", { name: /^No date/ }))).toEqual(["A real task"]));
  });

  it("dates are written with one format per kind, not one per row (a long list renders fast)", async () => {
    const made = vi.spyOn(Intl, "DateTimeFormat");
    await seed(root, { "Many.md": Array.from({ length: 10 }, (_, i) => `- [ ] Task ${i} 📅 ${day(i + 2)}\n`).join("") });
    const app = await openApp(root);
    const view = await openTasks(app);
    await waitFor(() => expect(within(view).getAllByRole("listitem")).toHaveLength(10));
    const short = made.mock.calls.filter(([, options]) => (options as Intl.DateTimeFormatOptions | undefined)?.month === "short");
    expect(short.length).toBeLessThanOrEqual(2);
    made.mockRestore();
  });

  it("empty states: no tasks at all, all done, and no match", async () => {
    await seed(root, { "Notes.md": "# Notes\n" });
    let app = await openApp(root);
    let view = await openTasks(app);
    await within(view).findByText((_, el) => el?.textContent === "No open tasks. Type - [ ] in any page to add one." && el.tagName === "P");
    expect(within(view).getByText("- [ ]").tagName).toBe("CODE");
    cleanup();
    await seed(root, { "Notes.md": "- [x] Done\n" });
    app = await openApp(root);
    view = await openTasks(app);
    await within(view).findByText("All done.");
    cleanup();
    await seed(root, PAGES);
    app = await openApp(root);
    view = await openTasks(app);
    await within(view).findByRole("list", { name: /^Overdue/ });
    await app.user.type(within(view).getByRole("searchbox", { name: "Filter tasks" }), "zzz");
    await within(view).findByText("No tasks match");
  });

  it("the filter box matches task text and page titles, Thai substrings too", async () => {
    await seed(root, { ...PAGES, "งาน/บ้าน.md": "# บ้าน\n- [ ] ซื้อนมสดที่ตลาด\n" });
    const app = await openApp(root);
    const view = await openTasks(app);
    const box = within(view).getByRole("searchbox", { name: "Filter tasks" });
    await within(view).findByRole("list", { name: /^Overdue/ });
    await app.user.type(box, "นมสด");
    await waitFor(() => expect(groupNames(view)).toEqual(["No date, 1 task"]));
    expect(rowTexts(within(view).getByRole("list"))).toEqual(["ซื้อนมสดที่ตลาด"]);
    await app.user.clear(box);
    await app.user.type(box, "mali");
    await waitFor(() => expect(groupNames(view)).toEqual(["Overdue, 1 task"]));
  });

  it("200 per group, then Show more", async () => {
    const lines = Array.from({ length: 205 }, (_, i) => `- [ ] Task ${String(i).padStart(3, "0")} 📅 ${day(-1)}`);
    await seed(root, { "Many.md": `# Many\n${lines.join("\n")}\n` });
    const app = await openApp(root);
    const view = await openTasks(app);
    const list = await within(view).findByRole("list", { name: "Overdue, 205 tasks" });
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(200));
    await app.user.click(within(view).getByRole("button", { name: "Show more" }));
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(205));
    expect(within(view).queryByRole("button", { name: "Show more" })).toBeNull();
  });

  for (const how of ["text", "page"] as const) {
    it(`a click on the ${how} opens the page at the task's line; Cmd-click opens a new tab`, async () => {
      await seed(root, PAGES);
      const app = await openApp(root);
      const view = await openTasks(app);
      const list = await within(view).findByRole("list", { name: "Upcoming, 1 task" });
      await app.user.click(list.querySelector(how === "text" ? ".tasks-text" : ".tasks-page")!);
      const box = await editorBox();
      await waitFor(() => expect(box.contains(document.activeElement)).toBe(true));
      const node = document.getSelection()?.focusNode;
      const el = node instanceof Element ? node : node?.parentElement;
      expect(el?.closest("li")?.textContent).toContain("Draft the post");
      expect(screen.getByRole("tab", { selected: true }).textContent).toContain("Thoth");
      // Back to Tasks: Cmd-click keeps it and opens the page beside it.
      await app.user.click(views().getByRole("button", { name: "Tasks" }));
      const again = await within(await screen.findByTestId("tasks")).findByRole("list", { name: "Overdue, 2 tasks" });
      await app.user.keyboard("{Meta>}");
      await app.user.click(again.querySelector(how === "text" ? ".tasks-text" : ".tasks-page")!);
      await app.user.keyboard("{/Meta}");
      await waitFor(() => expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(expect.arrayContaining([expect.stringContaining("Tasks"), expect.stringContaining("Mali")])));
    });
  }

  it("Tab reaches the list, Up and Down move between rows, Enter opens the page", async () => {
    await seed(root, PAGES);
    const app = await openApp(root);
    const view = await openTasks(app);
    await within(view).findByRole("list", { name: /^Overdue/ });
    const box = within(view).getByRole("searchbox", { name: "Filter tasks" });
    box.focus();
    await app.user.tab();
    const rows = within(view).getAllByRole("listitem");
    expect(document.activeElement).toBe(rows[0]);
    await app.user.keyboard("{ArrowDown}{ArrowDown}");
    expect(document.activeElement).toBe(rows[2]);
    await app.user.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(rows[1]);
    // Only one row is a Tab stop.
    expect(rows.filter((r) => r.tabIndex === 0)).toEqual([rows[1]]);
    await app.user.keyboard("{Enter}");
    await editorBox();
    expect(screen.getByRole("tab", { selected: true }).textContent).toContain("Admin");
  });

  it("midnight moves the groups (Review Focus 3)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(2026, 11, 16, 23, 59, 59) });
    await seed(root, { "Notes.md": "# Notes\n- [ ] Due the 16th 📅 2026-12-16\n- [ ] Due the 17th 📅 2026-12-17\n" });
    const app = await openApp(root);
    const view = await openTasks(app);
    await waitFor(() => expect(groupNames(view)).toEqual(["Today, 1 task", "Upcoming, 1 task"]));
    await vi.advanceTimersByTimeAsync(2500);
    await waitFor(() => expect(groupNames(view)).toEqual(["Overdue, 1 task", "Today, 1 task"]));
    expect(rowTexts(within(view).getByRole("list", { name: "Today, 1 task" }))).toEqual(["Due the 17th"]);
  });

  it("msToMidnight counts to the next local midnight", () => {
    expect(msToMidnight(new Date(2026, 11, 16, 23, 59, 59))).toBe(1000);
    expect(msToMidnight(new Date(2026, 11, 16, 0, 0, 0))).toBe(24 * 3600 * 1000);
  });

  it("a change on disk refreshes the list", async () => {
    await seed(root, PAGES);
    const app = await openApp(root);
    const view = await openTasks(app);
    await within(view).findByRole("list", { name: "No date, 1 task" });
    await app.external("New.md", "# New\n- [ ] Added outside\n");
    app.platform.emit({ paths: ["New.md"] });
    await within(view).findByRole("list", { name: "No date, 2 tasks" });
  });

  it("has no axe violations", async () => {
    await seed(root, PAGES);
    const app = await openApp(root);
    const view = await openTasks(app);
    await within(view).findByRole("list", { name: /^Overdue/ });
    expect(await axeViolations(view)).toEqual([]);
  });
});

describe("keys outside a row", () => {
  it("Space in the filter box types a space, never acts on a row", async () => {
    await seed(root, PAGES);
    const app = await openApp(root);
    const view = await openTasks(app);
    await within(view).findByRole("list", { name: /^Overdue/ });
    const box = within(view).getByRole("searchbox", { name: "Filter tasks" }) as HTMLInputElement;
    await app.user.type(box, "the d");
    expect(box.value).toBe("the d");
    fireEvent.keyDown(within(view).getAllByRole("listitem")[0]!, { key: " ", isComposing: true });
    expect(await app.read("Clients/Mali.md")).toBe(PAGES["Clients/Mali.md"]);
  });
});
