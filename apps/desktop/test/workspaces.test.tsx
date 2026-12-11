// @vitest-environment jsdom
// Several workspaces per account in the desktop app (ADR-0025): "New workspace on …" in a server's sidebar section
// header and in the palette, Rename… and Delete… in the workspace row's menu next to Members…, the count near the
// limit and Recently deleted under the server's workspaces, and nothing on a server without workspace-management.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fireEvent } from "@testing-library/react";
import { axeViolations } from "../../../tests/helpers/axe.ts";
import { FakeServers } from "../../../tests/helpers/fake-servers.ts";
import { ALPHA, seed } from "./support/fixtures.ts";
import { createNodePlatform, tempDirs } from "./support/node-platform.ts";
import { caretAtEnd, cleanup, editorBox, openApp, openSettingsAt, paragraph, screen, waitFor, within } from "./support/render.tsx";
import { loadTabs, parseDesktopLayout, settleTabs, tabsKey } from "../src/app/tabs-store.ts";
import { MAIN_WINDOW } from "../src/app/windows.ts";

const dirs = tempDirs();
afterEach(async () => {
  cleanup();
  localStorage.clear();
  await dirs.cleanup();
});

let root: string;
beforeEach(async () => {
  root = await dirs.dir();
  await seed(root, { "Alpha.md": ALPHA });
});

const CAPS = ["search", "transfers", "attachments", "page-order", "page-kind", "members", "workspace-management"];

async function workspace(options: { role?: "owner" | "editor" | "viewer"; capabilities?: string[]; limit?: number } = {}) {
  const servers = new FakeServers();
  servers.connect({ url: "http://127.0.0.1:8080", name: "Team server", tokens: ["thoth_pat_good"], account: { id: "usr_me", displayName: "Ada" }, capabilities: options.capabilities ?? CAPS, limits: { maxWorkspacesPerAccount: options.limit ?? 3 } });
  const server = [...(await servers.list())][0]!.id;
  const ws = servers.addWorkspace(server, { name: "Design", role: options.role ?? "owner" });
  servers.writeAsOther(ws, { title: "Roadmap", markdown: "# Roadmap\n\nQ1.\n" });
  const app = await openApp(root, { autosaveMs: 0 }, createNodePlatform({ vault: root, servers }));
  const list = await screen.findByRole("tree", { name: "Workspaces on Team server" });
  return { app, servers, server, ws, list, all: () => servers.workspaces.get(server) ?? [] };
}

