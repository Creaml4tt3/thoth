// @vitest-environment jsdom
// Tabs (ADR-0016 rule 5, Phase 3b AC 7) in the desktop app.
import { readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Vault } from "@thoth/local-store";
import { fireEvent } from "@testing-library/react";
import { cleanup, caretAtEnd, editorBox, openApp, paragraph, screen, waitFor, within, type Harness } from "./support/render.tsx";
import { tempDirs } from "./support/node-platform.ts";
import { ALPHA, BETA, seed } from "./support/fixtures.ts";
import { initialTabs, serializeTabs } from "@thoth/app-ui/tabs/model.ts";
import { clearTabs, clearWorkspaceTabs, loadSpace, parseDesktopLayout, saveSpace, settleTabs, tabsKey } from "../src/app/tabs-store.ts";

const dirs = tempDirs();
let root: string;

beforeEach(async () => {
  localStorage.clear();
  root = await dirs.dir();
  await seed(root, { "Alpha.md": ALPHA, "Beta.md": BETA, "Gamma.md": "# Gamma\n\nThe third page.\n" });
});
afterEach(async () => {
  cleanup();
  localStorage.clear();
  await dirs.cleanup();
});

const tabs = () => [...document.querySelectorAll<HTMLElement>(".tablist [role=tab]")]; // the tab strip, not Settings' section tabs
/** The × next to the tab named `name`: a pointer affordance, not a button (a tablist owns tabs only). */
const closeButton = (name: string) => tabs().find((t) => t.textContent === name)!.parentElement!.querySelector<HTMLElement>(".tab-close")!;
const tabNames = () => tabs().map((t) => t.textContent);
const current = () => tabs().find((t) => t.getAttribute("aria-selected") === "true")?.textContent;
const row = async (name: string) => within(await screen.findByRole("tree", { name: "Pages in this Private Space" })).getByRole("treeitem", { name });

/** Opens the app and waits for the first page to open by itself. */
async function start(): Promise<Harness> {
  const app = await openApp(root);
  await waitFor(() => expect(tabNames()).toEqual(["Alpha"]));
  await editorBox();
  return app;
}

describe("opening pages in tabs", () => {
  it("the first page does not replace what was opened while the page list loaded", async () => {
    // The shell's list (after the opening's own) waits until Settings is open, as on a slow machine.
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const list = Vault.prototype.listPages;
    let calls = 0;
    const spy = vi.spyOn(Vault.prototype, "listPages").mockImplementation(async function (this: Vault) {
      if (++calls === 2) await gate;
      return list.call(this);
    });
    try {
      const app = await openApp(root);
      await app.user.click(await screen.findByRole("button", { name: "Settings" }));
      await waitFor(() => expect(current()).toBe("Settings"));
      release();
      await screen.findByRole("tree", { name: "Pages in this Private Space" });
      await new Promise((r) => setTimeout(r, 50));
      expect(current()).toBe("Settings");
    } finally {
      spy.mockRestore();
    }
  });

  it("starts with one tab holding the first page", async () => {
    await start();
    expect(current()).toBe("Alpha");
    expect(screen.getByRole("tablist", { name: "Open pages" })).toBeTruthy();
  });

  it("a click opens in the current tab", async () => {
    const app = await start();
    await app.user.click(await row("Beta"));
    await waitFor(() => expect(tabNames()).toEqual(["Beta"]));
    expect(await screen.findByRole("heading", { level: 1, name: "Beta" })).toBeTruthy();
  });

  it("Cmd/Ctrl+click opens a new tab next to the current one and shows it", async () => {
    const app = await start();
    await app.user.keyboard("{Control>}");
    await app.user.click(await row("Beta"));
    await app.user.keyboard("{/Control}");
    await waitFor(() => expect(tabNames()).toEqual(["Alpha", "Beta"]));
    expect(current()).toBe("Beta");
    await app.user.keyboard("{Meta>}");
    await app.user.click(await row("Gamma"));
    await app.user.keyboard("{/Meta}");
    await waitFor(() => expect(tabNames()).toEqual(["Alpha", "Beta", "Gamma"]));
    expect(current()).toBe("Gamma");
  });

  it("middle-click opens a new tab", async () => {
    const app = await start();
    fireEvent(await row("Beta"), new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }));
    await waitFor(() => expect(tabNames()).toEqual(["Alpha", "Beta"]));
    expect(current()).toBe("Beta");
    expect(app.root).toBe(root);
  });

  it("Cmd/Ctrl+Enter on a focused page opens a new tab, and plain Enter opens in the current one", async () => {
    const app = await start();
    (await row("Beta")).focus();
    await app.user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(tabNames()).toEqual(["Alpha", "Beta"]));
    (await row("Gamma")).focus();
    await app.user.keyboard("{Enter}");
    await waitFor(() => expect(tabNames()).toEqual(["Alpha", "Gamma"]));
    expect(current()).toBe("Gamma");
  });

  it("Settings opens as a tab, once, and closing it goes back to the page", async () => {
    const app = await start();
    await app.user.click(screen.getByRole("button", { name: "Settings" }));
    await waitFor(() => expect(tabNames()).toEqual(["Alpha", "Settings"]));
    expect(current()).toBe("Settings");
    expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeTruthy();
    await app.user.click(screen.getByRole("button", { name: "Settings" }));
    expect(tabNames()).toEqual(["Alpha", "Settings"]);
    await app.user.click(closeButton("Settings"));
    await waitFor(() => expect(tabNames()).toEqual(["Alpha"]));
    expect(current()).toBe("Alpha");
  });
});

