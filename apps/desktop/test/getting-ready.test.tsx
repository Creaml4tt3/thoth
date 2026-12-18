// @vitest-environment jsdom
import "../../../tests/helpers/jsdom-shims.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { STRINGS, StringsContext } from "@thoth/app-ui/strings/index.ts";
import { dismissAllToasts } from "@thoth/app-ui/ui/toast.ts";
import { GettingReady } from "../src/features/shell/GettingReady.tsx";
import { initialTabs, serializeTabs } from "@thoth/app-ui/tabs/model.ts";
import { tabsKey } from "../src/app/tabs-store.ts";
import { openApp, TEST_OPTIONS } from "./support/render.tsx";
import { App, DEFAULT_OPTIONS } from "../src/app/App.tsx";
import { createNodePlatform, tempDirs } from "./support/node-platform.ts";
import { seed } from "./support/fixtures.ts";

const PATHS = ["Zeta.md", "Notes/beta.md", "alpha.md", "Notes/Deep/gamma.md", "Archive/old.md", "Page 10.md", "Page 9.md"];
const HINT = "Thoth is getting your pages ready. This works in a moment.";

function show(extra: { lang?: "en" | "th"; onOpen?: (path: string) => void } = {}) {
  const readFile = vi.fn(async (path: string) => `# ${path}\n\nRead only text.\n\n![pic](pic.png)\n`);
  render(
    <StringsContext.Provider value={STRINGS[extra.lang ?? "en"]}>
      <GettingReady root="/vault" paths={PATHS} done={3200} total={10_000} readFile={readFile} onOpen={extra.onOpen ?? (() => undefined)} openExternal={() => undefined} />
    </StringsContext.Provider>,
  );
  return { readFile, user: userEvent.setup() };
}

const names = (items: HTMLElement[]) => items.map((item) => item.textContent);

afterEach(() => {
  cleanup();
  dismissAllToasts();
});

describe("Getting ready", () => {
  it("shows the scanned paths as the tree, titled by file name and sorted like the real tree", async () => {
    const { user } = show();
    const tree = screen.getByRole("tree");
    // Folders first, then pages, each A–Z with numbers in order; folders start closed.
    expect(names(within(tree).getAllByRole("treeitem"))).toEqual(["Archive", "Notes", "alpha", "Page 9", "Page 10", "Zeta"]);

    // The keyboard: down to Notes, right opens it, down steps into it.
    within(tree).getByRole("treeitem", { name: "Archive" }).focus();
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement?.textContent).toBe("Notes");
    await user.keyboard("{ArrowRight}");
    expect(names(within(tree).getAllByRole("treeitem"))).toEqual(["Archive", "Notes", "Deep", "beta", "alpha", "Page 9", "Page 10", "Zeta"]);
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(document.activeElement?.textContent).toBe("beta");
    await user.keyboard("{ArrowLeft}");
    expect(document.activeElement?.textContent).toBe("Notes");
    await user.keyboard("{ArrowLeft}");
    expect(names(within(tree).getAllByRole("treeitem"))).toEqual(["Archive", "Notes", "alpha", "Page 9", "Page 10", "Zeta"]);
  });

  it("shows how far along it is", () => {
    show();
    const bar = screen.getByRole("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("3200");
    expect(bar.getAttribute("aria-valuemax")).toBe("10000");
    expect(screen.getByText("Getting your 10,000 pages ready… 32%")).toBeTruthy();
    expect(bar.getAttribute("aria-labelledby")).toBe(screen.getByText("Getting your 10,000 pages ready… 32%").id);
  });

  it("waiting for another window's first open: no count yet, so the bar runs without a value", () => {
    render(
      <StringsContext.Provider value={STRINGS.en}>
        <GettingReady root="/vault" paths={[]} done={0} total={0} readFile={async () => ""} onOpen={() => undefined} openExternal={() => undefined} />
      </StringsContext.Provider>,
    );
    const bar = screen.getByRole("progressbar");
    expect(bar.hasAttribute("aria-valuenow")).toBe(false);
    expect(bar.hasAttribute("aria-valuemax")).toBe(false);
    expect(screen.getByText("Getting your pages ready…")).toBeTruthy();
  });

  it("says it in Thai too, every Thai string marked for review", () => {
    show({ lang: "th" });
    expect(screen.getByRole("progressbar")).toBeTruthy();
    expect(screen.getByText(/10,000.*32%/).textContent).not.toMatch(/Getting/);
    const source = readFileSync(join(import.meta.dirname, "../../../packages/app-ui/src/strings/th.ts"), "utf8");
    const block = source.slice(source.indexOf("  gettingReady: {"), source.indexOf("\n  },", source.indexOf("  gettingReady: {")));
    const lines = block.split("\n").slice(1).filter((line) => line.trim() !== "");
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line).toContain("// REVIEW");
  });

  it("opens a clicked page read-only, with its images as placeholders", async () => {
    const onOpen = vi.fn();
    const { readFile, user } = show({ onOpen });
    await user.click(screen.getByRole("treeitem", { name: "alpha" }));
    expect(readFile).toHaveBeenCalledWith("alpha.md");
    expect(onOpen).toHaveBeenCalledWith("alpha.md");
    const box = await screen.findByRole("textbox", { name: "Page content" });
    await waitFor(() => expect(box.textContent).toContain("Read only text."));
    expect(box.getAttribute("contenteditable")).toBe("false");
    expect(screen.getByRole("treeitem", { name: "alpha" }).getAttribute("aria-current")).toBe("page");
    await waitFor(() => expect(box.querySelector(".page-image-placeholder")).not.toBeNull());
    expect(box.querySelector("img")).toBeNull();

    // Enter on another row opens that one instead.
    screen.getByRole("treeitem", { name: "Zeta" }).focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(box.textContent).toContain("Zeta.md"));
    expect(box.getAttribute("contenteditable")).toBe("false");
  });

  it("offers no writing, rename, menu or search; the shortcuts say why", async () => {
    const { user } = show();
    expect(screen.queryByRole("button", { name: /new page/i })).toBeNull();
    const row = screen.getByRole("treeitem", { name: "alpha" });
    row.focus();
    await user.keyboard("{F2}");
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.contextMenu(row);
    expect(screen.queryByRole("menu")).toBeNull();

    await user.keyboard("{Meta>}k{/Meta}");
    await waitFor(() => expect(document.body.textContent).toContain(HINT));
    expect(screen.queryByRole("dialog")).toBeNull();
    dismissAllToasts();
    await user.keyboard("{Control>}n{/Control}");
    await waitFor(() => expect(document.body.textContent).toContain(HINT));
  });
});

