// @vitest-environment jsdom
// Back to the Private Space picker (ADR-0029, amendment of 2026-10-28): the space button's menu, Alt/Option+Shift+H and
// the palette close this Private Space in this window, after writing its edits, and the picker
// lists it first. Opened again, it has its tabs. There is no Home tab: a saved one is dropped. A new tab
// shows the recent pages and favorites (ADR-0029).
import { readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, caretAtEnd, editorBox, openApp, openSettingsAt, paragraph, screen, waitFor, within, type Harness } from "./support/render.tsx";
import { createNodePlatform, tempDirs } from "./support/node-platform.ts";
import { ALPHA, BETA, seed } from "./support/fixtures.ts";
import { initialTabs, serializeTabs } from "@thoth/app-ui/tabs/model.ts";
import { tabsKey } from "../src/app/tabs-store.ts";
import { DAILY_PATH, DEFAULT_DAILY, dailyPath } from "@thoth/local-store";

const dirs = tempDirs();
let root: string;

beforeEach(async () => {
  localStorage.clear();
  root = await dirs.dir();
  await seed(root, { "Alpha.md": ALPHA, "Beta.md": BETA });
});
afterEach(async () => {
  cleanup();
  localStorage.clear();
  await dirs.cleanup();
});

const tabNames = () => screen.queryAllByRole("tab").map((t) => t.textContent);
const current = () => screen.queryAllByRole("tab").find((t) => t.getAttribute("aria-selected") === "true")?.textContent;
const row = async (name: string) => within(await screen.findByRole("tree", { name: "Pages in this Private Space" })).getByRole("treeitem", { name });
const leaf = () => root.split("/").pop()!;
const picker = () => screen.findByRole("heading", { level: 1, name: "Where to next?" });
const recentSpaces = async () => within(await screen.findByRole("region", { name: /^On this (Mac|computer)$/ })).getAllByRole("button");

async function start(): Promise<Harness> {
  const app = await openApp(root);
  await waitFor(() => expect(tabNames()).toEqual(["Alpha"]));
  return app;
}

/** Where to next? is shown, with this Private Space first on this computer, and focus on it. */
async function onPicker() {
  await picker();
  expect(screen.queryByRole("tablist")).toBeNull();
  await waitFor(async () => expect((await recentSpaces())[0]!.textContent).toContain(leaf()));
  const first = (await recentSpaces())[0]!;
  await waitFor(() => expect(document.activeElement).toBe(first));
}

/** Browse Private Spaces from the space button's menu (the tab bar's house is gone, spec 5.2). */
async function leave(app: Harness) {
  await app.user.click(within(screen.getByRole("complementary", { name: "Sidebar" })).getByRole("button", { name: /, Private Space: switch spaces$/ }));
  await app.user.click(within(await screen.findByRole("menu", { name: "Switch space" })).getByRole("menuitem", { name: /^Browse Private Spaces/ }));
}

async function editAlpha(app: Harness) {
  const box = await editorBox();
  await waitFor(() => expect(box.textContent).toContain("First paragraph stays exactly."));
  box.focus();
  caretAtEnd(paragraph(box, "First paragraph stays exactly."));
  await app.user.keyboard(" Typed before leaving.");
  return box;
}