describe("tab keys", () => {
  async function three() {
    const app = await start();
    for (const name of ["Beta", "Gamma"]) {
      await app.user.keyboard("{Control>}");
      await app.user.click(await row(name));
      await app.user.keyboard("{/Control}");
    }
    await waitFor(() => expect(tabNames()).toEqual(["Alpha", "Beta", "Gamma"]));
    return app;
  }

  it("Cmd/Ctrl+T opens an empty tab and Cmd/Ctrl+W closes the current one", async () => {
    const app = await start();
    await app.user.keyboard("{Control>}t{/Control}");
    await waitFor(() => expect(tabNames()).toEqual(["Alpha", "New tab"]));
    expect(current()).toBe("New tab");
    expect(screen.getByTestId("home")).toBeTruthy(); // recent pages and favorites (ADR-0029)
    await app.user.keyboard("{Control>}w{/Control}");
    await waitFor(() => expect(tabNames()).toEqual(["Alpha"]));
    expect(current()).toBe("Alpha");
  });

  it("Ctrl+Tab and Ctrl+Shift+Tab switch tabs, going round", async () => {
    const app = await three();
    expect(current()).toBe("Gamma");
    await app.user.keyboard("{Control>}{Tab}{/Control}");
    await waitFor(() => expect(current()).toBe("Alpha"));
    await app.user.keyboard("{Control>}{Shift>}{Tab}{/Shift}{/Control}");
    await waitFor(() => expect(current()).toBe("Gamma"));
    await app.user.keyboard("{Control>}{Shift>}{Tab}{/Shift}{/Control}");
    await waitFor(() => expect(current()).toBe("Beta"));
  });

  it("Cmd/Ctrl+1–9 jump to a tab; 9 is the last", async () => {
    const app = await three();
    await app.user.keyboard("{Control>}1{/Control}");
    await waitFor(() => expect(current()).toBe("Alpha"));
    await app.user.keyboard("{Control>}2{/Control}");
    await waitFor(() => expect(current()).toBe("Beta"));
    await app.user.keyboard("{Control>}9{/Control}");
    await waitFor(() => expect(current()).toBe("Gamma"));
    await app.user.keyboard("{Control>}7{/Control}"); // there is no seventh tab
    expect(current()).toBe("Gamma");
  });

  it("closing the last tab leaves one empty tab and does not open a page by itself", async () => {
    const app = await start();
    await app.user.keyboard("{Control>}w{/Control}");
    await waitFor(() => expect(tabNames()).toEqual(["New tab"]));
    await new Promise((r) => setTimeout(r, 50));
    expect(tabNames()).toEqual(["New tab"]);
    expect(screen.getByTestId("home")).toBeTruthy();
  });

  it("does not switch tabs behind an open dialog", async () => {
    const app = await three();
    await app.user.keyboard("{Control>}k{/Control}");
    await screen.findByRole("dialog", { name: "Search" });
    await app.user.keyboard("{Control>}1{/Control}");
    expect(current()).toBe("Gamma");
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await app.user.keyboard("{Control>}1{/Control}");
    await waitFor(() => expect(current()).toBe("Alpha"));
  });
});

