// @vitest-environment jsdom
// 0.2.6: New page and New folder from a section's and a folder's right-click menu, Open in new tab, the folder New
// page and New folder go into (the last one clicked), folder label colors, and the space switcher on the logo row
// (its menu: spec 5.4, 0.15.0 Task 6).
import { fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { folderMarkdown, folderColorOf } from "@thoth/app-ui/workspace/folders.ts";
import { axeViolations } from "../../../tests/helpers/axe.ts";
import { FakeServers, type FakeServerConfig } from "../../../tests/helpers/fake-servers.ts";
import { cleanup, openApp, screen, waitFor, within } from "./support/render.tsx";
import { createNodePlatform, tempDirs } from "./support/node-platform.ts";
import { ALPHA, BETA, seed } from "./support/fixtures.ts";
import { join } from "node:path";
import { STARTER_SERVER } from "@thoth/app-ui/workspace/starter.ts";
import { displayPath } from "../src/features/settings/path.ts";

const dirs = tempDirs();
let root: string;
const LOCAL: FakeServerConfig = { url: "http://127.0.0.1:8080", name: "Team server", tokens: ["thoth_pat_good"], account: { id: "usr_me", displayName: "Ada" } };

beforeEach(async () => {
  localStorage.clear();
  root = await dirs.dir();
  await seed(root, { "Alpha.md": ALPHA, "Beta.md": BETA, "Docs/Plan.md": "# Plan\n" });
});
afterEach(async () => {
  cleanup();
  localStorage.clear();
  await dirs.cleanup();
});

const tree = () => screen.findByRole("tree", { name: "Pages in this Private Space" });
const tabNames = () => screen.queryAllByRole("tab").map((t) => t.textContent);
const menuItems = (menu: HTMLElement) => [...menu.querySelectorAll("[role^=menuitem]")].map((m) => m.textContent);

describe("right-click menus", () => {
  it("the Private Space header has New page and New folder, at the top level", async () => {
    const app = await openApp(root);
    await tree();
    const header = screen.getByRole("region", { name: /^Private Space/ }).querySelector(".sec")!;
    fireEvent.contextMenu(header);
    const menu = await screen.findByRole("menu", { name: /^Section:/ });
    expect(menuItems(menu).slice(0, 3)).toEqual(["New page", "New page from template…", "New folder"]);
    await app.user.click(within(menu).getByRole("menuitem", { name: "New folder" }));
    await screen.findByRole("textbox", { name: "Rename Untitled folder" });
    await app.user.keyboard("{Escape}");
    expect(await app.read(".thoth/order.json").catch(() => "")).not.toContain("Docs/Untitled folder");
  });

  it("a folder's menu makes a page inside it, opens it and starts its rename", async () => {
    const app = await openApp(root);
    fireEvent.contextMenu(within(await tree()).getByRole("treeitem", { name: "Docs" }));
    await app.user.click(await screen.findByRole("menuitem", { name: "New page inside" }));
    await screen.findByRole("textbox", { name: "Rename Untitled" });
    await waitFor(async () => expect(await app.read("Docs/Untitled.md")).toMatch(/# Untitled\n$/));
    await waitFor(() => expect(tabNames()).toContain("Untitled"));
  });

  it("Open in new tab opens the page next to the open one, keeping it", async () => {
    const app = await openApp(root);
    await waitFor(() => expect(tabNames()).toEqual(["Alpha"]));
    fireEvent.contextMenu(within(await tree()).getByRole("treeitem", { name: "Beta" }));
    await app.user.click(await screen.findByRole("menuitem", { name: /^Open in new tab/ }));
    await waitFor(() => expect(tabNames()).toEqual(["Alpha", "Beta"]));
  });
});

describe("folder colors", () => {
  it("Color… sets one of eight colors (kept in .thoth/order.json, not in the folder), follows a rename, and None clears it", async () => {
    const app = await openApp(root);
    const docs = () => within(screen.getByRole("tree", { name: "Pages in this Private Space" })).getByRole("treeitem", { name: /^(Docs|Papers)(, Green)?$/ });
    fireEvent.contextMenu(within(await tree()).getByRole("treeitem", { name: "Docs" }));
    await app.user.click(await screen.findByRole("menuitem", { name: "Color…" }));
    const dialog = await screen.findByRole("dialog", { name: "Color for “Docs”" });
    const choices = within(dialog).getAllByRole("radio");
    expect(choices.map((c) => c.textContent)).toEqual(["Gray", "Brown", "Orange", "Yellow", "Green", "Blue", "Purple", "Red", "None"]);
    expect(within(dialog).getByRole("radio", { name: "None" }).getAttribute("aria-checked")).toBe("true");
    expect(await axeViolations(dialog)).toEqual([]);
    await app.user.click(within(dialog).getByRole("radio", { name: "Green" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(docs().querySelector(".tree-icon-folder")!.getAttribute("data-color")).toBe("green"));
    expect(within(await tree()).getByRole("treeitem", { name: "Docs, Green" })).toBe(docs()); // the colour is spoken, not only seen
    expect(JSON.parse(await app.read(".thoth/order.json")).colors).toEqual({ Docs: "green" });

    fireEvent.keyDown(docs(), { key: "F2" });
    const field = await screen.findByRole("textbox", { name: "Rename Docs" });
    await app.user.clear(field);
    await app.user.type(field, "Papers{Enter}");
    await waitFor(async () => expect(JSON.parse(await app.read(".thoth/order.json")).colors).toEqual({ Papers: "green" }));
    // The file is written before the row has its new name, and a menu on the old row goes with it.
    await waitFor(() => expect(docs().getAttribute("aria-label") ?? docs().textContent).toContain("Papers"));
    await waitFor(() => expect(docs().querySelector(".tree-icon-folder")!.getAttribute("data-color")).toBe("green"));

    fireEvent.contextMenu(docs());
    await app.user.click(await screen.findByRole("menuitem", { name: "Color…" }));
    await app.user.click(within(await screen.findByRole("dialog")).getByRole("radio", { name: "None" }));
    await waitFor(() => expect(docs().querySelector(".tree-icon-folder")!.hasAttribute("data-color")).toBe(false));
    expect(JSON.parse(await app.read(".thoth/order.json")).colors).toBeUndefined();
  });

  it("a workspace folder's color is written in the folder page, for every member", async () => {
    const servers = new FakeServers();
    const server = servers.connect(LOCAL);
    const ws = servers.addWorkspace(server, { name: "Design", role: "editor" });
    const id = "01890000-0000-7000-8000-000000000001";
    servers.writeAsOther(ws, { id, title: "Research", markdown: folderMarkdown(id) });
    const app = await openApp(root, {}, createNodePlatform({ vault: root, servers }));
    const list = await screen.findByRole("tree", { name: "Workspaces on Team server" });
    await app.user.click(within(list).getByRole("treeitem", { name: /^Design/ }));
    const group = await within(list).findByRole("group", { name: "Pages in Design" });
    const folder = within(group).getByRole("treeitem", { name: "Research" });
    await waitFor(() => expect(folder.getAttribute("data-kind")).toBe("folder"));
    fireEvent.contextMenu(folder);
    await app.user.click(await screen.findByRole("menuitem", { name: "Color…" }));
    await app.user.click(within(await screen.findByRole("dialog", { name: "Color for “Research”" })).getByRole("radio", { name: "Purple" }));
    await waitFor(() => expect(folderColorOf(ws.pages.get(id)!.markdown)).toBe("purple"));
    expect(ws.pages.get(id)!.markdown).toContain("thoth_kind: folder");
    await waitFor(() => expect(within(group).getByRole("treeitem", { name: "Research, Purple" }).querySelector(".tree-icon-folder")!.getAttribute("data-color")).toBe("purple"));
  });
});

describe("the space switcher", () => {
  const spaceButton = () => within(screen.getByRole("complementary", { name: "Sidebar" })).getByRole("button", { name: /, Private Space: switch spaces$/ });
  const sub = (el: HTMLElement) => el.querySelector(".ctx-sub")?.textContent;

  it("opens on the checked row: this computer's Private Spaces with their folders, each server as a group with its state, then Browse, Add and Connect", async () => {
    const other = await dirs.dir();
    await seed(other, { "Elsewhere.md": "# Elsewhere\n" });
    const servers = new FakeServers();
    const server = servers.connect(LOCAL);
    servers.addWorkspace(server, { name: "Design" });
    servers.connect({ url: "http://127.0.0.1:8081", name: "Studio", tokens: [] }, { signedIn: false });
    const app = await openApp(root, {}, createNodePlatform({ vault: root, servers, recent: [other, root] }));
    await waitFor(() => expect(tabNames()).toEqual(["Alpha"]));
    await screen.findByRole("tree", { name: "Workspaces on Team server" });
    const button = spaceButton();
    expect(button.getAttribute("aria-haspopup")).toBe("menu");
    // The space button (spec 5.2): the name with its kind under it, and its name starts with those words (WCAG 2.5.3).
    expect(button.textContent).toBe(`${root.split("/").pop()} Private Space`);
    expect(button.getAttribute("aria-label")).toBe(`${root.split("/").pop()}, Private Space: switch spaces`);
    // Closed, there is no menu to reach at all.
    expect(screen.queryByRole("menu")).toBeNull();
    expect(button.getAttribute("aria-expanded")).toBe("false");
    await app.user.click(button);
    const menu = await screen.findByRole("menu", { name: "Switch space" });
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(menu.textContent).toMatch(/^Type to find/);

    const here = within(menu).getByRole("group", { name: "On this computer" });
    const spaces = within(here).getAllByRole("menuitemradio");
    expect(spaces.map((s) => [s.querySelector(".ctx-text")!.textContent, s.getAttribute("aria-checked"), sub(s)])).toEqual([
      [root.split("/").pop(), "true", displayPath(root)],
      [other.split("/").pop(), "false", displayPath(other)],
    ]);
    expect(document.activeElement).toBe(spaces[0]);

    // Each server is its own group, announced with its state.
    const team = within(menu).getByRole("group", { name: "Team server Connected" });
    // The second line is visible, so it is part of the row's name (WCAG 2.5.3).
    expect(within(team).getByRole("menuitemradio", { name: "Design Workspace · 1 person" }).getAttribute("aria-checked")).toBe("false");
    expect(within(within(menu).getByRole("group", { name: "Studio Signed out" })).queryAllByRole("menuitemradio")).toEqual([]);

    expect(within(menu).getByRole("menuitem", { name: /^Browse Private Spaces/ })).toBeTruthy();
    expect(within(menu).getByRole("menuitem", { name: "Add a Private Space" })).toBeTruthy();
    const connect = within(menu).getByRole("menuitem", { name: "Connect to a server" });
    expect(sub(connect)).toBeUndefined(); // no demo server is offered in tests (TEST_OPTIONS)
    expect(await axeViolations(menu)).toEqual([]);

    await app.user.click(spaces[1]!);
    await waitFor(() => expect(within(screen.getByRole("tree", { name: "Pages in this Private Space" })).getByRole("treeitem", { name: "Elsewhere" })).toBeTruthy());
    expect(screen.queryByRole("button", { name: /start a new private space/i })).toBeNull();
  });

  it("offers the free demo server under Connect, which opens Settings › Servers", async () => {
    const app = await openApp(root, { starterServer: STARTER_SERVER });
    await tree();
    await app.user.click(spaceButton());
    const connect = within(await screen.findByRole("menu", { name: "Switch space" })).getByRole("menuitem", { name: "Connect to a server Or try the free demo server" });
    await app.user.click(connect);
    expect(await screen.findByRole("tabpanel", { name: "Servers" })).toBeTruthy();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("type to find: typed letters pick the first row starting with them and are gone after 500 ms", async () => {
    const work = join(await dirs.dir(), "Work");
    await seed(work, { "W.md": "# W\n" });
    const servers = new FakeServers();
    servers.addWorkspace(servers.connect(LOCAL), { name: "Design" });
    const app = await openApp(root, {}, createNodePlatform({ vault: root, servers, recent: [work, root] }));
    await screen.findByRole("tree", { name: "Workspaces on Team server" });
    await app.user.click(spaceButton());
    const menu = await screen.findByRole("menu", { name: "Switch space" });
    // The top line shows the typed letters in place of its hint.
    const shown = () => [...menu.querySelectorAll<HTMLElement>(".ctx-find span")].filter((el) => !el.hidden).map((el) => el.textContent);
    expect(shown()).toEqual(["Type to find"]);
    await app.user.keyboard("wo");
    expect(document.activeElement).toBe(within(menu).getByRole("menuitemradio", { name: /^Work / }));
    expect(shown()).toEqual(["wo"]);
    await waitFor(() => expect(shown()).toEqual(["Type to find"]), { timeout: 2000 });
    // A new word, not "wod".
    await app.user.keyboard("d");
    expect(document.activeElement).toBe(within(menu).getByRole("menuitemradio", { name: /^Design / }));
  });

  it("Tab leaves through the button, Escape goes back to it, and hiding the sidebar closes it", async () => {
    const app = await openApp(root);
    await tree();
    const button = spaceButton();
    await app.user.click(button);
    let menu = await screen.findByRole("menu", { name: "Switch space" });
    // Not prevented: focus is on the button first, so the browser's Tab moves on from there (the e2e checks the move).
    expect(fireEvent.keyDown(document.activeElement!, { key: "Tab" })).toBe(true);
    expect(document.activeElement).toBe(button);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await app.user.click(button);
    menu = await screen.findByRole("menu", { name: "Switch space" });
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(document.activeElement).toBe(button);
    await app.user.click(button);
    menu = await screen.findByRole("menu", { name: "Switch space" });
    expect(menu.contains(document.activeElement)).toBe(true);
    await app.user.keyboard("{Control>}\\{/Control}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Show sidebar" }));
  });

  it("a workspace in the menu takes over the sidebar (O5), with focus on its row", async () => {
    const servers = new FakeServers();
    const server = servers.connect(LOCAL);
    const ws = servers.addWorkspace(server, { name: "Design" });
    servers.writeAsOther(ws, { title: "Plan", markdown: "# Plan\n" });
    const app = await openApp(root, {}, createNodePlatform({ vault: root, servers }));
    await screen.findByRole("tree", { name: "Workspaces on Team server" });
    await app.user.click(within(screen.getByRole("complementary", { name: "Sidebar" })).getByRole("button", { name: /, Private Space: switch spaces$/ }));
    await app.user.click(within(await screen.findByRole("menu", { name: "Switch space" })).getByRole("menuitemradio", { name: /^Design / }));
    const row = within(await screen.findByRole("tree", { name: "Workspaces on Team server" })).getByRole("treeitem", { name: /^Design/ });
    await waitFor(() => expect(document.activeElement).toBe(row));
    await waitFor(() => expect(row.getAttribute("aria-expanded")).toBe("true"));
    expect(await screen.findByRole("treeitem", { name: "Plan" })).toBeTruthy();
  });
});