describe("Back to Private Spaces", () => {
  it("Browse Private Spaces in the logo's menu closes this Private Space and shows Where to next?, with it first", async () => {
    // The host lists another Private Space first (opened later in another window): the one just left still leads.
    const app = await openApp(root, {}, createNodePlatform({ vault: root, recent: ["/elsewhere/Other", root] }));
    await waitFor(() => expect(tabNames()).toEqual(["Alpha"]));
    const sidebar = screen.getByRole("complementary", { name: "Sidebar" });
    await app.user.click(within(sidebar).getByRole("button", { name: /, Private Space: switch spaces$/ }));
    await app.user.click(within(await screen.findByRole("menu", { name: "Switch space" })).getByRole("menuitem", { name: /^Browse Private Spaces/ }));
    await onPicker();
    expect((await recentSpaces()).map((b) => b.querySelector("b")!.textContent)).toEqual([leaf(), "Other"]);
  });

  it("the tab bar has no house any more; the sidebar's Home shows Home in the current tab (spec 5.2)", async () => {
    const app = await start();
    expect(screen.queryByRole("button", { name: "Back to Private Spaces" })).toBeNull();
    const home = within(screen.getByRole("group", { name: "Views" })).getByRole("button", { name: "Home" });
    expect(home.getAttribute("aria-pressed")).toBe("false");
    await app.user.click(home);
    await waitFor(() => expect(tabNames()).toEqual(["New tab"]));
    expect(home.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /, Private Space: switch spaces$/ })).toBeTruthy();
  });

  it("Alt/Option+Shift+H does the same", async () => {
    const app = await start();
    await app.user.keyboard("{Alt>}{Shift>}H{/Shift}{/Alt}");
    await onPicker();
  });

  it("the palette's Back to Private Spaces does the same", async () => {
    const app = await start();
    await app.user.keyboard("{Control>}k{/Control}");
    await app.user.keyboard(">back to private");
    await app.user.keyboard("{Enter}");
    await onPicker();
  });

  it("writes the open page's edits first", async () => {
    const app = await start();
    await editAlpha(app);
    expect(await app.read("Alpha.md")).not.toContain("Typed before leaving.");
    await leave(app);
    await onPicker();
    expect(await app.read("Alpha.md")).toContain("First paragraph stays exactly. Typed before leaving.");
  });

  it("stays, and says so, when an edit cannot be saved", async () => {
    const app = await start();
    const box = await editAlpha(app);
    await app.external("Alpha.md", ALPHA.replace("First paragraph stays exactly.", "Rewritten elsewhere."));
    await leave(app);
    await screen.findByRole("dialog", { name: /changed on disk/i });
    expect(await screen.findByText(/this Private Space stays open/i)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Where to next?" })).toBeNull();
    expect(tabNames()).toEqual(["Alpha"]);
    expect(box.textContent).toContain("Typed before leaving.");
  });

  it("opens the Private Space again with its tabs as they were", async () => {
    const app = await start();
    await app.user.keyboard("{Control>}");
    await app.user.click(await row("Beta"));
    await app.user.keyboard("{/Control}");
    await waitFor(() => expect(tabNames()).toEqual(["Alpha", "Beta"]));
    await leave(app);
    await onPicker();
    await app.user.click((await recentSpaces())[0]!);
    await waitFor(() => expect(tabNames()).toEqual(["Alpha", "Beta"]));
    expect(current()).toBe("Beta");
  });
});

