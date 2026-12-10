// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildTree } from "../src/features/shell/tree.ts";
import { displayPath } from "../src/features/settings/path.ts";
import { createUnavailablePlatform, selectPlatform } from "../src/platform/select.ts";
import { cleanup, editorBox, openApp, pastGuard, screen, waitFor, within, openSettingsAt } from "./support/render.tsx";
import { createNodePlatform, tempDirs } from "./support/node-platform.ts";
import { ALPHA, BETA, seed } from "./support/fixtures.ts";
import { WELCOME_RECORD } from "../src/features/onboarding/welcome.ts";
import { loadLastSpace, saveLastSpace } from "../src/app/last-space.ts";
import { axeViolations } from "../../../tests/helpers/axe.ts";

const tauriPlatform = createNodePlatform();
vi.mock("../src/platform/load-tauri.ts", () => ({ loadTauriPlatform: async () => tauriPlatform }));

const dirs = tempDirs();
let root: string;

beforeEach(async () => {
  root = await dirs.dir();
  await seed(root, { "Alpha.md": ALPHA, "Beta.md": BETA });
});
afterEach(async () => {
  cleanup();
  saveLastSpace(null);
  await dirs.cleanup();
});

describe("onboarding", () => {
  it("reopens the Private Space open when the app quit; Back to Private Spaces makes the next launch show the picker", async () => {
    const { App } = await import("../src/app/App.tsx");
    const { render } = await import("@testing-library/react");
    const { userEvent } = await import("@testing-library/user-event");
    const user = userEvent.setup();
    const first = render(<App platform={createNodePlatform({ vault: root })} />);
    await user.click(await screen.findByRole("button", { name: /open a folder you already use/i }));
    await screen.findByRole("tree");
    first.unmount();

    // Launch again: straight into it, no picker.
    const second = render(<App platform={createNodePlatform({ vault: root })} />);
    expect(await screen.findByRole("tree")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /open a folder you already use/i })).toBeNull();
    await user.keyboard("{Alt>}{Shift>}H{/Shift}{/Alt}");
    await screen.findByRole("button", { name: "Open a folder" });
    second.unmount();

    // Left on purpose: the next launch shows the picker.
    render(<App platform={createNodePlatform({ vault: root })} />);
    expect(await screen.findByRole("button", { name: /open a folder you already use/i })).toBeTruthy();
  });

  it("a last Private Space that can't be opened shows the picker with why, and is forgotten", async () => {
    saveLastSpace(`${root}/gone`);
    const platform = createNodePlatform({ vault: root });
    // As the host answers for a folder that was deleted or is on a drive that is not plugged in.
    platform.openVault = async () => {
      throw new Error("The folder could not be found");
    };
    const { App } = await import("../src/app/App.tsx");
    const { render } = await import("@testing-library/react");
    render(<App platform={platform} />);
    expect((await screen.findByRole("alert")).textContent).toContain("could not be found");
    // Where to next?, the folder that is gone first: it may be back once the drive is.
    expect(screen.getByRole("button", { name: "Open a folder" })).toBeTruthy();
    expect(screen.getByRole("region", { name: /^On this (Mac|computer)$/ }).textContent).toContain("gone");
    expect(loadLastSpace()).toBeNull();
  });

  it("explains the local-first promise on a first run", async () => {
    const platform = createNodePlatform({ vault: null });
    const { render } = await import("@testing-library/react");
    const { App } = await import("../src/app/App.tsx");
    render(<App platform={platform} />);
    expect(await screen.findByText(/files stay on your computer as Markdown/i)).toBeTruthy();
    // It follows the app's theme now (2026-11-16), so nothing on it forces Night.
    expect(document.querySelector('.onboarding [data-theme], .onboarding[data-theme]')).toBeNull();
    expect(screen.getByRole("button", { name: "Start a new Private Space" }).getAttribute("aria-describedby")).toBeTruthy();
  });

  it("opens the vault the picker returns, and shows an error when opening fails", async () => {
    const platform = createNodePlatform({ vault: root });
    platform.openVault = async () => {
      throw new Error("Folder is locked");
    };
    const { render } = await import("@testing-library/react");
    const { userEvent } = await import("@testing-library/user-event");
    const { App } = await import("../src/app/App.tsx");
    render(<App platform={platform} />);
    await userEvent.setup().click(await screen.findByRole("button", { name: /start a new private space/i }));
    expect((await screen.findByRole("alert")).textContent).toContain("Folder is locked");
  });

  it("offers a new Private Space and a folder you already use, both opening the picked folder in place", async () => {
    const platform = createNodePlatform({ vault: root });
    const opened: string[] = [];
    const openVault = platform.openVault.bind(platform);
    platform.openVault = async (picked) => (opened.push(picked), openVault(picked));
    const { render } = await import("@testing-library/react");
    const { userEvent } = await import("@testing-library/user-event");
    const { App } = await import("../src/app/App.tsx");
    render(<App platform={platform} />);
    expect(await screen.findByRole("button", { name: "Start a new Private Space" })).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: "Open a folder you already use" }));
    await screen.findByRole("tree", { name: "Pages in this Private Space" });
    expect(opened).toEqual([root]);
  });

  it("before opening a folder of Markdown, says what Thoth does there; Obsidian only when .obsidian is there", async () => {
    const platform = createNodePlatform({ vault: root });
    platform.folderContents = { markdown: true, obsidian: false, thoth: false };
    const { render } = await import("@testing-library/react");
    const { userEvent } = await import("@testing-library/user-event");
    const { App } = await import("../src/app/App.tsx");
    render(<App platform={platform} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Open a folder you already use" }));
    let note = await screen.findByRole("dialog", { name: "Open this folder where it is?" });
    expect(note.textContent).toContain("changes a file only when you edit it");
    expect(note.textContent).not.toContain("Obsidian");
    // Choose another folder picks again; Escape goes back to the two choices, nothing opened.
    platform.folderContents = { markdown: true, obsidian: true, thoth: false };
    await user.click(within(note).getByRole("button", { name: "Choose another folder" }));
    note = await screen.findByRole("dialog", { name: "Open this folder where it is?" });
    expect(note.textContent).toContain("Thoth never changes Obsidian's settings.");
    expect(document.activeElement).toBe(within(note).getByRole("button", { name: "Open" }));
    expect(await axeViolations(note)).toEqual([]);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(platform.connections).toHaveLength(0);
    // Open opens it.
    await user.click(screen.getByRole("button", { name: "Start a new Private Space" }));
    const open = within(await screen.findByRole("dialog")).getByRole("button", { name: "Open" });
    await pastGuard(); // a click on Open as it appears is the tail of the one on the choice
    await user.click(open);
    await screen.findByRole("tree", { name: "Pages in this Private Space" });
    expect(platform.connections.map((c) => c.root)).toEqual([root]);
  });

  it("opens a folder Thoth opened before without the note", async () => {
    const platform = createNodePlatform({ vault: root });
    platform.folderContents = { markdown: true, obsidian: true, thoth: true };
    const { render } = await import("@testing-library/react");
    const { userEvent } = await import("@testing-library/user-event");
    const { App } = await import("../src/app/App.tsx");
    render(<App platform={platform} />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Open a folder you already use" }));
    await screen.findByRole("tree", { name: "Pages in this Private Space" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("shell", () => {
  it("New page makes Untitled in the folder last clicked, opens it and starts the rename; the name is kept", async () => {
    await seed(root, { "Projects/Old.md": "# Old\n" });
    const app = await openApp(root);
    const tree = await screen.findByRole("tree");
    await app.user.click(within(tree).getByRole("treeitem", { name: "Projects" }));
    expect(within(tree).getByRole("treeitem", { name: "Projects" }).hasAttribute("data-target")).toBe(true);
    await app.user.click(screen.getByRole("button", { name: "New page" }));
    const field = await screen.findByRole("textbox", { name: "Rename Untitled" });
    await waitFor(() => expect(document.activeElement).toBe(field));
    await waitFor(async () => expect(await app.read("Projects/Untitled.md")).toMatch(/^---\nthoth_id: .+\n---\n# Untitled\n$/));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Untitled" })).toBeTruthy());
    await app.user.keyboard("Plan{Enter}");
    await waitFor(async () => expect(await app.read("Projects/Plan.md")).toMatch(/# Plan\n$/));
    // The tree refreshes after the file is renamed: under load, a moment later.
    expect(await within(screen.getByRole("tree")).findByRole("treeitem", { name: "Plan" })).toBeTruthy();
  });

  it("New page never overwrites a page: a taken name gets a number; a click beside the rows goes back to the top level", async () => {
    await seed(root, { "Untitled.md": "# Untitled\n", "Projects/Old.md": "# Old\n" });
    const app = await openApp(root);
    const tree = await screen.findByRole("tree");
    await app.user.click(within(tree).getByRole("treeitem", { name: "Projects" }));
    await app.user.click(tree.closest(".private-tree")!);
    expect(within(tree).getByRole("treeitem", { name: "Projects" }).hasAttribute("data-target")).toBe(false);
    await app.user.click(screen.getByRole("button", { name: "New page" }));
    await screen.findByRole("textbox", { name: "Rename Untitled 2" });
    await app.user.keyboard("{Escape}");
    expect(await app.read("Untitled.md")).toBe("# Untitled\n");
    expect(await app.read("Untitled 2.md")).toMatch(/# Untitled 2\n$/);
    expect(await app.read("Alpha.md")).toBe(ALPHA);
  });

  it("sidebar tree items are keyboard operable", async () => {
    await seed(root, { "Dir/Inner.md": "# Inner\n" });
    const app = await openApp(root);
    const tree = await screen.findByRole("tree");
    const folder = within(tree).getByRole("treeitem", { name: "Dir" });
    folder.focus();
    await app.user.keyboard("{Enter}");
    const inner = await within(tree).findByRole("treeitem", { name: "Inner" });
    inner.focus();
    await app.user.keyboard("{Enter}");
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Inner" })).toBeTruthy());
    expect(await editorBox()).toBeTruthy();
  });
});

describe("the frame (ADR-0063, spec 5.1)", () => {
  afterEach(() => document.documentElement.removeAttribute("data-titlebar"));

  it("shows the page as one panel with its top bar of tabs, keeps an empty bottom slot, and the sidebar still hides and shows", async () => {
    const app = await openApp(root);
    await screen.findByRole("tree");
    const shell = document.querySelector<HTMLElement>(".shell")!;
    expect(shell.hasAttribute("data-frame")).toBe(true);
    const panel = shell.querySelector<HTMLElement>(":scope > main.main")!;
    expect(panel.querySelector(".tabstrip [role='tablist']")).toBeTruthy();
    expect(panel.querySelector(".tab-panel")).toBeTruthy();
    // The bottom slot is the panel's own and empty until a card or a toast waits there (plan Tasks 9 and 10).
    const slot = panel.querySelector<HTMLElement>(":scope > [data-panel-stack]")!;
    expect(slot).toBeTruthy();
    expect(slot.childElementCount).toBe(0);
    // The sky line sits on the ground, hidden from assistive technology; with no overlay title bar nothing drags the window.
    expect(shell.querySelector(".frame-top[aria-hidden='true'] .sky-line")).toBeTruthy();
    expect(document.querySelector("[data-tauri-drag-region]")).toBeNull();

    await app.user.click(screen.getByRole("button", { name: "Hide sidebar" }));
    await waitFor(() => expect(shell.hasAttribute("data-sidebar-hidden")).toBe(true));
    await app.user.click(within(panel).getByRole("button", { name: "Show sidebar" }));
    await waitFor(() => expect(shell.hasAttribute("data-sidebar-hidden")).toBe(false));
    expect(within(panel).queryByRole("button", { name: "Show sidebar" })).toBeNull();
  });

  it("with the macOS overlay title bar, only empty ground and bar space move the window: never a tab, a button or the tab list", async () => {
    document.documentElement.setAttribute("data-titlebar", "overlay");
    const app = await openApp(root);
    const tree = await screen.findByRole("tree");
    await app.user.click(within(tree).getByRole("treeitem", { name: "Alpha" }));
    await app.user.click(screen.getByRole("button", { name: "New tab" }));
    await waitFor(() => expect(screen.getAllByRole("tab").length).toBeGreaterThanOrEqual(2));
    const regions = [...document.querySelectorAll<HTMLElement>("[data-tauri-drag-region]")];
    // The window ground, the sidebar's top (the window buttons' row), each bar and its space after the new-tab button.
    expect(regions.map((el) => el.className.split(" ")[0])).toEqual(["shell", "frame-top", "tabstrip", "tab-fill"]);
    for (const el of regions) {
      // Bare: Tauri then starts a window drag only for a press right on this element, not on anything inside it.
      expect(el.getAttribute("data-tauri-drag-region"), el.className).toBe("");
      expect(el.matches("button, a, input, [role], [tabindex]") && !el.matches("[role='none']"), el.className).toBe(false);
      expect(el.closest("[role='tablist'], [role='tab'], button"), el.className).toBeNull();
    }
    // Nothing a person can press or drag carries it, and none of the empty regions holds anything to focus.
    for (const control of document.querySelectorAll(".shell button, .shell [role='tab'], .shell [role='tablist'], .shell .tab")) expect(control.hasAttribute("data-tauri-drag-region")).toBe(false);
    expect(document.querySelector(".frame-top")!.querySelector("button, [tabindex]")).toBeNull();
    expect(document.querySelector(".tab-fill")!.childElementCount).toBe(0);
  });
});

describe("settings", () => {
  it("shows the vault location and rebuilds the index", async () => {
    const app = await openApp(root);
    await screen.findByRole("tree");
    await openSettingsAt(app, "Private Space");
    const location = await screen.findByTestId("vault-location");
    expect(location.getAttribute("title")).toBe(root);
    expect(location.textContent).toBe(displayPath(root));
    await app.user.click(screen.getByRole("button", { name: "Rebuild index" }));
    await waitFor(() => expect(screen.getByText(/Index rebuilt \(2 pages read\)/)).toBeTruthy());
    expect(screen.getByRole("heading", { level: 2, name: "Import notes", hidden: true })).toBeTruthy();
  });

  it("lists its sections as tabs beside the page, and shows the chosen one", async () => {
    const app = await openApp(root);
    await screen.findByRole("tree");
    await app.user.click(screen.getByRole("button", { name: "Settings" }));
    const list = await screen.findByRole("tablist", { name: "Settings sections" });
    const names = within(list).getAllByRole("tab").map((a) => a.textContent);
    // In the four groups of spec 6.1; the folder's own upkeep (the search index) and the tour are parts of their sections.
    expect(names.slice(0, 7)).toEqual(["Appearance", "Editor", "Notifications", "Private Space", "Today", "Import notes", "Servers"]);
    expect(names.at(-1)).toBe("Help and feedback");
    expect(names).not.toContain("Search index");
    // Each tab shows a section with a heading.
    for (const tab of within(list).getAllByRole("tab")) expect(document.getElementById(tab.getAttribute("aria-controls")!)?.querySelector(":scope > h2")).toBeTruthy();
    await app.user.click(within(list).getByRole("tab", { name: "Editor" }));
    expect(screen.getByRole("tabpanel", { name: "Editor" })).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 2, name: "Appearance" })).toBeNull();
    expect(within(list).getByRole("tab", { name: "Editor" }).getAttribute("aria-selected")).toBe("true");
  });
});

describe("searching settings", () => {
  it("finds a setting by a word in its name, hint or choices, and Escape shows the chosen section again", async () => {
    const app = await openApp(root);
    await screen.findByRole("tree");
    await app.user.click(screen.getByRole("button", { name: "Settings" }));
    const search = await screen.findByRole("searchbox", { name: "Find a setting" });
    const nav = screen.getByRole("tablist", { name: "Settings sections" });
    const names = () => within(nav).getAllByRole("tab").map((a) => a.textContent);
    await app.user.click(within(nav).getByRole("tab", { name: "Appearance" }));
    await app.user.type(search, "rebuild");
    await waitFor(() => expect(names()).toEqual(["Private Space"]));
    expect(screen.getByRole("button", { name: "Rebuild index" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Switch Private Space" })).toBeNull();
    await app.user.clear(search);
    await app.user.type(search, "dark");
    await waitFor(() => expect(names()).toEqual(["Appearance"]));
    expect(screen.getByRole("combobox", { name: "Theme" })).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Language" })).toBeNull();
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(names().length).toBeGreaterThan(5));
    expect(screen.getByRole("combobox", { name: "Language" })).toBeTruthy();
  });
});

describe("Import from Notion or Obsidian", () => {
  const wizardStarted = async () => {
    const title = await screen.findByRole("heading", { name: "Choose a source" });
    await waitFor(() => expect(document.activeElement).toBe(title));
    expect(screen.getByRole("heading", { level: 1, name: "Settings" })).toBeTruthy();
  };

  it("the palette opens Settings at Import notes with the wizard started, again after it was closed; the sidebar has no Import button (spec 5.2)", async () => {
    const app = await openApp(root);
    await screen.findByRole("tree");
    expect(within(screen.getByRole("complementary", { name: "Sidebar" })).queryByRole("button", { name: "Import from Notion or Obsidian" })).toBeNull();
    const fromPalette = async () => {
      await app.user.keyboard("{Control>}k{/Control}");
      const search = await screen.findByRole("dialog", { name: "Search" });
      await app.user.keyboard("> import");
      await app.user.click(within(search).getByRole("option", { name: /^Import from Notion or Obsidian…/ }));
    };
    await fromPalette();
    await wizardStarted();
    await app.user.click(within(screen.getByRole("region", { name: "Import" })).getByRole("button", { name: "Close" }));
    expect(screen.getByRole("tab", { name: "Import notes", selected: true })).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Choose a source" })).toBeNull());
    await fromPalette();
    await wizardStarted();
  });

  it("is a palette command", async () => {
    const app = await openApp(root);
    await screen.findByRole("tree");
    await app.user.keyboard("{Control>}k{/Control}");
    const search = await screen.findByRole("dialog", { name: "Search" });
    await app.user.keyboard("> import");
    await app.user.click(within(search).getByRole("option", { name: /^Import from Notion or Obsidian…/ }));
    await wizardStarted();
  });

  it("is offered in an empty Private Space's tree", async () => {
    root = await dirs.dir();
    // Had its Welcome pages once (ADR-0032), and they were deleted: the tree is empty.
    await seed(root, { [WELCOME_RECORD]: '{ "version": 1 }\n' });
    const app = await openApp(root);
    await app.user.click(await screen.findByRole("button", { name: /start writing/i }));
    const empty = (await screen.findByText("No pages yet.")).closest(".tree-empty")!;
    await app.user.click(within(empty as HTMLElement).getByRole("button", { name: "Import from Notion or Obsidian" }));
    await wizardStarted();
  });
});

describe("tree and paths", () => {
  it("groups pages by folder with folders first", () => {
    const page = (path: string) => ({ id: path, path, title: path.split("/").pop()!.replace(/\.md$/, ""), contentHash: "", size: 0, mtimeMs: 0, aliases: [], tags: [] });
    const tree = buildTree([page("b.md"), page("A/x.md"), page("A/B/y.md"), page("a.md")]);
    expect(tree.map((n) => `${n.kind}:${n.path}`)).toEqual(["folder:A", "page:a.md", "page:b.md"]);
    const folder = tree[0]!;
    expect(folder.kind === "folder" && folder.children.map((n) => `${n.kind}:${n.path}`)).toEqual(["folder:A/B", "page:A/x.md"]);
  });

});

describe("platform selection", () => {
  it("prefers an injected platform, then Tauri, otherwise an explanatory stub", async () => {
    const injected = createNodePlatform();
    expect(await selectPlatform({ __THOTH_PLATFORM__: injected } as unknown as Window)).toBe(injected);
    expect(await selectPlatform({ __THOTH_PLATFORM__: () => injected } as unknown as Window)).toBe(injected);
    expect(await selectPlatform({ __TAURI_INTERNALS__: {} } as unknown as Window)).toBe(tauriPlatform);
    // An injected bridge wins even inside Tauri.
    expect(await selectPlatform({ __THOTH_PLATFORM__: injected, __TAURI_INTERNALS__: {} } as unknown as Window)).toBe(injected);
    const none = await selectPlatform({} as Window);
    expect(none.kind).toBe("bridge");
    await expect(none.pickVaultFolder()).rejects.toThrow(/__THOTH_PLATFORM__/);
    expect(await createUnavailablePlatform().recentVaults()).toEqual([]);
  });
});
