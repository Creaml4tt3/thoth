// @vitest-environment jsdom
/**
 * Drag and drop between the Private Space tree and a workspace tree (ADR-0006, amendment of 2026-10-26). A drop
 * across spaces opens the transfer dialog prefilled (direction, pages, workspace or folder, Move or with Alt/Option
 * Copy; 0.2.7); the dialog still previews and waits for the person. Refused targets show no indicator and say why. Within
 * one tree a drag works as before.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEvent, fireEvent } from "@testing-library/react";
import { cleanup, openApp, screen, waitFor, within, type Harness } from "./support/render.tsx";
import { createNodePlatform, tempDirs } from "./support/node-platform.ts";
import { FakeServers, type FakeServerConfig, type FakeWorkspace } from "../../../tests/helpers/fake-servers.ts";
import { seed } from "./support/fixtures.ts";
import { isFolderMarkdown } from "@thoth/app-ui/workspace/folders.ts";
import { selectLabels, selectValue } from "../../../packages/app-ui/test/support/select.ts";

const dirs = tempDirs();
let root: string;

const TEAM: FakeServerConfig = { url: "https://team.example", name: "Team", account: { id: "usr_me", displayName: "Ada" } };

beforeEach(async () => {
  root = await dirs.dir();
  await seed(root, {
    "Plan.md": "# Plan\n\nSee [[Notes]].\n",
    "Diary.md": "# Diary\n",
    "Projects/Notes.md": "# Notes\n\nBack to [[Plan]].\n",
    "Projects/Spec.md": "# Spec\n",
  });
});
afterEach(async () => {
  cleanup();
  await dirs.cleanup();
});

interface Options {
  role?: "owner" | "editor" | "viewer";
  exportRestricted?: boolean;
  capabilities?: string[];
  /** Also a workspace "Library" the person only views. */
  library?: boolean;
}

/** A signed-in server "Team" with the workspaces "Archive" (owner) and "Studio" (as given), Studio holding "Board" and "Roadmap". */
async function start(options: Options = {}) {
  const servers = new FakeServers();
  const server = servers.connect({ ...TEAM, ...(options.capabilities ? { capabilities: options.capabilities } : {}) });
  const archive = servers.addWorkspace(server, { name: "Archive", role: "owner" });
  if (options.library) servers.addWorkspace(server, { id: "ws_library", name: "Library", role: "viewer" });
  const ws = servers.addWorkspace(server, { name: "Studio", role: options.role ?? "owner", ...(options.exportRestricted ? { exportRestricted: true } : {}) });
  const board = servers.writeAsOther(ws, { title: "Board", markdown: "# Board\n" });
  const roadmap = servers.writeAsOther(ws, { title: "Roadmap", markdown: "# Roadmap\n\nไทย\n" });
  const app = await openApp(root, {}, createNodePlatform({ vault: root, servers }));
  const local = await screen.findByRole("tree", { name: "Pages in this Private Space" });
  const list = await screen.findByRole("tree", { name: "Workspaces on Team" });
  return { app, servers, server, ws, archive, board, roadmap, local, list };
}

const live = (ws: FakeWorkspace) => [...ws.pages.values()].filter((p) => !p.deleted);
const row = (tree: HTMLElement, name: string | RegExp) => within(tree).getByRole("treeitem", { name });
/** The Private Space header (its name and the Local badge). */
const header = () => within(screen.getByRole("complementary")).getByText("Local").closest(".sec") as HTMLElement;
const badge = () => document.querySelector(".drag-chip .drag-chip-text");

async function expand(app: Harness, list: HTMLElement) {
  await app.user.click(row(list, /^Studio/));
  return within(list).findByRole("group", { name: "Pages in Studio" });
}

function dataTransfer() {
  const store = new Map<string, string>();
  return { setData: (type: string, value: string) => void store.set(type, value), getData: (type: string) => store.get(type) ?? "", effectAllowed: "", dropEffect: "", types: [] as string[] };
}

/** jsdom has no DragEvent: the pointer position and Alt are put on the event by hand. */
function fire(target: HTMLElement, type: "dragEnter" | "dragOver" | "drop", data: object, options: { alt?: boolean; at?: number } = {}) {
  target.getBoundingClientRect = () => ({ top: 0, height: 100, left: 0, width: 200, bottom: 100, right: 200, x: 0, y: 0, toJSON: () => ({}) });
  const event = createEvent[type](target, { dataTransfer: data });
  Object.defineProperty(event, "clientY", { value: (options.at ?? 0.5) * 100 });
  Object.defineProperty(event, "clientX", { value: 100 });
  Object.defineProperty(event, "altKey", { value: options.alt ?? false });
  fireEvent(target, event);
  return event;
}