describe("no Home tab on the desktop", () => {
  it("a saved layout with a Home tab opens without it", async () => {
    localStorage.setItem(tabsKey(root), serializeTabs(initialTabs([{ kind: "page", path: "Beta.md" }, { kind: "home" }], 1)));
    await openApp(root);
    await waitFor(() => expect(tabNames()).toEqual(["Beta"]));
    expect(current()).toBe("Beta");
  });

  it("a saved layout of only a Home tab opens on the first page", async () => {
    localStorage.setItem(tabsKey(root), serializeTabs(initialTabs([{ kind: "home" }])));
    await openApp(root);
    await waitFor(() => expect(tabNames()).toEqual(["Alpha"]));
  });

  it("a new tab lists the pages opened last, newest first, with their space and folder, and the favorites", async () => {
    const app = await start();
    await app.user.click(await row("Beta"));
    await waitFor(() => expect(current()).toBe("Beta"));
    await app.user.click(await screen.findByRole("button", { name: "Favorite" }));
    await app.user.keyboard("{Control>}t{/Control}");
    await waitFor(() => expect(tabNames()).toEqual(["Beta", "New tab"]));
    const view = await screen.findByTestId("home");
    expect(within(view).getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening)$/ })).toBeTruthy();
    const titles = (name: string) => [...(within(view).getByRole("list", { name }).querySelectorAll(".home-row-title"))].map((el) => el.textContent);
    await waitFor(() => expect(titles("Recent")).toEqual(["Beta", "Alpha"]));
    // A page of this Private Space says no space, and no folder at the top level.
    expect(within(view).getByRole("list", { name: "Recent" }).querySelector(".home-row-meta")).toBeNull();
    await waitFor(() => expect(titles("Favorites")).toEqual(["Beta"]));
    expect(within(view).getByRole("list", { name: "Favorites" }).querySelector("time")).toBeNull(); // no time column there
    // Kept per Private Space in localStorage, by path.
    expect(localStorage.getItem(`thoth.desktop.recent.${root}`)).toContain('"path":"Beta.md"');
    await app.user.click(within(within(view).getByRole("list", { name: "Recent" })).getByRole("button", { name: /^Alpha/ }));
    await waitFor(() => expect(tabNames()).toEqual(["Beta", "Alpha"]));
  });

  it("a new tab is one column: the greeting with tonight's Moon, New page in with its cards, then Recent with when each was opened", async () => {
    const app = await start();
    await app.user.click(await row("Beta"));
    await waitFor(() => expect(current()).toBe("Beta"));
    await app.user.keyboard("{Control>}t{/Control}");
    const view = await screen.findByTestId("home");
    const tonight = view.querySelector(".home-head .home-tonight")!;
    expect(tonight.textContent).toMatch(/^(New moon|Waxing crescent|First quarter|Waxing gibbous|Full moon|Waning gibbous|Last quarter|Waning crescent) tonight$/);
    expect(tonight.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(within(view).getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening)$/ })).toBeTruthy();
    expect(within(view.querySelector<HTMLElement>(".home-head")!).getByRole("button", { name: "Timeline" })).toBeTruthy();
    // The Today card is one of New page in's cards, and still opens (or starts) today's page.
    expect(within(within(view).getByRole("group", { name: "New page in" })).getByRole("button", { name: /Start today's page|Open today's page/ })).toBeTruthy();
    // No Favorites yet: no empty Favorites part either.
    expect(within(view).queryByRole("heading", { name: "Favorites" })).toBeNull();
    // Recent: the row's name starts with its title; its time column says when it was opened today.
    const recent = await within(view).findByRole("list", { name: "Recent" });
    await waitFor(() => expect(within(recent).getAllByRole("button")).toHaveLength(2));
    const beta = within(recent).getByRole("button", { name: /^Beta/ });
    const when = beta.querySelector("time.home-time")!;
    expect(when.textContent).toMatch(/\d:\d\d/);
    expect(Date.now() - new Date(when.getAttribute("datetime")!).getTime()).toBeLessThan(60_000);
  });

  it("a new tab drops a recent page that is gone", async () => {
    const app = await start();
    await app.user.click(await row("Beta"));
    await waitFor(() => expect(current()).toBe("Beta"));
    await rm(join(root, "Alpha.md"));
    app.platform.emit({ paths: ["Alpha.md"] });
    await waitFor(async () => expect(within(await screen.findByRole("tree", { name: "Pages in this Private Space" })).queryByRole("treeitem", { name: "Alpha" })).toBeNull());
    await app.user.keyboard("{Control>}t{/Control}");
    const view = await screen.findByTestId("home");
    await waitFor(() => expect([...(within(view).getByRole("list", { name: "Recent" }).querySelectorAll(".home-row-title"))].map((el) => el.textContent)).toEqual(["Beta"]));
  });
});

