// @vitest-environment jsdom
// Home's "New page in [place]" (spec 5.5, owner 2026-12-08): Blank, Today's page and two templates as cards, and All
// templates…. A card makes the page the tree's usual way and a template fills it once the name is set; one click makes
// one page, a double click too. The place is this Private Space or a connected workspace the person can write to: a
// workspace says who will see the page before anything is made, and offers Blank only (ADR-0060). Using a template says
// so in a toast whose Undo puts back that page only.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { axeViolations } from "../../../tests/helpers/axe.ts";
import { FakeServers, type FakeServerConfig, type FakeWorkspace } from "../../../tests/helpers/fake-servers.ts";
import { cleanup, openApp, screen, waitFor, within, type Harness } from "./support/render.tsx";
import { createNodePlatform, tempDirs } from "./support/node-platform.ts";
import { ALPHA, seed } from "./support/fixtures.ts";

const dirs = tempDirs();
let root: string;

beforeEach(async () => {
  localStorage.clear();
  root = await dirs.dir();
  await seed(root, { "Alpha.md": ALPHA, "Templates/Retro.md": "# Retro\n\n## Went well\n" });
});
afterEach(async () => {
  cleanup();
  localStorage.clear();
  await dirs.cleanup();
});

const LOCAL: FakeServerConfig = { url: "http://127.0.0.1:8080", name: "Team server", tokens: ["thoth_pat_good"], account: { id: "usr_me", displayName: "Ada", email: "ada@example.com" } };

async function start(setup?: (servers: FakeServers) => void): Promise<{ app: Harness; servers: FakeServers }> {
  const servers = new FakeServers();
  setup?.(servers);
  const app = await openApp(root, {}, createNodePlatform({ vault: root, servers }));
  await screen.findByRole("tree", { name: "Pages in this Private Space" });
  // The servers' workspaces are listed (the sidebar has them), so Home's place menu has them too.
  if (setup) await within(await screen.findByRole("tree", { name: "Workspaces on Team server" })).findByRole("treeitem", { name: /^Design/ });
  return { app, servers };
}

/** A new tab: Home, with its New page in cards. */
async function home(app: Harness) {
  await app.user.keyboard("{Control>}t{/Control}");
  const view = await screen.findByTestId("home");
  const cards = await within(view).findByRole("group", { name: "New page in" });
  return { view, cards };
}

/** The name typed into the tree's rename field that a new page opens with. */
async function name(app: Harness, title: string) {
  const field = await screen.findByRole("textbox", { name: "Rename Untitled" });
  await app.user.clear(field);
  await app.user.keyboard(`${title}{Enter}`);
  await waitFor(() => expect(screen.queryByRole("textbox", { name: /^Rename/ })).toBeNull());
}

const exists = (app: Harness, path: string) => app.read(path).then(() => true, () => false);
const toastOf = (text: RegExp) => [...document.querySelectorAll<HTMLElement>(".toast")].find((el) => text.test(el.textContent ?? ""));