/** Starts a drag on `source` and holds it over `target`; returns what the drop would do and a way to finish. */
function hold(source: HTMLElement, target: HTMLElement, options: { alt?: boolean; at?: number } = {}) {
  const data = dataTransfer();
  fireEvent.dragStart(source, { dataTransfer: data });
  fire(target, "dragEnter", data, options);
  const over = fire(target, "dragOver", data, options);
  return {
    accepted: over.defaultPrevented,
    effect: data.dropEffect,
    drop() {
      fire(target, "drop", data, options);
      fireEvent.dragEnd(source, { dataTransfer: data });
    },
    cancel() {
      fireEvent.dragEnd(source, { dataTransfer: data });
    },
  };
}

const parentSelect = (dialog: HTMLElement) => within(dialog).getByRole("combobox", { name: "Put the pages" });
const workspaceSelect = (dialog: HTMLElement) => within(dialog).getByRole("combobox", { name: "Workspace" });
const radio = (dialog: HTMLElement, name: string) => within(dialog).getByRole("radio", { name: new RegExp(`^${name}`) }) as HTMLInputElement;

describe("Private Space → workspace by drag and drop", () => {
  it("a page dropped on a workspace row opens the dialog for that workspace, Copy chosen with Alt/Option; it copies only after confirming", async () => {
    const { app, servers, ws, local, list } = await start();
    const drag = hold(row(local, "Plan"), row(list, /^Studio/), { alt: true });
    expect(drag.accepted).toBe(true);
    expect(drag.effect).toBe("copy");
    expect(row(list, /^Studio/).getAttribute("data-drop")).toBe("inside");
    expect(badge()?.textContent).toBe("Copy to Studio…");
    drag.drop();
    expect(badge()).toBeNull();

    const dialog = await screen.findByRole("dialog", { name: "Copy 1 page to a workspace" });
    // Studio, not the first workspace in the list (Archive).
    expect(selectValue(workspaceSelect(dialog))).toContain(ws.id);
    expect(selectValue(parentSelect(dialog))).toBe("");
    expect(radio(dialog, "Copy").checked).toBe(true);
    await waitFor(() => expect(within(dialog).getByRole("region", { name: "Who can see it" }).textContent).toContain("Nothing has left this computer yet."));
    // The drop itself sent nothing.
    expect(servers.calls.filter((c) => c.method !== "GET")).toEqual([]);

    await waitFor(() => expect((within(dialog).getByRole("button", { name: "Copy" }) as HTMLButtonElement).disabled).toBe(false));
    await app.user.click(within(dialog).getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(within(dialog).getByRole("status").textContent).toContain("1 page was copied to Studio."), { timeout: 10_000 });
    expect(live(ws).find((p) => p.title === "Plan")?.markdown).toContain("See [[Notes]].");
    expect(await app.read("Plan.md")).toContain("See [[Notes]].");
  });

  it("with Alt/Option held over a workspace page, it lands inside that page and Move is chosen", async () => {
    const { app, ws, board, local, list } = await start();
    const group = await expand(app, list);
    const drag = hold(row(local, "Diary"), row(group, "Board"));
    expect(drag.effect).toBe("move");
    expect(row(group, "Board").getAttribute("data-drop")).toBe("inside");
    expect(badge()?.textContent).toBe("Move to Studio…");
    drag.drop();

    const dialog = await screen.findByRole("dialog", { name: "Move 1 page to a workspace" });
    expect(radio(dialog, "Move").checked).toBe(true);
    await waitFor(() => expect(selectValue(parentSelect(dialog))).toBe(board.id));
    await waitFor(() => expect((within(dialog).getByRole("button", { name: "Move" }) as HTMLButtonElement).disabled).toBe(false));
    await app.user.click(within(dialog).getByRole("button", { name: "Move" }));
    await waitFor(() => expect(within(dialog).getByRole("status").textContent).toContain("1 page was moved to Studio."), { timeout: 10_000 });
    expect(live(ws).find((p) => p.title === "Diary")?.parentId).toBe(board.id);
    await expect(app.read("Diary.md")).rejects.toThrow();
  });

  it("a folder travels as a folder page with its pages", async () => {
    const { app, ws, local, list } = await start();
    hold(row(local, "Projects"), row(list, /^Studio/), { alt: true }).drop();
    const dialog = await screen.findByRole("dialog", { name: "Copy 2 pages to a workspace" });
    await waitFor(() => expect((within(dialog).getByRole("button", { name: "Copy" }) as HTMLButtonElement).disabled).toBe(false));
    await app.user.click(within(dialog).getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(within(dialog).getByRole("status").textContent).toContain("copied to Studio"), { timeout: 10_000 });
    const folder = live(ws).find((p) => p.title === "Projects")!;
    expect(isFolderMarkdown(folder.markdown)).toBe(true);
    expect(live(ws).filter((p) => p.parentId === folder.id).map((p) => p.title).sort()).toEqual(["Notes", "Spec"]);
  });

  it("dragging a selected page takes the whole selection; an unselected one only itself", async () => {
    const { app, local, list } = await start();
    await app.user.click(screen.getByRole("button", { name: "Select pages" }));
    for (const box of within(local).getAllByRole("checkbox")) if ((box as HTMLInputElement).checked) await app.user.click(box);
    await app.user.click(within(local).getByRole("checkbox", { name: "Select Plan" }));
    await app.user.click(within(local).getByRole("checkbox", { name: "Select Diary" }));
    const plan = within(local).getByRole("checkbox", { name: "Select Plan" }).closest("label")!;
    hold(plan, row(list, /^Studio/), { alt: true }).drop();
    expect(await screen.findByRole("dialog", { name: "Copy 2 pages to a workspace" })).toBeTruthy();
  });

  it("a viewer workspace refuses: no indicator, the drop is not accepted, and the pointer says why", async () => {
    const { local, list } = await start({ role: "viewer" });
    const drag = hold(row(local, "Plan"), row(list, /^Studio/));
    expect(drag.accepted).toBe(false);
    expect(document.querySelector("[data-drop]")).toBeNull();
    expect(badge()?.textContent).toBe("You are a viewer in Studio.");
    drag.drop();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a server without transfers refuses and says so", async () => {
    const { local, list } = await start({ capabilities: ["search"] });
    const drag = hold(row(local, "Plan"), row(list, /^Studio/));
    expect(drag.accepted).toBe(false);
    expect(badge()?.textContent).toBe("Team does not accept transfers.");
    drag.cancel();
    expect(badge()).toBeNull();
  });
});