describe("accessibility", () => {
  it("is a tablist of tabs with one panel, labelled by the current tab", async () => {
    const app = await start();
    await app.user.keyboard("{Control>}t{/Control}");
    await waitFor(() => expect(tabs()).toHaveLength(2));
    const [alpha, fresh] = tabs() as [HTMLElement, HTMLElement];
    expect(alpha.getAttribute("aria-selected")).toBe("false");
    expect(fresh.getAttribute("aria-selected")).toBe("true");
    const panel = screen.getByRole("tabpanel");
    expect(panel.getAttribute("aria-labelledby")).toBe(fresh.id);
    expect(fresh.getAttribute("aria-controls")).toBe(panel.id);
    expect(within(screen.getByRole("tablist")).queryAllByRole("tab")).toHaveLength(2);
  });

  it("keeps one tab in the Tab order, moves focus with the arrow keys and opens a tab with Enter", async () => {
    const app = await start();
    for (const name of ["Beta", "Gamma"]) {
      await app.user.keyboard("{Control>}");
      await app.user.click(await row(name));
      await app.user.keyboard("{/Control}");
    }
    await waitFor(() => expect(tabs()).toHaveLength(3));
    expect(tabs().map((t) => t.tabIndex)).toEqual([-1, -1, 0]);
    tabs()[2]!.focus();
    await app.user.keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(tabs()[1]);
    expect(tabs().map((t) => t.tabIndex)).toEqual([-1, 0, -1]);
    expect(current()).toBe("Gamma"); // arrows move focus; they do not open the tab
    await app.user.keyboard("{Home}");
    expect(document.activeElement).toBe(tabs()[0]);
    await app.user.keyboard("{End}");
    expect(document.activeElement).toBe(tabs()[2]);
    await app.user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(tabs()[0]); // wraps
    await app.user.keyboard("{Enter}");
    await waitFor(() => expect(current()).toBe("Alpha"));
  });

  it("Delete closes the tab that has focus, and focus lands on a tab that is still there", async () => {
    const app = await start();
    await app.user.keyboard("{Control>}");
    await app.user.click(await row("Beta"));
    await app.user.keyboard("{/Control}");
    await waitFor(() => expect(tabs()).toHaveLength(2));
    tabs()[0]!.focus();
    await app.user.keyboard("{Delete}");
    await waitFor(() => expect(tabNames()).toEqual(["Beta"]));
    await waitFor(() => expect(document.activeElement).toBe(tabs()[0]));
  });

  it("closes the current tab with its close button", async () => {
    const app = await start();
    await app.user.keyboard("{Control>}");
    await app.user.click(await row("Beta"));
    await app.user.keyboard("{/Control}");
    await waitFor(() => expect(current()).toBe("Beta"));
    expect(closeButton("Beta").getAttribute("aria-hidden")).toBe("true");
    await app.user.click(closeButton("Beta"));
    await waitFor(() => expect(tabNames()).toEqual(["Alpha"]));
  });

  it("a click at the end of a tab that is not current opens it and never closes it: its hidden close button takes no pointer (spec 5.3)", async () => {
    // The real tab bar styles (jsdom matches no :hover, so this is a tab with no pointer over it).
    const sheet = document.createElement("style");
    sheet.textContent = readFileSync(join(import.meta.dirname, "../../../packages/app-ui/src/shell.css"), "utf8");
    document.head.append(sheet);
    try {
      const app = await start();
      await app.user.keyboard("{Control>}");
      await app.user.click(await row("Beta"));
      await app.user.keyboard("{/Control}");
      await waitFor(() => expect(current()).toBe("Beta"));
      expect(getComputedStyle(closeButton("Alpha")).pointerEvents).toBe("none");
      expect(getComputedStyle(closeButton("Alpha")).opacity).toBe("0");
      expect(getComputedStyle(closeButton("Beta")).pointerEvents).toBe("auto"); // the current tab's is there to use
      // Like a browser, user-event will not press what takes no pointer: the press at the tab's end lands on the tab.
      await expect(app.user.click(closeButton("Alpha"))).rejects.toThrow(/pointer-events/);
      expect(tabNames()).toEqual(["Alpha", "Beta"]);
      await app.user.click(tabs()[0]!);
      await waitFor(() => expect(current()).toBe("Alpha"));
      expect(tabNames()).toEqual(["Alpha", "Beta"]);
      expect(getComputedStyle(closeButton("Alpha")).pointerEvents).toBe("auto");
      expect(getComputedStyle(closeButton("Beta")).pointerEvents).toBe("none");
    } finally {
      sheet.remove();
    }
  });

  it("a tap that began on a tab's name opens it, even when its click lands on the close button the tap's hover showed", async () => {
    const app = await start();
    await app.user.keyboard("{Control>}");
    await app.user.click(await row("Beta"));
    await app.user.keyboard("{/Control}");
    await waitFor(() => expect(current()).toBe("Beta"));
    // Chromium on a touch screen: the press is on the name, then the click goes to what the hover just showed.
    fireEvent.pointerDown(tabs()[0]!, { pointerType: "touch", button: 0 });
    fireEvent.click(closeButton("Alpha"));
    await waitFor(() => expect(current()).toBe("Alpha"));
    expect(tabNames()).toEqual(["Alpha", "Beta"]);
    // A press on the close button itself still closes.
    await app.user.click(closeButton("Alpha"));
    await waitFor(() => expect(tabNames()).toEqual(["Beta"]));
  });

  it("a pinned tab has no close button, even when current, and Cmd/Ctrl+W leaves it open with a note", async () => {
    const app = await start();
    fireEvent.contextMenu(tabs()[0]!, { clientX: 10, clientY: 10 });
    await app.user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: /^Pin tab/ }));
    await waitFor(() => expect(tabNames()).toEqual([""])); // a pinned tab shows its initials, drawn by CSS
    const pinned = screen.getByRole("tab", { name: "Alpha, pinned" });
    expect(pinned.getAttribute("aria-selected")).toBe("true");
    expect(pinned.parentElement!.querySelector(".tab-close")).toBeNull();
    await app.user.keyboard("{Control>}w{/Control}");
    expect((await screen.findByText("Pinned tab: unpin it to close it", { selector: ".tab-note" })).getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByRole("tab", { name: "Alpha, pinned" })).toBeTruthy();
  });

  it("closes a tab with a middle-click", async () => {
    const app = await start();
    await app.user.keyboard("{Control>}t{/Control}");
    await waitFor(() => expect(tabs()).toHaveLength(2));
    fireEvent(tabs()[0]!, new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }));
    await waitFor(() => expect(tabNames()).toEqual(["New tab"]));
  });
});