describe("Getting ready in the app", () => {
  const dirs = tempDirs();
  afterEach(async () => {
    localStorage.clear();
    await dirs.cleanup();
  });

  /** A Private Space of 1,000+ pages whose index's first page rows wait for `release`, so the view stays up. */
  async function held() {
    const root = await dirs.dir();
    const files: Record<string, string> = { "Alpha.md": "# Alpha\n", "Beta.md": "# Beta\n", "Read me.md": "Read in the view.\n" };
    for (let i = 0; i < 1000; i++) files[`Many/Page ${i}.md`] = `Page ${i}.\n`;
    await seed(root, files);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const platform = createNodePlatform({ vault: root });
    const openVault = platform.openVault.bind(platform);
    platform.openVault = async (at) => {
      const connection = await openVault(at);
      const batch = connection.sql.batch!.bind(connection.sql);
      connection.sql.batch = async (statements) => {
        if (statements.some(([sql]) => sql.startsWith("INSERT INTO pages "))) await gate;
        return batch(statements);
      };
      return connection;
    };
    return { root, platform, release };
  }
  const tabNames = () => [...document.querySelectorAll<HTMLElement>(".tablist [role=tab]")].map((tab) => tab.textContent?.trim());
  const currentTab = () => document.querySelector(".tablist [role=tab][aria-selected=true]")?.textContent?.trim();
  /** Reads "Read me" in the view, then lets the index finish. */
  async function readInView(release: () => void) {
    await screen.findByRole("progressbar", {}, { timeout: 20_000 });
    await userEvent.setup().click(screen.getByRole("treeitem", { name: "Read me" }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Page content" }).textContent).toContain("Read in the view."));
    release();
  }

  it("keeps the window's saved tabs, and opens the page read in the view over them", { timeout: 60_000 }, async () => {
    const { root, platform, release } = await held();
    localStorage.setItem(tabsKey(root), serializeTabs(initialTabs([{ kind: "page", path: "Alpha.md" }, { kind: "page", path: "Beta.md" }])));
    await openApp(root, {}, platform);
    await readInView(release);

    // Opened as any page opens: next to the current tab (Alpha).
    await waitFor(() => expect(tabNames()).toEqual(["Alpha", "Read me", "Beta"]), { timeout: 20_000 });
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(currentTab()).toBe("Read me");
    await waitFor(() => expect(JSON.parse(localStorage.getItem(tabsKey(root))!).panes[0].tabs).toEqual([{ k: "page", path: "Alpha.md" }, { k: "page", path: "Read me.md" }, { k: "page", path: "Beta.md" }]));
  });

  // A window the system opened on a page (Open With, ADR-0057) that went through the view: both pages, the one read current.
  for (const [name, page, tabs] of [
    ["keeps the page the window was opened on (Open With) and opens the page read in the view after it, current", "Alpha.md", ["Alpha", "Read me"]],
    ["opens one tab when the page read in the view is the one the window was opened on", "Read me.md", ["Read me"]],
  ] as const)
    it(name, { timeout: 60_000 }, async () => {
      const { root, platform, release } = await held();
      render(<App platform={platform} launch={{ id: "space-0000000000000009", root, tabs: null, page }} options={{ ...DEFAULT_OPTIONS, ...TEST_OPTIONS }} />);
      await readInView(release);
      await waitFor(() => expect(tabNames()).toEqual(tabs), { timeout: 20_000 });
      expect(currentTab()).toBe("Read me");
    });
});