describe("places light up when a drag starts (0.12.4)", () => {
  it("a Private Space drag outlines the workspace that takes it, and the outline goes when the drag ends", async () => {
    const { local, list } = await start();
    const data = dataTransfer();
    fireEvent.dragStart(row(local, "Plan"), { dataTransfer: data });
    expect(row(list, /^Studio/).getAttribute("data-drop-ready")).toBe("yes");
    expect(header().hasAttribute("data-drop-ready")).toBe(false);
    fireEvent.dragEnd(row(local, "Plan"), { dataTransfer: data });
    expect(document.querySelector("[data-drop-ready]")).toBeNull();
  });

  it("a workspace that would refuse is marked refused, with the reason, never outlined as taking it", async () => {
    const { local, list } = await start({ role: "viewer" });
    const data = dataTransfer();
    fireEvent.dragStart(row(local, "Plan"), { dataTransfer: data });
    expect(row(list, /^Studio/).getAttribute("data-drop-ready")).toBe("refused");
    expect(row(list, /^Studio/).getAttribute("title")).toContain("viewer");
    fireEvent.dragEnd(row(local, "Plan"), { dataTransfer: data });
    expect(document.querySelector("[data-drop-ready]")).toBeNull();
  });

  it("a workspace drag outlines the Private Space header, not its own workspace", async () => {
    const { app, list } = await start();
    const group = await expand(app, list);
    const data = dataTransfer();
    fireEvent.dragStart(row(group, "Roadmap"), { dataTransfer: data });
    expect(header().getAttribute("data-drop-ready")).toBe("yes");
    expect(row(list, /^Studio/).hasAttribute("data-drop-ready")).toBe(false);
    fireEvent.dragEnd(row(group, "Roadmap"), { dataTransfer: data });
  });
});