describe("edits are never lost when tabs change", () => {
  async function editAlpha(app: Harness) {
    const box = await editorBox();
    await waitFor(() => expect(box.textContent).toContain("First paragraph stays exactly."));
    box.focus();
    caretAtEnd(paragraph(box, "First paragraph stays exactly."));
    await app.user.keyboard(" Typed in the tab.");
    return box;
  }

  it("switching to another tab writes the edit first", async () => {
    const app = await start();
    await app.user.keyboard("{Control>}");
    await app.user.click(await row("Beta"));
    await app.user.keyboard("{/Control}");
    await waitFor(() => expect(current()).toBe("Beta"));
    await app.user.keyboard("{Control>}1{/Control}");
    await waitFor(() => expect(current()).toBe("Alpha"));
    await editAlpha(app);
    expect(await app.read("Alpha.md")).not.toContain("Typed in the tab.");
    await app.user.keyboard("{Control>}2{/Control}");
    await waitFor(() => expect(current()).toBe("Beta"));
    expect(await app.read("Alpha.md")).toContain("First paragraph stays exactly. Typed in the tab.");
    // And it is still there when the tab is opened again.
    await app.user.keyboard("{Control>}1{/Control}");
    await waitFor(() => expect(current()).toBe("Alpha"));
    expect((await editorBox()).textContent).toContain("Typed in the tab.");
  });

  it("closing the current tab writes the edit first", async () => {
    const app = await start();
    await app.user.keyboard("{Control>}t{/Control}");
    await waitFor(() => expect(current()).toBe("New tab"));
    await app.user.keyboard("{Control>}1{/Control}");
    await waitFor(() => expect(current()).toBe("Alpha"));
    await editAlpha(app);
    await app.user.keyboard("{Control>}w{/Control}");
    await waitFor(() => expect(tabNames()).toEqual(["New tab"]));
    expect(await app.read("Alpha.md")).toContain("Typed in the tab.");
  });

  it("opening a page in the same tab writes the edit first", async () => {
    const app = await start();
    await editAlpha(app);
    await app.user.click(await row("Beta"));
    await waitFor(() => expect(tabNames()).toEqual(["Beta"]));
    expect(await app.read("Alpha.md")).toContain("Typed in the tab.");
  });

  it("stays on the tab when a conflict needs the user, and keeps the edit on screen", async () => {
    const app = await start();
    const box = await editAlpha(app);
    await app.external("Alpha.md", ALPHA.replace("First paragraph stays exactly.", "Rewritten elsewhere."));
    await app.user.keyboard("{Control>}t{/Control}");
    await screen.findByRole("dialog", { name: /changed on disk/i });
    expect(tabNames()).toEqual(["Alpha"]);
    expect(box.textContent).toContain("Typed in the tab.");
    expect(await app.read("Alpha.md")).toContain("Rewritten elsewhere.");
  });
});

