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

const PATHS = ["Zeta.md", "Notes/beta.md", "alpha.md", "Notes/Deep/gamma.md", "Archive/old.md", "Page 10.md", "Page 9.md"];
const HINT = "Thoth is getting your pages ready. This works in a moment.";

function show(extra: { lang?: "en" | "th"; onOpen?: (path: string) => void } = {}) {
  const readFile = vi.fn(async (path: string) => `# ${path}\n\nRead only text.\n\n![pic](pic.png)\n`);
  render(
    <StringsContext.Provider value={STRINGS[extra.lang ?? "en"]}>
      <GettingReady root="/vault" paths={PATHS} done={3200} total={10_000} readFile={readFile} onOpen={extra.onOpen ?? (() => undefined)} />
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