describe("workspace → Private Space by drag and drop", () => {
  it("a workspace page dropped on the Private Space header opens the dialog for its top level", async () => {
    const { app, roadmap, local, list } = await start();
    const group = await expand(app, list);
    const drag = hold(row(group, "Roadmap"), header(), { alt: true });
    expect(drag.accepted).toBe(true);
    expect(header().getAttribute("data-drop")).toBe("inside");
    expect(badge()?.textContent).toBe("Copy to Private Space…");
    drag.drop();
    const dialog = await screen.findByRole("dialog", { name: "Copy “Roadmap” to your Private Space" });
    expect(selectValue(within(dialog).getByRole("combobox", { name: "Put the pages" }))).toBe("");
    await waitFor(() => expect((within(dialog).getByRole("button", { name: "Copy" }) as HTMLButtonElement).disabled).toBe(false));
    await app.user.click(within(dialog).getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(within(dialog).getByRole("status").textContent).toContain("copied to your Private Space"), { timeout: 10_000 });
    expect(await app.read("Roadmap.md")).toContain("ไทย");
    expect(roadmap.deleted).toBe(false);
    void local;
  });

  it("onto a Private Space folder (or a page in it) the folder is the destination; Alt/Option chooses Move", async () => {
    const { app, ws, local, list } = await start();
    const group = await expand(app, list);
    await app.user.click(row(local, "Projects"));
    const spec = await within(local).findByRole("treeitem", { name: "Spec" });
    // Over a page in the folder: the folder row is lit, not the page.
    const drag = hold(row(group, "Roadmap"), spec);
    expect(drag.accepted).toBe(true);
    expect(drag.effect).toBe("move");
    expect(row(local, "Projects").getAttribute("data-drop")).toBe("inside");
    expect(spec.hasAttribute("data-drop")).toBe(false);
    expect(badge()?.textContent).toBe("Move to Private Space…");
    drag.drop();
    const dialog = await screen.findByRole("dialog", { name: "Move “Roadmap” to your Private Space" });
    expect(selectValue(within(dialog).getByRole("combobox", { name: "Put the pages" }))).toBe("Projects");
    expect(radio(dialog, "Move").checked).toBe(true);
    await waitFor(() => expect((within(dialog).getByRole("button", { name: "Move" }) as HTMLButtonElement).disabled).toBe(false));
    await app.user.click(within(dialog).getByRole("button", { name: "Move" }));
    await waitFor(() => expect(within(dialog).getByRole("status").textContent).toContain("1 page was moved to your Private Space."), { timeout: 10_000 });
    expect(await app.read("Projects/Roadmap.md")).toContain("ไทย");
    expect(live(ws).map((p) => p.title)).toEqual(["Board"]);
  });

  it("an export-restricted workspace refuses as a source, and says why", async () => {
    const { app, local, list } = await start({ exportRestricted: true });
    const group = await expand(app, list);
    const drag = hold(row(group, "Roadmap"), row(local, "Plan"));
    expect(drag.accepted).toBe(false);
    expect(document.querySelector("[data-drop]")).toBeNull();
    expect(badge()?.textContent).toBe("Studio does not allow copying or moving its pages out.");
    drag.drop();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a viewer's pages drag only to open (0.12.4): the Private Space takes nothing (they copy out with the page's own button)", async () => {
    const { app, list } = await start({ role: "viewer" });
    const group = await expand(app, list);
    expect(row(group, "Roadmap").getAttribute("draggable")).toBe("true");
    const drag = hold(row(group, "Roadmap"), header());
    expect(drag.accepted).toBe(false);
    drag.drop();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

});

describe("workspace → another workspace by drag and drop (amendment of 2026-10-27)", () => {
  it("a page dropped on another workspace's row opens the dialog for its top level; Alt/Option moves it, with its sub-page", async () => {
    const { app, servers, ws, archive, roadmap, list } = await start();
    servers.writeAsOther(ws, { title: "Milestones", markdown: "# Milestones\n", parentId: roadmap.id });
    const group = await expand(app, list);
    const drag = hold(row(group, "Roadmap"), row(list, /^Archive/));
    expect(drag.accepted).toBe(true);
    expect(drag.effect).toBe("move");
    expect(row(list, /^Archive/).getAttribute("data-drop")).toBe("inside");
    expect(badge()?.textContent).toBe("Move to Archive…");
    drag.drop();
    const dialog = await screen.findByRole("dialog", { name: "Move “Roadmap” to another workspace" });
    expect(selectValue(workspaceSelect(dialog)).endsWith(`\n${archive.id}`)).toBe(true);
    // The source is not offered as a destination.
    expect(selectLabels(workspaceSelect(dialog))).toEqual(["Archive"]);
    expect(radio(dialog, "Move").checked).toBe(true);
    const preview = await within(dialog).findByRole("region", { name: "Who can see it" });
    await waitFor(() => expect(preview.textContent).toContain("Milestones"));
    expect(preview.textContent).toContain("From Studio");
    expect(preview.textContent).toContain("Nothing has been written to Archive yet.");
    await waitFor(() => expect((within(dialog).getByRole("button", { name: "Move" }) as HTMLButtonElement).disabled).toBe(false));
    await app.user.click(within(dialog).getByRole("button", { name: "Move" }));
    await waitFor(() => expect(within(dialog).getByRole("status").textContent).toContain("2 pages were moved to Archive."), { timeout: 10_000 });
    expect(live(archive).map((p) => p.title).sort()).toEqual(["Milestones", "Roadmap"]);
    expect(live(ws).map((p) => p.title)).toEqual(["Board"]);
  });

  it("onto a page of the other workspace, that page is the parent", async () => {
    const { app, servers, archive, list } = await start();
    const shelf = servers.writeAsOther(archive, { title: "Shelf", markdown: "# Shelf\n" });
    const group = await expand(app, list);
    await app.user.click(row(list, /^Archive/));
    const target = await within(list).findByRole("treeitem", { name: "Shelf" });
    hold(row(group, "Roadmap"), target, { alt: true }).drop();
    const dialog = await screen.findByRole("dialog", { name: "Copy “Roadmap” to another workspace" });
    await waitFor(() => expect(selectValue(parentSelect(dialog))).toBe(shelf.id));
  });

  it("an export-restricted workspace refuses a drop on another workspace, and says why", async () => {
    const { app, list } = await start({ exportRestricted: true });
    const group = await expand(app, list);
    const drag = hold(row(group, "Roadmap"), row(list, /^Archive/));
    expect(drag.accepted).toBe(false);
    expect(document.querySelector("[data-drop]")).toBeNull();
    expect(badge()?.textContent).toBe("Studio does not allow copying or moving its pages out.");
    drag.drop();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a workspace one only views refuses a drop from another workspace", async () => {
    const { app, list } = await start({ library: true });
    const group = await expand(app, list);
    const drag = hold(row(group, "Roadmap"), row(list, /^Library/));
    expect(drag.accepted).toBe(false);
    expect(badge()?.textContent).toBe("You are a viewer in Library.");
  });
});

describe("within one tree", () => {
  it("a Private Space drag still moves the file and opens no dialog", async () => {
    const { app, local } = await start();
    const drag = hold(row(local, "Plan"), row(local, "Projects"));
    expect(drag.effect).toBe("move");
    drag.drop();
    await waitFor(async () => expect(await app.read("Projects/Plan.md")).toContain("See [[Notes]]."));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a workspace drag still moves the page there and opens no dialog", async () => {
    const { app, servers, board, roadmap, list } = await start();
    const group = await expand(app, list);
    hold(row(group, "Roadmap"), row(group, "Board")).drop();
    await waitFor(() => expect(servers.calls.some((c) => c.method === "POST" && c.path.endsWith("/move"))).toBe(true));
    await waitFor(() => expect(roadmap.parentId).toBe(board.id));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("a page dragged from the sidebar onto a pane opens there (0.12.4)", () => {
  const tabNames = () => screen.queryAllByRole("tab").map((t) => t.getAttribute("aria-label") ?? t.textContent);
  const pane = () => document.querySelector<HTMLElement>('[data-pane="0"]')!;

  it("on the tab bar in a new tab, on the page area in place; a workspace page too, even for a viewer; a folder does not", async () => {
    const { app, local, list } = await start({ role: "viewer" });
    await app.user.click(row(local, "Diary"));
    await waitFor(() => expect(tabNames()).toEqual(["Diary"]));

    // The tab bar: a new tab, and the chip says so.
    const onBar = hold(row(local, "Plan"), screen.getByRole("tablist"));
    expect(onBar.accepted).toBe(true);
    expect(badge()?.textContent).toBe("Open in new tab");
    onBar.drop();
    await waitFor(() => expect(tabNames()).toEqual(["Diary", "Plan"]));
    expect(badge()).toBeNull();

    // The page area: in place of what it shows.
    const area = pane().querySelector<HTMLElement>(".tab-panel")!;
    const onPage = hold(row(local, "Diary"), area);
    expect(badge()?.textContent).toBe("Open here");
    onPage.drop();
    await waitFor(() => expect(tabNames()).toEqual(["Diary", "Diary"]));

    // A workspace page a viewer can only read still opens.
    const pages = await expand(app, list);
    hold(row(pages, "Roadmap"), screen.getByRole("tablist")).drop();
    await waitFor(() => expect(tabNames()).toContain("Roadmap"));

    // A folder is no page: the pane does not take it.
    expect(hold(row(local, "Projects"), screen.getByRole("tablist")).accepted).toBe(false);
  });
});