describe("reordering tabs (ADR-0019)", () => {
  async function three() {
    const app = await start();
    for (const name of ["Beta", "Gamma"]) {
      await app.user.keyboard("{Control>}");
      await app.user.click(await row(name));
      await app.user.keyboard("{/Control}");
    }
    await waitFor(() => expect(tabNames()).toEqual(["Alpha", "Beta", "Gamma"]));
    return app;
  }

  it("Alt+Shift+Left on the focused tab moves it, keeps the same page current, and the order is saved", async () => {
    const app = await three();
    tabs()[2]!.focus();
    await app.user.keyboard("{Alt>}{Shift>}{ArrowLeft}{/Shift}{/Alt}");
    await waitFor(() => expect(tabNames()).toEqual(["Alpha", "Gamma", "Beta"]));
    expect(current()).toBe("Gamma");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Gamma" })));
    await waitFor(() => expect(JSON.parse(localStorage.getItem(tabsKey(root))!).panes[0].tabs).toEqual([{ k: "page", path: "Alpha.md" }, { k: "page", path: "Gamma.md" }, { k: "page", path: "Beta.md" }]));
    expect(await app.read("Alpha.md")).toBe(ALPHA); // moving a tab writes nothing
  });

  it("the palette's Move tab left and right move the current tab", async () => {
    const app = await three();
    await app.user.keyboard("{Control>}k{/Control}");
    await app.user.keyboard("> move tab left");
    await app.user.keyboard("{Enter}");
    await waitFor(() => expect(tabNames()).toEqual(["Alpha", "Gamma", "Beta"]));
    await app.user.keyboard("{Control>}k{/Control}");
    await app.user.keyboard("> move tab");
    const options = within(await screen.findByRole("dialog", { name: "Search" })).getAllByRole("option").map((o) => o.textContent ?? "");
    expect(options.some((o) => o.startsWith("Move tab left"))).toBe(true);
    expect(options.some((o) => o.startsWith("Move tab right"))).toBe(true);
    expect(options.some((o) => o.startsWith("Move tab to new window"))).toBe(false); // no second window on this platform
  });

  it("comes back in the order it was left in", async () => {
    localStorage.setItem(tabsKey(root), serializeTabs(initialTabs([{ kind: "page", path: "Gamma.md" }, { kind: "page", path: "Alpha.md" }, { kind: "page", path: "Beta.md" }], 1)));
    await openApp(root);
    await waitFor(() => expect(tabNames()).toEqual(["Gamma", "Alpha", "Beta"]));
    expect(current()).toBe("Alpha");
  });
});

