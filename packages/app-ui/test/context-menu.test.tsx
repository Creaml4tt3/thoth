// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContextMenu, TYPE_RESET_MS, type MenuEntry, type MenuItem } from "../src/order/ContextMenu.tsx";

const items: MenuItem[] = [
  { id: "a", label: "Rename", onSelect() {} },
  { id: "b", label: "Delete", onSelect() {} },
];

/** jsdom has no layout: every menu measures as `w` × `h`, and the window is `vw` × `vh`. */
function layout(w: number, h: number, vw = 800, vh = 600) {
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: vw });
  Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: vh });
  HTMLElement.prototype.getBoundingClientRect = function () {
    if (!this.classList.contains("ctx-menu")) return new DOMRect(0, 0, 0, 0);
    return new DOMRect(0, 0, w, Math.min(h, parseFloat(this.style.maxHeight) || h));
  };
}

const original = HTMLElement.prototype.getBoundingClientRect;
beforeEach(() => layout(200, 100));
afterEach(() => {
  cleanup();
  HTMLElement.prototype.getBoundingClientRect = original;
});

const menu = (x: number, y: number) => {
  render(<ContextMenu label="Page" at={{ x, y }} items={items} onClose={() => {}} />);
  return screen.getByRole("menu");
};

describe("ContextMenu placement", () => {
  it("opens at the point when it fits", () => {
    const el = menu(100, 100);
    expect(el.style.left).toBe("100px");
    expect(el.style.top).toBe("100px");
    expect(el.style.visibility).not.toBe("hidden");
  });

  it("flips above the point near the bottom edge and to the left near the right edge", () => {
    const el = menu(700, 560);
    expect(el.style.top).toBe("460px"); // 560 - 100
    expect(el.style.left).toBe("500px"); // 700 - 200
  });

  it("clamps inside the window with an 8 px margin when flipping does not fit either", () => {
    layout(200, 100, 250, 150);
    const el = menu(60, 60);
    expect(el.style.left).toBe("42px"); // 250 - 8 - 200
    expect(el.style.top).toBe("42px"); // 150 - 8 - 100
  });

  it("caps a menu taller than the window and lets it scroll", () => {
    layout(200, 900, 800, 600);
    const el = menu(100, 300);
    expect(el.style.maxHeight).toBe("584px"); // 600 - 2 × 8
    expect(el.style.overflowY).toBe("auto");
    expect(el.style.top).toBe("8px");
  });
});

describe("ContextMenu type to find (opt-in, the space switcher)", () => {
  const spaces: MenuEntry[] = [
    { id: "here", label: "On this Mac", items: [
      { id: "notes", label: "notes", sub: "~/Documents/notes", checked: false, onSelect() {} },
      { id: "work", label: "Work", sub: "~/Work/wiki", checked: true, onSelect() {} },
    ] },
    { id: "team", label: "Studio team", note: "Connected", live: true, separator: true, items: [{ id: "design", label: "Design", onSelect() {} }] },
  ];
  afterEach(() => vi.useRealTimers());

  it("is off unless asked: letters move nothing and there is no find line", () => {
    render(<ContextMenu label="Page" at={{ x: 0, y: 0 }} items={items} onClose={() => {}} />);
    const first = screen.getByRole("menuitem", { name: "Rename" });
    expect(document.activeElement).toBe(first);
    expect(fireEvent.keyDown(first, { key: "d" })).toBe(true);
    expect(document.activeElement).toBe(first);
    expect(document.querySelector(".ctx-find")).toBeNull();
  });

  it("opens on the checked row; typed letters pick the first row starting with them and reset after 500 ms", () => {
    vi.useFakeTimers();
    render(<ContextMenu label="Switch space" at={{ x: 0, y: 0 }} items={spaces} find="Type to find" onClose={() => {}} />);
    const menu = screen.getByRole("menu", { name: "Switch space" });
    expect(document.activeElement).toBe(screen.getByRole("menuitemradio", { name: /^Work / }));
    expect(screen.getByRole("group", { name: "Studio team Connected" })).toBeTruthy();
    const typed = () => menu.querySelector(".ctx-typed")?.textContent ?? "";
    const key = (k: string) => act(() => void fireEvent.keyDown(document.activeElement!, { key: k }));
    key("d");
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Design" }));
    key("n"); // "dn" matches nothing: focus stays
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Design" }));
    expect(typed()).toBe("dn");
    act(() => void vi.advanceTimersByTime(TYPE_RESET_MS - 1));
    expect(typed()).toBe("dn");
    act(() => void vi.advanceTimersByTime(1));
    expect(typed()).toBe("");
    key("n");
    expect(document.activeElement).toBe(screen.getByRole("menuitemradio", { name: /^notes / }));
    // Modified keys are shortcuts, not letters.
    act(() => void vi.advanceTimersByTime(TYPE_RESET_MS));
    key("w");
    act(() => void fireEvent.keyDown(document.activeElement!, { key: "d", metaKey: true }));
    expect(document.activeElement).toBe(screen.getByRole("menuitemradio", { name: /^Work / }));
  });

  it("Tab is not stopped when asked to move on (focus goes back to the opener first); otherwise it stays", () => {
    const closed: boolean[] = [];
    const { unmount } = render(<ContextMenu label="Switch space" at={{ x: 0, y: 0 }} items={spaces} tabMovesOn onClose={(r) => closed.push(r)} />);
    expect(fireEvent.keyDown(document.activeElement!, { key: "Tab" })).toBe(true);
    unmount();
    render(<ContextMenu label="Page" at={{ x: 0, y: 0 }} items={items} onClose={(r) => closed.push(r)} />);
    expect(fireEvent.keyDown(document.activeElement!, { key: "Tab" })).toBe(false);
    expect(closed).toEqual([true, true]);
  });
});