describe("workspaces on the desktop", () => {
  it("New workspace from the server section's header: created, opened in the sidebar, focused", async () => {
    const { app, all } = await workspace();
    const section = screen.getByRole("region", { name: /Team server/ });
    await app.user.click(within(section).getByRole("button", { name: "New workspace on Team server" }));
    const dialog = await screen.findByRole("dialog", { name: "New workspace on Team server" });
    expect(within(dialog).getByText("You own 1 of 3 workspaces this server allows.")).toBeTruthy();
    expect(await axeViolations(dialog)).toEqual([]);
    await app.user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Research{Enter}");
    const row = await screen.findByRole("treeitem", { name: /^Research/ });
    await waitFor(() => expect(document.activeElement).toBe(row));
    expect(all().find((w) => w.name === "Research")?.role).toBe("owner");
    expect(within(section).getByText("2 of 3 workspaces")).toBeTruthy();
  });

  it("the palette opens New workspace and Recently deleted", async () => {
    const { app, servers, server } = await workspace();
    const old = servers.addWorkspace(server, { id: "ws_old", name: "Archive", role: "owner" });
    old.deletedAt = "2026-10-22T09:00:00.000Z";
    await app.user.keyboard("{Control>}k{/Control}");
    await app.user.keyboard("> new workspace");
    await app.user.click(await screen.findByRole("option", { name: /^New workspace…/ }));
    const dialog = await screen.findByRole("dialog", { name: "New workspace on Team server" });
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /^New workspace/ })).toBeNull());
    await app.user.keyboard("{Control>}k{/Control}");
    await app.user.keyboard("> recently deleted");
    await app.user.click(await screen.findByRole("option", { name: /^Recently deleted workspaces…/ }));
    const deleted = await screen.findByRole("dialog", { name: "Recently deleted on Team server" });
    expect(await within(deleted).findByRole("button", { name: "Restore Archive" })).toBeTruthy();
  });

  it("Rename… and Delete… sit next to Members… in the row's menu, by keyboard (Shift+F10)", async () => {
    const { app, ws, list } = await workspace();
    const row = within(list).getByRole("treeitem", { name: /^Design/ });
    row.focus();
    fireEvent.keyDown(row, { key: "F10", shiftKey: true });
    const menu = await screen.findByRole("menu", { name: "Actions for Design" });
    expect(within(menu).getAllByRole("menuitem").map((i) => i.textContent?.replace("F2", ""))).toEqual(["Members…", "Rename…", "Delete…", "New page", "New folder"]);
    await app.user.click(within(menu).getByRole("menuitem", { name: /Rename…/ }));
    const rename = await screen.findByRole("dialog", { name: "Rename “Design”" });
    const field = within(rename).getByRole("textbox", { name: "New name" });
    await app.user.clear(field);
    await app.user.type(field, "Product{Enter}");
    await waitFor(() => expect(within(list).getByRole("treeitem", { name: /^Product/ })).toBeTruthy());
    expect(ws.name).toBe("Product");

    const renamed = within(list).getByRole("treeitem", { name: /^Product/ });
    renamed.focus();
    fireEvent.keyDown(renamed, { key: "F10", shiftKey: true });
    await app.user.click(within(await screen.findByRole("menu", { name: "Actions for Product" })).getByRole("menuitem", { name: "Delete…" }));
    const confirm = await screen.findByRole("dialog", { name: "Delete “Product”?" });
    await app.user.type(within(confirm).getByRole("textbox", { name: /type the workspace's name/ }), "Product{Enter}");
    await waitFor(() => expect(screen.queryByRole("treeitem", { name: /^Product/ })).toBeNull());
    expect(ws.deletedAt).not.toBeNull();
    expect(await screen.findByRole("button", { name: "Recently deleted (1)" })).toBeTruthy();
  });

  it("offers nothing new on a server without workspace-management, and no Rename… or Delete… to editors", async () => {
    await workspace({ capabilities: ["search", "page-order", "page-kind", "members"] });
    expect(screen.queryByRole("button", { name: "New workspace on Team server" })).toBeNull();
    cleanup();
    const { list } = await workspace({ role: "editor" });
    expect(screen.getByRole("button", { name: "New workspace on Team server" })).toBeTruthy();
    fireEvent.contextMenu(within(list).getByRole("treeitem", { name: /^Design/ }));
    const menu = await screen.findByRole("menu", { name: "Actions for Design" });
    expect(within(menu).queryByRole("menuitem", { name: /Rename…|Delete…/ })).toBeNull();
  });
});

// Owner decision O5 (plan Task 7): choosing a space swaps the tree, the tabs and the page together, and each space keeps
// its own tabs, saved under its own key.
describe("each space keeps its own tabs", () => {
  const sidebar = () => screen.getByRole("complementary", { name: "Sidebar" });
  const tabNames = () => [...document.querySelectorAll<HTMLElement>(".tablist [role=tab]")].map((t) => t.textContent);
  const privateTree = () => screen.queryByRole("tree", { name: "Pages in this Private Space" });
  const heading = () => document.querySelector(".main h1")?.textContent ?? null;
  async function choose(app: Awaited<ReturnType<typeof workspace>>["app"], row: RegExp) {
    await app.user.click(within(sidebar()).getByRole("button", { name: /: switch spaces$/ }));
    await app.user.click(within(await screen.findByRole("menu", { name: "Switch space" })).getByRole("menuitemradio", { name: row }));
  }
  /** The tree, the tabs and the page on screen, read in one go: they must always belong to the same space. */
  const onScreen = () => ({ tree: privateTree() ? "private" : screen.queryByRole("tree", { name: "Workspaces on Team server" }) ? "workspace" : null, tabs: tabNames(), page: heading() });

  it("switch A → workspace W → A: A's tabs come back exactly, and W's come back the next time", async () => {
    const { app, servers, server, ws } = await workspace();
    const roadmap = servers.page(ws, "Roadmap");
    await waitFor(() => expect(tabNames()).toEqual(["Alpha"]));
    await screen.findByRole("heading", { level: 1, name: "Alpha" });
    const folder = root.split("/").pop()!;

    // Into the workspace: its tree alone, its own (empty) tabs, and the Private Space's page gone in the same render.
    await choose(app, /^Design /);
    await waitFor(() => expect(privateTree()).toBeNull());
    expect(onScreen()).toMatchObject({ tree: "workspace", tabs: ["New tab"] });
    expect(heading()).not.toBe("Alpha");
    expect(screen.queryByRole("textbox", { name: /page content/i })).toBeNull();
    const button = within(sidebar()).getByRole("button", { name: /: switch spaces$/ });
    expect(button.textContent).toBe("Design Team server · Workspace");
    expect(button.getAttribute("aria-label")).toBe("Design, Team server · Workspace: switch spaces");
    await app.user.click(await screen.findByRole("treeitem", { name: "Roadmap" }));
    await waitFor(() => expect(tabNames()).toEqual(["Roadmap"]));

    // Back to the Private Space: exactly its tabs, its tree, its page.
    await choose(app, new RegExp(`^${folder} `));
    await waitFor(() => expect(privateTree()).not.toBeNull());
    expect(onScreen().tabs).toEqual(["Alpha"]);
    expect(screen.queryByRole("tree", { name: "Workspaces on Team server" })).not.toBeNull(); // the Private Space still lists the servers
    await screen.findByRole("heading", { level: 1, name: "Alpha" });

    // And the workspace's tabs come back the next time.
    await choose(app, /^Design /);
    await waitFor(() => expect(tabNames()).toEqual(["Roadmap"]));
    expect(privateTree()).toBeNull();
    // Saved under their own keys: neither list holds the other's tab.
    const stored = (key: string) => JSON.parse(localStorage.getItem(key) ?? "null")?.panes?.flatMap((p: { tabs: unknown[] }) => p.tabs);
    expect(stored(tabsKey(root))).toEqual([{ k: "page", path: "Alpha.md" }]);
    expect(stored(tabsKey(root, MAIN_WINDOW, { server, workspace: ws.id }))).toEqual([{ k: "ws", server, workspace: ws.id, page: roadmap.id }]);
  });

  it("a workspace page opened from the Private Space's sidebar opens in its workspace, never beside the Private Space's tabs", async () => {
    const { app } = await workspace();
    await waitFor(() => expect(tabNames()).toEqual(["Alpha"]));
    const list = screen.getByRole("tree", { name: "Workspaces on Team server" });
    await app.user.click(within(list).getByRole("treeitem", { name: /^Design/ }));
    await app.user.click(await within(list).findByRole("treeitem", { name: "Roadmap" }));
    await waitFor(() => expect(tabNames()).toEqual(["Roadmap"]));
    expect(privateTree()).toBeNull();
    // A Private Space page (here from the palette) goes back to the Private Space, onto its own tabs.
    await app.user.keyboard("{Control>}k{/Control}");
    await app.user.keyboard("Alpha");
    await app.user.click(await screen.findByRole("option", { name: /^Alpha/ }));
    await waitFor(() => expect(privateTree()).not.toBeNull());
    expect(tabNames()).toEqual(["Alpha"]);
  });

  it("writes the edit on screen before the switch, and stays put with the edit when it cannot be written", async () => {
    const { app } = await workspace();
    await waitFor(() => expect(tabNames()).toEqual(["Alpha"]));
    const typeInAlpha = async (after: string, text: string) => {
      const box = await editorBox();
      await waitFor(() => expect(box.textContent).toContain(after));
      box.focus();
      caretAtEnd(paragraph(box, after));
      await app.user.keyboard(text);
      return box;
    };
    await typeInAlpha("First paragraph stays exactly.", " Before the switch.");
    await choose(app, /^Design /);
    await waitFor(() => expect(privateTree()).toBeNull());
    expect(await app.read("Alpha.md")).toContain("First paragraph stays exactly. Before the switch.");

    // Back, then a conflict that needs the user: nothing changes, the edit stays on screen.
    await choose(app, new RegExp(`^${root.split("/").pop()} `));
    const box = await typeInAlpha("First paragraph stays exactly. Before the switch.", " Kept on screen.");
    await app.external("Alpha.md", ALPHA.replace("First paragraph stays exactly.", "Rewritten elsewhere."));
    await choose(app, /^Design /);
    await screen.findByRole("dialog", { name: /changed on disk/i });
    expect(onScreen()).toEqual({ tree: "private", tabs: ["Alpha"], page: "Alpha" });
    expect(box.textContent).toContain("Kept on screen.");
  });
});

it("does not drop duplicates with independent pinned state when splitting the old mixed tab list", async () => {
  const { server, workspace } = { server: "s1", workspace: "w1" };
  const page = { k: "ws", server, workspace, page: "p1" };
  const mixed = parseDesktopLayout(JSON.stringify({
    v: 2, active: 0, panes: [
      { active: 0, tabs: [{ k: "page", path: "Alpha.md" }, page] },
      { active: 0, tabs: [{ ...page, pin: true }] },
    ],
  }))!;
  const original = mixed.panes.flatMap((p) => p.tabs).filter((t) => t.target.kind === "workspace");
  expect(original).toHaveLength(2);
  expect(original.some((tab) => tab.pinned)).toBe(true);
  settleTabs(root, MAIN_WINDOW, null, mixed);
  const migrated = loadTabs(root, MAIN_WINDOW, { server, workspace }).panes.flatMap((p) => p.tabs);
  expect(migrated).toHaveLength(2);
  expect(migrated.map((tab) => Boolean(tab.pinned)).sort()).toEqual([false, true]);
});

it("applies the second queued workspace page open after the space changes", async () => {
  const { app, list, servers, ws } = await workspace();
  servers.writeAsOther(ws, { title: "Budget", markdown: "# Budget\n\nSpend.\n" });
  await app.user.click(within(list).getByRole("treeitem", { name: /^Design/ }));
  const roadmap = await within(list).findByRole("treeitem", { name: "Roadmap" });
  const budget = await within(list).findByRole("treeitem", { name: "Budget" });
  fireEvent.click(roadmap, { metaKey: true, ctrlKey: true });
  fireEvent.click(budget, { metaKey: true, ctrlKey: true });
  const tabNames = () => within(screen.getByRole("tablist", { name: "Open pages" })).getAllByRole("tab").map((tab) => tab.textContent);
  await waitFor(() => expect(tabNames()).toEqual(expect.arrayContaining(["Roadmap", "Budget"])));
});

it("keeps saved workspace tabs when signing out fails", async () => {
  const { app, servers, server, ws, list } = await workspace();
  await app.user.click(within(list).getByRole("treeitem", { name: /^Design/ }));
  await app.user.click(await within(list).findByRole("treeitem", { name: "Roadmap" }));
  const key = tabsKey(root, MAIN_WINDOW, { server, workspace: ws.id });
  await waitFor(() => expect(localStorage.getItem(key)).toContain(servers.page(ws, "Roadmap").id));
  await openSettingsAt(app, "Servers");
  servers.signOut = async () => {
    throw new Error("Disconnected");
  };
  await app.user.click(within(screen.getByRole("article", { name: "Team server" })).getByRole("button", { name: "Sign out" }));
  const dialog = await screen.findByRole("dialog", { name: "Sign out of Team server?" });
  const confirm = within(dialog).getByRole("button", { name: "Sign out" });
  confirm.focus();
  await app.user.keyboard("{Enter}");
  await screen.findByText("Disconnected");
  expect(localStorage.getItem(key)).toContain(servers.page(ws, "Roadmap").id);
});