describe("the Daily note switch (owner decision O3)", () => {
  /** Every file in the Private Space with its bytes. */
  async function files(dir = root, prefix = ""): Promise<Map<string, string>> {
    const all = new Map<string, string>();
    for (const entry of await readdir(join(dir, prefix), { withFileTypes: true })) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) for (const [p, text] of await files(dir, path)) all.set(p, text);
      else all.set(path, await readFile(join(dir, path), "utf8"));
    }
    return all;
  }
  const changed = (a: Map<string, string>, b: Map<string, string>) => [...new Set([...a.keys(), ...b.keys()])].filter((p) => a.get(p) !== b.get(p)).sort();
  const todayCard = (view: HTMLElement) => within(view).queryByRole("button", { name: /Start today's page|Open today's page/ });
  const dailySwitch = () => screen.getByRole("switch", { name: "Daily note" }) as HTMLInputElement;
  const storedOn = async () => (JSON.parse(await readFile(join(root, DAILY_PATH), "utf8")) as { on?: boolean }).on;
  async function paletteHasToday(app: Harness): Promise<boolean> {
    await app.user.keyboard("{Control>}k{/Control}");
    const palette = await screen.findByRole("dialog", { name: "Search" });
    await app.user.keyboard("> today's page");
    const found = within(palette).queryByRole("option", { name: /^Open today's page/ }) !== null;
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Search" })).toBeNull());
    return found;
  }

  it("is on by default; off hides the Today card, Alt+Shift+T and the palette item, greys the rows and writes only daily.json", async () => {
    const today = dailyPath(DEFAULT_DAILY, new Date());
    await seed(root, { [today]: "# My day\n\n- kept\n", "Templates/Daily.md": "# {{date}}\n" });
    const app = await start();
    await openSettingsAt(app, "Today");
    const region = await screen.findByRole("tabpanel", { name: "Today" });
    await waitFor(() => expect(dailySwitch().matches(":disabled")).toBe(false));
    expect(dailySwitch().checked).toBe(true);
    expect(region.textContent).toContain("Home's Today card and Alt+Shift+T open today's page.");
    const folder = region.querySelector<HTMLInputElement>('input[name="folder"]')!;
    expect(folder.disabled).toBe(false);

    const before = await files();
    await app.user.click(dailySwitch());
    await waitFor(async () => expect(await storedOn()).toBe(false));
    await waitFor(() => expect(dailySwitch().checked).toBe(false));
    for (const name of ["folder", "pattern", "template"]) expect(region.querySelector<HTMLInputElement>(`input[name="${name}"]`)!.disabled).toBe(true);
    expect(within(region).getByRole("button", { name: "Save" }).matches(":disabled")).toBe(true);
    const off = await files();
    // No page made, moved, changed or removed: the switch writes its own record only.
    expect(changed(before, off)).toEqual([DAILY_PATH]);
    expect(off.get(today)).toBe("# My day\n\n- kept\n");

    await app.user.keyboard("{Control>}t{/Control}");
    const view = await screen.findByTestId("home");
    await waitFor(() => expect(todayCard(view)).toBeNull());
    const tabsBefore = tabNames();
    await app.user.keyboard("{Alt>}{Shift>}T{/Shift}{/Alt}");
    expect(tabNames()).toEqual(tabsBefore);
    expect(await paletteHasToday(app)).toBe(false);

    // On again: everything is back, and Alt+Shift+T opens the page as it was.
    await app.user.click(within(document.querySelector<HTMLElement>(".tablist")!).getByRole("tab", { name: "Settings" }));
    await waitFor(() => expect(dailySwitch().checked).toBe(false));
    await app.user.click(dailySwitch());
    await waitFor(async () => expect(await storedOn()).toBe(true));
    expect(changed(off, await files())).toEqual([DAILY_PATH]);
    await waitFor(() => expect(screen.getByRole("tabpanel", { name: "Today" }).querySelector<HTMLInputElement>('input[name="folder"]')!.disabled).toBe(false));
    expect(await paletteHasToday(app)).toBe(true);
    await app.user.keyboard("{Control>}t{/Control}");
    await waitFor(() => expect(todayCard(screen.getByTestId("home"))).not.toBeNull());
    await app.user.keyboard("{Alt>}{Shift>}T{/Shift}{/Alt}");
    await waitFor(() => expect(current()).toBe(today.split("/").pop()!.replace(/\.md$/, "")));
    expect(await readFile(join(root, today), "utf8")).toBe("# My day\n\n- kept\n");
  });

  it("a daily.json without `on` (made before 0.15.0) keeps the Today card", async () => {
    await seed(root, { [DAILY_PATH]: JSON.stringify({ version: 1, folder: "Journal", pattern: "YYYY-MM-DD", template: null }) });
    const app = await start();
    await app.user.keyboard("{Control>}t{/Control}");
    await waitFor(() => expect(todayCard(screen.getByTestId("home"))).not.toBeNull());
    await openSettingsAt(app, "Today");
    await screen.findByRole("tabpanel", { name: "Today" });
    await waitFor(() => expect(dailySwitch().checked).toBe(true));
  });
});