describe("restoring tabs on restart", () => {
  it("brings the tabs back for this Private Space, with the one that was current", async () => {
    localStorage.setItem(
      tabsKey(root),
      serializeTabs(initialTabs([{ kind: "page", path: "Beta.md" }, { kind: "settings" }, { kind: "page", path: "Gamma.md" }], 2)),
    );
    await openApp(root);
    await waitFor(() => expect(tabNames()).toEqual(["Beta", "Settings", "Gamma"]));
    expect(current()).toBe("Gamma");
    expect(await screen.findByRole("heading", { level: 1, name: "Gamma" })).toBeTruthy();
  });

  it("saves the tabs under the vault's own key, as the user changes them", async () => {
    const app = await start();
    await app.user.keyboard("{Control>}");
    await app.user.click(await row("Beta"));
    await app.user.keyboard("{/Control}");
    await waitFor(() => expect(JSON.parse(localStorage.getItem(tabsKey(root)) ?? "null")?.panes?.[0]?.tabs).toHaveLength(2));
    // The layout of ADR-0030: one pane, and the split ratio (no titles, no text).
    expect(JSON.parse(localStorage.getItem(tabsKey(root))!)).toEqual({ v: 2, active: 0, ratio: 0.5, panes: [{ active: 1, tabs: [{ k: "page", path: "Alpha.md" }, { k: "page", path: "Beta.md" }] }] });
    // Another Private Space has its own list.
    expect(localStorage.getItem(tabsKey(`${root}-other`))).toBeNull();
  });

  it("drops tabs whose page is gone, but keeps the page that is current", async () => {
    localStorage.setItem(
      tabsKey(root),
      serializeTabs(initialTabs([{ kind: "page", path: "Gone.md" }, { kind: "page", path: "Beta.md" }, { kind: "page", path: "AlsoGone.md" }], 1)),
    );
    await openApp(root);
    await waitFor(() => expect(tabNames()).toEqual(["Beta"]));
    expect(current()).toBe("Beta");
  });

  it("shows a clear state, not a blank page, when the current tab's page is gone", async () => {
    localStorage.setItem(tabsKey(root), serializeTabs(initialTabs([{ kind: "page", path: "Gone.md" }])));
    await openApp(root);
    expect(await screen.findByText(/Gone\.md/, { selector: "p, h1" })).toBeTruthy();
    expect(current()).toBe("Gone");
  });

  it("starts with one tab when the stored text is damaged", async () => {
    localStorage.setItem(tabsKey(root), "{not json");
    await openApp(root);
    await waitFor(() => expect(tabNames()).toEqual(["Alpha"]));
  });

  it("closes a background tab whose page was deleted while the app is open", async () => {
    const app = await start();
    await app.user.keyboard("{Control>}");
    await app.user.click(await row("Beta"));
    await app.user.keyboard("{/Control}");
    await waitFor(() => expect(tabNames()).toEqual(["Alpha", "Beta"]));
    await app.user.keyboard("{Control>}1{/Control}");
    await waitFor(() => expect(current()).toBe("Alpha"));
    await rm(join(root, "Beta.md"));
    app.platform.emit({ paths: ["Beta.md"] });
    await waitFor(() => expect(tabNames()).toEqual(["Alpha"]));
  });
});