describe("Home's New page in, in this Private Space", () => {
  it("offers Blank, Today's page and the first two templates with what each is for, and All templates…", async () => {
    const { app } = await start();
    const { view, cards } = await home(app);
    expect(within(view).getByRole("button", { name: /Private Space$/ }).getAttribute("aria-haspopup")).toBe("menu");
    const names = within(cards).getAllByRole("button").map((b) => b.querySelector(".home-card-name")?.textContent);
    // The person's own template first, then Thoth's first starter.
    expect(names).toEqual(["Blank page", expect.stringMatching(/today's page$/), "Retro", "Meeting notes"]);
    expect(within(cards).getByRole("button", { name: /^Retro/ }).textContent).toContain("One of your templates.");
    expect(within(cards).getByRole("button", { name: /^Meeting notes/ }).textContent).toContain("Walk out of every meeting knowing who does what by when.");
    // The line is cut at two lines: the card (hovered or focused) shows it in full when it is.
    const meeting = within(cards).getByRole("button", { name: /^Meeting notes/ });
    expect(meeting.dataset["tip"]).toBe("Walk out of every meeting knowing who does what by when.");
    expect(meeting.dataset["tipFit"]).toBe("");
    expect(within(view).getByRole("button", { name: "All templates…" }).getAttribute("aria-haspopup")).toBe("dialog");
    expect(within(view).queryByRole("status")).toBeNull(); // nobody else sees a Private Space page
    expect(await axeViolations(view)).toEqual([]);
  });

  it("Blank makes the page as New page does: Untitled, in the tree's rename", async () => {
    const { app } = await start();
    const { cards } = await home(app);
    await app.user.click(within(cards).getByRole("button", { name: /^Blank page/ }));
    await name(app, "Notes");
    await waitFor(async () => expect(await app.read("Notes.md")).toMatch(/# Notes\n$/));
    await waitFor(() => expect(screen.getByRole("tab", { selected: true }).textContent).toBe("Notes"));
  });

  it("a template card makes one page on a double click, and fills it from the template once the name is set", async () => {
    const { app } = await start();
    const { cards } = await home(app);
    await app.user.dblClick(within(cards).getByRole("button", { name: /^Meeting notes/ }));
    await name(app, "Kickoff");
    await waitFor(async () => expect(await app.read("Kickoff.md")).toContain("## Agenda"));
    expect(await app.read("Kickoff.md")).toContain("# Kickoff\n");
    expect(await exists(app, "Untitled.md")).toBe(false);
    expect(await exists(app, "Untitled 2.md")).toBe(false);
    // What it did is a toast, with Undo.
    await waitFor(() => expect(toastOf(/^Started from Meeting notes\./)).toBeDefined());
  });

  it("a double click on Blank makes one page too", async () => {
    const { app } = await start();
    const { cards } = await home(app);
    await app.user.dblClick(within(cards).getByRole("button", { name: /^Blank page/ }));
    await screen.findByRole("textbox", { name: "Rename Untitled" });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await exists(app, "Untitled.md")).toBe(true);
    expect(await exists(app, "Untitled 2.md")).toBe(false);
  });

  it("All templates… opens the picker, and Escape there makes nothing", async () => {
    const { app } = await start();
    const { view } = await home(app);
    await app.user.click(within(view).getByRole("button", { name: "All templates…" }));
    await screen.findByRole("dialog", { name: "Choose a template" });
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Choose a template" })).toBeNull());
    expect(await exists(app, "Untitled.md")).toBe(false);
  });

  it("Undo in a template's toast puts back that page only", async () => {
    const { app } = await start();
    let { cards } = await home(app);
    await app.user.click(within(cards).getByRole("button", { name: /^Meeting notes/ }));
    await name(app, "First");
    await waitFor(async () => expect(await app.read("First.md")).toContain("## Agenda"));
    ({ cards } = await home(app));
    await app.user.click(within(cards).getByRole("button", { name: /^Retro/ }));
    await name(app, "Second");
    await waitFor(async () => expect(await app.read("Second.md")).toContain("## Went well"));
    const second = await app.read("Second.md");

    await waitFor(() => expect(toastOf(/^Started from Meeting notes\./)).toBeDefined());
    await app.user.click(within(toastOf(/^Started from Meeting notes\./)!).getByRole("button", { name: "Undo" }));
    await waitFor(async () => expect(await app.read("First.md")).not.toContain("## Agenda"));
    expect(await app.read("First.md")).toMatch(/# First\n$/);
    expect(await app.read("Second.md")).toBe(second);
    await waitFor(() => expect(toastOf(/^The page is back as it was\./)).toBeDefined());
  }, 20_000);
});

describe("Home's New page in, in a workspace", () => {
  let ws: FakeWorkspace;
  const withWorkspaces = (s: FakeServers) => {
    const id = s.connect(LOCAL);
    ws = s.addWorkspace(id, {
      name: "Design",
      role: "editor",
      members: [
        { userId: "usr_me", displayName: "Ada", role: "editor" },
        { userId: "usr_b", displayName: "Bo", role: "owner" },
        { userId: "usr_c", displayName: "Cy", role: "viewer" },
      ],
    });
    s.addWorkspace(id, { name: "Read only", role: "viewer" });
  };

  /** Chooses `place` in the place button's menu. */
  async function choose(app: Harness, view: HTMLElement, place: RegExp) {
    await app.user.click(within(view).getByRole("button", { name: /Private Space$|Team server$/ }));
    const menu = await screen.findByRole("menu", { name: "New page in" });
    await app.user.click(within(menu).getByRole("menuitemradio", { name: place }));
  }

  it("lists this Private Space and the connected workspaces, a read-only one disabled with why", async () => {
    const { app } = await start(withWorkspaces);
    const { view } = await home(app);
    await app.user.click(within(view).getByRole("button", { name: /Private Space$/ }));
    const menu = await screen.findByRole("menu", { name: "New page in" });
    const items = within(menu).getAllByRole("menuitemradio");
    expect(items.map((i) => i.textContent)).toEqual([expect.stringContaining("this Private Space"), "Design 3 people", "Read only You can only read this workspace"]);
    expect(items[0]!.getAttribute("aria-checked")).toBe("true");
    expect(items[2]!.matches(":disabled")).toBe(true);
    await app.user.keyboard("{Escape}");
  });

  it("says who will see the page before anything is made, offers Blank only, and makes one page there on a double click", async () => {
    const { app, servers } = await start(withWorkspaces);
    const { view, cards } = await home(app);
    const before = servers.calls.filter((c) => c.method === "PUT").length;
    await choose(app, view, /^Design/);
    expect(within(view).getByRole("status").textContent).toBe("Shared in Design on Team server. 3 people can see this page.");
    expect(within(view).getByRole("button", { name: /^Design.*Team server$/ })).toBeTruthy();
    expect(within(cards).getAllByRole("button").map((b) => b.querySelector(".home-card-name")?.textContent)).toEqual(["Blank page"]);
    expect(within(view).queryByRole("button", { name: "All templates…" })).toBeNull();
    expect(within(view).getByText("Templates in workspaces are coming. Start blank for now.")).toBeTruthy();
    // Choosing a place made nothing.
    expect(servers.calls.filter((c) => c.method === "PUT")).toHaveLength(before);
    expect(await axeViolations(view)).toEqual([]);

    await app.user.dblClick(within(cards).getByRole("button", { name: /^Blank page/ }));
    await waitFor(() => expect(screen.getByRole("navigation", { name: "Breadcrumb" }).textContent).toContain("Workspace · Design"));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(servers.calls.filter((c) => c.method === "PUT")).toHaveLength(before + 1);
    expect([...ws.pages.values()].map((p) => p.title)).toEqual(["Untitled"]);
    // Nothing was made in the Private Space.
    expect(await exists(app, "Untitled.md")).toBe(false);
  });

  it("says why when the workspace page can't be made, and makes nothing", async () => {
    const { app } = await start((s) => {
      const id = s.connect({ ...LOCAL, limits: { maxPagesPerWorkspace: 0 } });
      ws = s.addWorkspace(id, { name: "Design", role: "editor" });
    });
    const { view, cards } = await home(app);
    await choose(app, view, /^Design/);
    await app.user.click(within(cards).getByRole("button", { name: /^Blank page/ }));
    expect((await within(view).findByRole("alert")).textContent).toMatch(/^Could not make the page: .*limited to 0 pages/);
    expect(ws.pages.size).toBe(0);
  });
});
