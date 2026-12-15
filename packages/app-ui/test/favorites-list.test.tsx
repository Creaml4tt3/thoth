// @vitest-environment jsdom
// The Favorites list with starred folders (ADR-0027 amendment, 2026-12-15): a folder row says it is a folder, opens
// with no new-tab gesture, moves only among its space's folders, and focus goes on to the next row after a removal.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { axeViolations } from "../../../tests/helpers/axe.ts";
import { FavoritesList, type FavoriteItem } from "../src/favorites/FavoritesList.tsx";
import { StringsContext, th } from "../src/strings/index.ts";

afterEach(() => cleanup());

const items: FavoriteItem[] = [
  { key: "f:Projects", group: "private", title: "Projects", detail: "Projects", folder: { color: "blue" } },
  { key: "f:Old", group: "private", title: "Old", detail: "Old", folder: {}, missing: true },
  { key: "p:1", group: "private", title: "Plan" },
  { key: "p:2", group: "private", title: "Notes" },
];

function show(list = items) {
  const onOpen = vi.fn();
  const onMove = vi.fn();
  const onRemove = vi.fn();
  render(<FavoritesList items={list} onOpen={onOpen} onMove={onMove} onRemove={onRemove} />);
  return { onOpen, onMove, onRemove, user: userEvent.setup() };
}

describe("starred folders in the Favorites list", () => {
  it("names a folder row as a folder, marks a missing one, and passes axe", async () => {
    show();
    const projects = screen.getByRole("button", { name: "Projects, folder" });
    expect(projects.querySelector(".tree-icon-folder")?.getAttribute("data-color")).toBe("blue");
    expect(projects.getAttribute("aria-keyshortcuts")).not.toContain("Enter");
    const old = screen.getByRole("button", { name: "Old, folder" });
    expect(old.getAttribute("aria-description")).toBe("Not found");
    expect(old.textContent).toContain("Not found");
    expect(await axeViolations(document.body)).toEqual([]);
  });

  it("opens a folder without a new tab on a modified click, a middle click or Cmd/Ctrl+Enter", async () => {
    const { onOpen, user } = show();
    const projects = screen.getByRole("button", { name: "Projects, folder" });
    await user.keyboard("{Control>}");
    await user.click(projects);
    await user.keyboard("{/Control}");
    projects.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    projects.focus();
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(onOpen.mock.calls.every(([, o]) => o.newTab === false)).toBe(true);
    expect(onOpen).toHaveBeenCalledTimes(3);
    // A page still opens a new tab the same way.
    screen.getByRole("button", { name: "Plan" }).dispatchEvent(new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    expect(onOpen).toHaveBeenLastCalledWith("p:1", { newTab: true });
  });

  it("moves a folder among folders and a page among pages, by their own positions", async () => {
    const { onMove, user } = show();
    screen.getByRole("button", { name: "Plan" }).focus();
    await user.keyboard("{Alt>}{Shift>}{ArrowUp}{/Shift}{/Alt}");
    expect(onMove).not.toHaveBeenCalled(); // the first page stays below the folders
    screen.getByRole("button", { name: "Notes" }).focus();
    await user.keyboard("{Alt>}{Shift>}{ArrowUp}{/Shift}{/Alt}");
    expect(onMove).toHaveBeenLastCalledWith("p:2", 0);
    screen.getByRole("button", { name: "Old, folder" }).focus();
    await user.keyboard("{Alt>}{Shift>}{ArrowDown}{/Shift}{/Alt}");
    expect(onMove).toHaveBeenCalledTimes(1); // the last folder stays above the pages
  });

  it("a folder's menu shows it in the sidebar; Remove moves focus to the next favorite, then to the tree", async () => {
    const onOpen = vi.fn();
    function Stateful() {
      const [list, setList] = useState(items.slice(0, 2));
      return (
        <>
          {list.length > 0 && <FavoritesList items={list} onOpen={onOpen} onMove={() => {}} onRemove={(key) => setList((l) => l.filter((i) => i.key !== key))} />}
          <div role="tree" aria-label="Pages">
            <div role="treeitem" tabIndex={0} aria-selected={false}>
              Inbox
            </div>
          </div>
        </>
      );
    }
    render(<Stateful />);
    const user = userEvent.setup();
    fireEvent.contextMenu(screen.getByRole("button", { name: "Projects, folder" }));
    const menu = await screen.findByRole("menu", { name: "Favorite: Projects" });
    expect(within(menu).getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Show in sidebar", "Move up⌥⇧↑", "Move down⌥⇧↓", "Remove from Favorites"]);
    await user.click(within(menu).getByRole("menuitem", { name: "Show in sidebar" }));
    expect(onOpen).toHaveBeenLastCalledWith("f:Projects", { newTab: false });
    fireEvent.contextMenu(screen.getByRole("button", { name: "Projects, folder" }));
    await user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: "Remove from Favorites" }));
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Old, folder" })));
    fireEvent.contextMenu(screen.getByRole("button", { name: "Old, folder" }));
    await user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: "Remove from Favorites" }));
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("treeitem", { name: "Inbox" })));
  });

  it("speaks Thai", () => {
    render(
      <StringsContext value={th}>
        <FavoritesList items={items} onOpen={() => {}} onMove={() => {}} onRemove={() => {}} />
      </StringsContext>,
    );
    expect(screen.getByRole("button", { name: "Projects, โฟลเดอร์" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Old, โฟลเดอร์" }).getAttribute("aria-description")).toBe("ไม่พบ");
  });
});