// Owner decision O5: each space (this Private Space, each workspace) keeps its own tabs under its own key.
describe("tabs per space", () => {
  const W1 = { server: "srv_1", workspace: "ws_1" };
  const W2 = { server: "srv_1", workspace: "ws_2" };
  const entries = (key: string) => (JSON.parse(localStorage.getItem(key) ?? "null") as { panes: { tabs: unknown[] }[] } | null)?.panes.flatMap((p) => p.tabs) ?? null;

  it("an old saved layout with mixed tabs loads without losing a tab: each workspace tab goes to its workspace's list", async () => {
    const mixed = [
      { k: "page", path: "Alpha.md" },
      { k: "ws", ...W1, page: "pg_1" },
      { k: "page", path: "Beta.md" },
      { k: "ws", ...W2, page: "pg_2", pin: true },
    ];
    // Two panes, the current tab a workspace one, as 0.15 could save it.
    localStorage.setItem(tabsKey(root), JSON.stringify({ v: 2, active: 0, ratio: 0.4, panes: [{ active: 1, tabs: mixed.slice(0, 3) }, { active: 0, tabs: mixed.slice(3) }] }));
    await openApp(root);
    await waitFor(() => expect(tabNames()).toEqual(["Alpha", "Beta"]));
    expect(current()).toBe("Beta"); // the current tab left, so the one after it is current
    expect(entries(tabsKey(root))).toEqual([mixed[0], mixed[2]]);
    expect(entries(tabsKey(root, "main", W1))).toEqual([mixed[1]]);
    expect(entries(tabsKey(root, "main", W2))).toEqual([mixed[3]]); // still pinned
    // Every tab is somewhere, once.
    expect([...entries(tabsKey(root))!, ...entries(tabsKey(root, "main", W1))!, ...entries(tabsKey(root, "main", W2))!]).toHaveLength(mixed.length);
  });

  it("splitting adds to a workspace's own list, without doubling a tab it has, and never across windows", () => {
    localStorage.setItem(tabsKey(root, "main", W1), serializeTabs(initialTabs([{ kind: "workspace", ...W1, page: "pg_0" }, { kind: "workspace", ...W1, page: "pg_1" }])));
    const layout = settleTabs(root, "main", null, parseDesktopLayout(serializeTabs(initialTabs([{ kind: "workspace", ...W1, page: "pg_1" }, { kind: "workspace", ...W1, page: "pg_2" }, { kind: "settings" }])))!);
    // Settings belongs to any space and stays where it was.
    expect(layout.panes[0]!.tabs.map((t) => t.target.kind)).toEqual(["settings"]);
    expect(entries(tabsKey(root, "main", W1))).toEqual([{ k: "ws", ...W1, page: "pg_0" }, { k: "ws", ...W1, page: "pg_1" }, { k: "ws", ...W1, page: "pg_2" }]);
    expect(localStorage.getItem(tabsKey(root, "space-0000000000000001", W1))).toBeNull();
  });

  it("a workspace's tabs can be dropped in every window (sign-out), and a closed window's go with it", () => {
    const one = serializeTabs(initialTabs([{ kind: "workspace", ...W1, page: "pg_1" }]));
    const other = { server: "srv_10", workspace: "ws_1" };
    localStorage.setItem(tabsKey(root, "main", W1), one);
    localStorage.setItem(tabsKey(root, "space-0000000000000001", W1), one);
    localStorage.setItem(tabsKey(root, "main", W2), one);
    localStorage.setItem(tabsKey(root, "main", other), one);
    localStorage.setItem(tabsKey(root), one);
    clearWorkspaceTabs("srv_1", "ws_1");
    expect(localStorage.getItem(tabsKey(root, "main", W1))).toBeNull();
    expect(localStorage.getItem(tabsKey(root, "space-0000000000000001", W1))).toBeNull();
    expect(localStorage.getItem(tabsKey(root, "main", W2))).not.toBeNull();
    clearWorkspaceTabs("srv_1");
    expect(localStorage.getItem(tabsKey(root, "main", W2))).toBeNull();
    expect(localStorage.getItem(tabsKey(root, "main", other))).not.toBeNull(); // another server
    expect(localStorage.getItem(tabsKey(root))).not.toBeNull(); // the Private Space's own

    const id = "space-0000000000000002";
    localStorage.setItem(tabsKey(root, id), one);
    localStorage.setItem(tabsKey(root, id, W2), one);
    saveSpace(root, W2, id);
    expect(loadSpace(root, id)).toEqual(W2);
    clearTabs(root, id);
    expect(localStorage.getItem(tabsKey(root, id))).toBeNull();
    expect(localStorage.getItem(tabsKey(root, id, W2))).toBeNull();
    expect(loadSpace(root, id)).toBeNull();
  });
});
