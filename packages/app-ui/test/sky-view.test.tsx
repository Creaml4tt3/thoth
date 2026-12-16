// @vitest-environment jsdom
// Thoth's Sky (ADR-0066): the application region and its real buttons (names say what a star shows), roving arrow
// keys, Enter and Cmd/Ctrl+Enter, search that opens a page out of view, filters, zoom levels, a click, memory marks
// with Link, and frames drawn on demand only (none while the sky is still).
import "../../../tests/helpers/jsdom-shims.ts";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axeViolations } from "../../../tests/helpers/axe.ts";
import type { BoardKeep, MemoryLayerProps } from "../src/board/BoardView.tsx";
import type { MemoryCard, MentionString } from "../src/board/memory-model.ts";
import type { GraphLink } from "../src/board/model.ts";
import { fitScale, FOLDER_REACH, MOON_R, ringAt, scrollBox, toScreen } from "../src/board/sky-draw.ts";
import { levelScale, SKY, skyLayout } from "../src/board/sky-model.ts";
import { cardPlace, frameDue, GROUP_SPOKES, groupFrame, HOVER_GRACE_MS, hubGroup, IDLE_FRAME_MS, skyAnimates, skyHub, SkyView, STILL_MS, type SkyPage } from "../src/board/SkyView.tsx";
import type { SkyStar } from "../src/board/sky-model.ts";

const NOW = new Date(2026, 11, 15, 12).getTime();
const DAY = 86_400_000;
const page = (path: string, title: string, days: number, extra: Partial<SkyPage> = {}): SkyPage => ({ path, title, tags: [], excerpt: "", modifiedMs: NOW - days * DAY, ...extra });
const pages = [
  page("Work/Plan.md", "Plan", 3, { excerpt: "See Notes.", tags: ["work"] }),
  page("Work/Notes.md", "Notes", 10),
  page("Ideas.md", "Ideas", 0),
  page("Old/Archive.md", "Archive", 400, { tags: ["old"] }),
];
const links: GraphLink[] = [{ from: "Work/Plan.md", to: "Work/Notes.md" }, { from: "Ideas.md", to: "Work/Plan.md" }];

let reduced = true;
/** Whether the window has focus: off by default, so frames are drawn on demand only unless a test turns the sky's own motion on. */
let windowFocused = false;
beforeEach(() => {
  reduced = true;
  windowFocused = false;
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: reduced && query.includes("reduce"), media: query, addEventListener() {}, removeEventListener() {} }));
  vi.spyOn(document, "hasFocus").mockImplementation(() => windowFocused);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function setup(props: { shown?: ReadonlySet<string> | null; memories?: MemoryLayerProps; onDraw?: () => void } = {}) {
  const open = vi.fn();
  render(<SkyView label="Overview" pages={pages} links={links} colors={{ Work: "blue" }} actions={{ open }} now={NOW} {...props} />);
  const region = screen.getByRole("application", { name: "Overview" });
  return { open, region };
}
const star = (title: string) => screen.queryByRole("button", { name: new RegExp(`^${title},`) });
const stars = (region: HTMLElement) => [...region.querySelectorAll<HTMLButtonElement>(".board-sky-star")];
/** Lets a pending frame run (reduced motion: one frame settles it). */
const frames = (ms = 60) => act(() => new Promise((r) => setTimeout(r, ms)));

describe("SkyView", () => {
  it("is an application region with instructions; each star in view is a button named by what it shows and when it was edited", () => {
    const { region } = setup();
    expect(document.getElementById(region.getAttribute("aria-describedby")!)!.textContent).toMatch(/arrow keys/i);
    expect(region.querySelector("canvas")!.getAttribute("aria-hidden")).toBe("true");
    expect(star("Plan")!.getAttribute("aria-label")).toBe("Plan, See Notes., #work, 2 links, edited 3 days ago");
    expect(star("Ideas")!.getAttribute("aria-label")).toBe("Ideas, 1 link, edited today");
    expect(star("Archive")!.getAttribute("aria-label")).toBe("Archive, #old, 0 links, edited 13 months ago");
    expect(stars(region)).toHaveLength(4);
  });

  it("one Tab stop: arrow keys, Home and End move between the stars", () => {
    const { region } = setup();
    const all = stars(region);
    expect(all.filter((b) => b.tabIndex === 0)).toHaveLength(1);
    const first = all.find((b) => b.tabIndex === 0)!;
    first.focus();
    fireEvent.keyDown(first, { key: "End" });
    expect(document.activeElement).toBe(all.at(-1));
    fireEvent.keyDown(document.activeElement!, { key: "Home" });
    expect(document.activeElement).toBe(all[0]);
    // Some arrow from the first star reaches another one, and it becomes the Tab stop.
    const moved = ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].some((key) => {
      fireEvent.keyDown(all[0]!, { key });
      return document.activeElement !== all[0];
    });
    expect(moved).toBe(true);
    expect((document.activeElement as HTMLButtonElement).tabIndex).toBe(0);
  });

  describe("coming back keeps the Sky where you left it (keep)", () => {
    const centre = (path: string) => {
      const b = document.querySelector<HTMLElement>(`[data-path="${path}"]`)!;
      return { x: parseFloat(b.style.left) + parseFloat(b.style.width) / 2, y: parseFloat(b.style.top) + parseFloat(b.style.height) / 2, w: parseFloat(b.style.width) };
    };
    const ui = (keep: BoardKeep, open = vi.fn()) => <SkyView label="Overview" pages={pages} links={links} colors={{}} actions={{ open }} now={NOW} keep={keep} />;

    it("unmounted and mounted again with the same keep: the same camera and selection, no intro, no fit", async () => {
      const keep: BoardKeep = {};
      render(ui(keep));
      fireEvent.click(star("Archive")!);
      await frames();
      expect(keep.sky).toMatchObject({ selected: "Old/Archive.md", s: 1.3 });
      cleanup();
      reduced = false; // an intro would play now, if there were one
      render(ui(keep));
      expect(centre("Old/Archive.md").x).toBeCloseTo(600, 0);
      expect(centre("Old/Archive.md").y).toBeCloseTo(400, 0);
      expect(screen.getByRole("group", { name: "Archive" })).toBeTruthy();
      await frames(300);
      expect(centre("Old/Archive.md").x).toBeCloseTo(600, 0);
    });

    it("a kept selection that no longer exists is dropped; the camera stays", () => {
      const at = skyLayout(pages, links, NOW).stars.find((s) => s.path === "Old/Archive.md")!;
      const keep: BoardKeep = { sky: { x: at.x, y: at.y, s: 1.3, selected: "Gone.md" } };
      const memories: MemoryLayerProps = { cards: [], links: [], dotted: [], badges: [], areas: [], agent: null, onAgent: vi.fn(), onLink: vi.fn(), onTurnIntoPage: vi.fn() };
      render(<SkyView label="Overview" pages={pages} links={links} colors={{}} actions={{ open: vi.fn() }} now={NOW} keep={keep} memories={memories} />);
      expect(document.querySelector(".board-sky-card")).toBeNull();
      expect(keep.sky?.selected).toBeNull();
      expect(centre("Old/Archive.md").x).toBeCloseTo(600, 0);
    });

    it("a kept selection survives a remount whose pages arrive a moment later", () => {
      const at = skyLayout(pages, links, NOW).stars.find((s) => s.path === "Old/Archive.md")!;
      const keep: BoardKeep = { sky: { x: at.x, y: at.y, s: 1.3, selected: "Old/Archive.md" } };
      const view = (ps: SkyPage[]) => <SkyView label="Overview" pages={ps} links={links} colors={{}} actions={{ open: vi.fn() }} now={NOW} keep={keep} />;
      const { rerender } = render(view([]));
      rerender(view(pages));
      expect(screen.getByRole("group", { name: "Archive" })).toBeTruthy();
    });

    it("the camera as it is when the Sky goes, not as it was at the last rest (review I3)", () => {
      const keep: BoardKeep = {};
      render(ui(keep));
      const region = screen.getByRole("application", { name: "Overview" });
      fireEvent.click(star("Archive")!);
      const before = keep.sky!.x;
      // A drag, then the Sky goes before a frame marks the rest.
      fireEvent.pointerDown(region, { button: 0, clientX: 600, clientY: 400 });
      fireEvent.pointerMove(window, { clientX: 700, clientY: 400 });
      fireEvent.pointerUp(window, { button: 0, clientX: 700, clientY: 400 });
      cleanup();
      expect(keep.sky!.x).toBeCloseTo(before - 100 / 1.3, 3);
    });

    it("a zoom kept in a small window comes back as it was, not raised to this size's fit (review I3)", () => {
      const fit = fitScale(1200, 800);
      const keep: BoardKeep = { sky: { x: 0, y: 0, s: fit * 0.3, selected: null } };
      render(ui(keep));
      expect(keep.sky!.s).toBeCloseTo(fit * 0.3, 9);
    });

    it("a kept selection missing from the data once it loads is dropped (review I4)", () => {
      const keep: BoardKeep = { sky: { x: 0, y: 0, s: 1.3, selected: "Gone.md" } };
      const view = (ps: SkyPage[]) => <SkyView label="Overview" pages={ps} links={links} colors={{}} actions={{ open: vi.fn() }} now={NOW} keep={keep} />;
      const { rerender } = render(view([]));
      rerender(view(pages));
      expect(keep.sky!.selected).toBeNull();
    });

    it("a resize after coming back keeps the kept camera (RF 3)", async () => {
      let resized: (() => void) | undefined;
      vi.stubGlobal("ResizeObserver", class { constructor(cb: () => void) { resized = cb; } observe() {} disconnect() {} });
      const at = skyLayout(pages, links, NOW).stars.find((s) => s.path === "Old/Archive.md")!;
      const keep: BoardKeep = { sky: { x: at.x, y: at.y, s: 1.3, selected: null } };
      render(ui(keep));
      const before = centre("Old/Archive.md");
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 700, width: 1000, height: 700, toJSON() {} } as DOMRect);
      act(() => resized!());
      await frames();
      const after = centre("Old/Archive.md");
      expect(after.x).toBeCloseTo(500, 0);
      expect(after.y).toBeCloseTo(350, 0);
      expect(after.w).toBeCloseTo(before.w, 3);
    });

    it("the first visit with an empty keep plays the intro as today", async () => {
      reduced = false;
      const keep: BoardKeep = {};
      const open = vi.fn();
      render(ui(keep, open));
      const region = screen.getByRole("application", { name: "Overview" });
      // The intro's first camera: the whole sky at 0.55 of its fit, as today.
      const fit = fitScale(1200, 800);
      const at = skyLayout(pages, links, NOW).stars.find((s) => s.path === "Ideas.md")!;
      const p = toScreen({ x: 0, y: 0, s: fit * 0.55 }, { w: 1200, h: 800, fit }, at.x, at.y);
      expect(centre("Ideas.md").x).toBeCloseTo(p.x, 0);
      expect(keep.sky).toBeUndefined();
      expect(region).toBeTruthy();
    });
  });

  describe("select first, open second", () => {
    const fit = fitScale(1200, 800);
    /** Where a page's star is with the camera at (0, 0) and scale `s` (the whole sky, reduced motion's first frame). */
    const spot = (path: string, s = fit) => toScreen({ x: 0, y: 0, s }, { w: 1200, h: 800, fit }, ...((p) => [p.x, p.y] as const)(skyLayout(pages, links, NOW).stars.find((q) => q.path === path)!));
    const click = (region: HTMLElement, x: number, y: number, mods: { metaKey?: boolean; ctrlKey?: boolean } = {}) => {
      fireEvent.pointerDown(region, { button: 0, clientX: x, clientY: y, ...mods });
      fireEvent.pointerUp(window, { button: 0, clientX: x, clientY: y });
    };
    const cardTitle = (region: HTMLElement) => region.querySelector(".board-sky-card h3")?.textContent ?? null;
    const status = () => screen.getByRole("status").textContent;

    it("a click on a star selects it and flies there; nothing opens", async () => {
      const { open, region } = setup();
      const p = spot("Old/Archive.md");
      click(region, p.x, p.y);
      expect(open).not.toHaveBeenCalled();
      expect(cardTitle(region)).toBe("Archive");
      await waitFor(() => expect(status()).toBe("Archive selected. Press Enter or click again to open."));
      // Reduced motion: the camera is there at once, the star in the middle.
      expect(region.querySelector('[data-path="Old/Archive.md"]')!.getAttribute("data-current")).toBe("true");
    });

    it("a second click on the selected star opens it once, in the same tab", async () => {
      const { open, region } = setup();
      const p = spot("Old/Archive.md");
      click(region, p.x, p.y);
      await frames(520); // past the double-click window
      click(region, 600, 400);
      expect(open.mock.calls).toEqual([["Old/Archive.md"]]);
    });

    it("a slow double-click opens: the second click within 500 ms and 8 px of the first, wherever the star moved", async () => {
      const { open, region } = setup();
      const p = spot("Old/Archive.md");
      click(region, p.x, p.y);
      // The camera flew to the star: the spot is empty sky now, yet the second click there opens what the first selected.
      click(region, p.x + 3, p.y - 3);
      expect(open.mock.calls).toEqual([["Old/Archive.md"]]);
      // Once open, a third quick click opens nothing more.
      click(region, p.x + 3, p.y - 3);
      expect(open).toHaveBeenCalledTimes(1);
      // Past 500 ms, the same spot (empty sky now) only clears.
      cleanup();
      const again = setup();
      click(again.region, p.x, p.y);
      await frames(520);
      click(again.region, p.x + 3, p.y - 3);
      expect(again.open).not.toHaveBeenCalled();
      expect(cardTitle(again.region)).toBeNull();
    });

    it("a click elsewhere during the flight selects that star or clears; it never opens", async () => {
      reduced = false;
      const { open, region } = setup();
      // No frame has run yet: the camera is still the intro's first one.
      const [a, b] = [spot("Old/Archive.md", fit * 0.55), spot("Ideas.md", fit * 0.55)];
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(8);
      click(region, a.x, a.y);
      click(region, b.x, b.y);
      expect(cardTitle(region)).toBe("Ideas");
      click(region, 2, 2);
      expect(cardTitle(region)).toBeNull();
      await frames(1800); // longer than any flight
      expect(open).not.toHaveBeenCalled();
    });

    it("Cmd/Ctrl+click opens a new tab at once, selected or not", () => {
      const { open, region } = setup();
      const p = spot("Old/Archive.md");
      click(region, p.x, p.y, { metaKey: true });
      expect(open).toHaveBeenLastCalledWith("Old/Archive.md", { newTab: true });
      click(region, p.x, p.y);
      click(region, 600, 400, { ctrlKey: true });
      expect(open.mock.calls).toEqual([["Old/Archive.md", { newTab: true }], ["Old/Archive.md", { newTab: true }]]);
    });

    it("focus does not select: arrowing to a star lights it and shows its card, a click on it then only selects", () => {
      const { open, region } = setup();
      act(() => star("Plan")!.focus());
      expect(cardTitle(region)).toBe("Plan");
      expect(region.querySelector('[data-path="Work/Plan.md"]')!.getAttribute("data-current")).toBe("true");
      // Focus leaves the sky: nothing was selected, so no card stays.
      act(() => star("Plan")!.blur());
      expect(cardTitle(region)).toBeNull();
      act(() => star("Plan")!.focus());
      const p = spot("Work/Plan.md");
      click(region, p.x, p.y);
      expect(open).not.toHaveBeenCalled();
      act(() => (document.activeElement as HTMLElement).blur());
      expect(cardTitle(region)).toBe("Plan");
    });

    it("Enter opens the focused star at once; Cmd/Ctrl+Enter in a new tab; Space selects", () => {
      reduced = false;
      const { open, region } = setup();
      fireEvent.keyDown(star("Plan")!, { key: "Enter" });
      expect(open).toHaveBeenCalledWith("Work/Plan.md");
      fireEvent.keyDown(star("Notes")!, { key: "Enter", metaKey: true });
      expect(open).toHaveBeenLastCalledWith("Work/Notes.md", { newTab: true });
      fireEvent.keyDown(star("Ideas")!, { key: "Enter", ctrlKey: true });
      expect(open).toHaveBeenLastCalledWith("Ideas.md", { newTab: true });
      // Space on a button is a click: it selects.
      fireEvent.click(star("Archive")!);
      expect(open).toHaveBeenCalledTimes(3);
      expect(cardTitle(region)).toBe("Archive");
    });

    it("a screen reader's press on a star button selects it", async () => {
      const { open, region } = setup();
      fireEvent.click(star("Notes")!);
      expect(open).not.toHaveBeenCalled();
      expect(cardTitle(region)).toBe("Notes");
      await waitFor(() => expect(status()).toBe("Notes selected. Press Enter or click again to open."));
      fireEvent.click(star("Notes")!, { metaKey: true });
      expect(open).toHaveBeenCalledWith("Work/Notes.md", { newTab: true });
    });

    it("a double-click on a constellation name or empty sky opens nothing; on a memory it opens it once (RF 4)", () => {
      const card: MemoryCard = { path: "Memory/a.md", title: "Plan first", kind: "preference", agent: "Claude Code", stated: true, stale: false, ageDays: 2, area: null, x: 0, y: 0 };
      const memories: MemoryLayerProps = { cards: [card], links: [{ from: "Memory/a.md", to: "Work/Plan.md" }], dotted: [], badges: [], areas: [], agent: null, onAgent: vi.fn(), onLink: vi.fn(), onTurnIntoPage: vi.fn() };
      const { open, region } = setup({ memories });
      const f = skyLayout(pages, links, NOW).folders.find((x) => x.name === "Work")!;
      const r = (SKY.BAND0 + SKY.BAND1) / 2;
      const name = { x: 600 + Math.cos(f.am) * r * fit, y: 400 + Math.sin(f.am) * r * fit };
      click(region, name.x, name.y);
      click(region, name.x, name.y);
      click(region, 2, 2);
      click(region, 2, 2);
      expect(open).not.toHaveBeenCalled();
      // The mark is where its button is: double-clicked, it opens once.
      const fitAll = within(screen.getByRole("group", { name: "Zoom level" })).getByRole("button", { name: "Whole sky" });
      fireEvent.click(fitAll);
      const mark = screen.getByRole("button", { name: /^Preference memory: Plan first/ });
      const [mx, my] = [parseFloat(mark.style.left) + parseFloat(mark.style.width) / 2, parseFloat(mark.style.top) + parseFloat(mark.style.height) / 2];
      click(region, mx, my);
      click(region, mx, my);
      expect(open.mock.calls).toEqual([["Memory/a.md"]]);
    });

    it("a selected page deleted before the second click does not open, and the status says it is gone (RF 1)", async () => {
      const open = vi.fn();
      const ui = (ps: SkyPage[]) => <SkyView label="Overview" pages={ps} links={links} colors={{}} actions={{ open }} now={NOW} />;
      const { rerender } = render(ui(pages));
      const region = screen.getByRole("application", { name: "Overview" });
      const p = spot("Old/Archive.md");
      click(region, p.x, p.y);
      rerender(ui(pages.filter((q) => q.path !== "Old/Archive.md")));
      click(region, p.x, p.y);
      await waitFor(() => expect(status()).toBe("Archive is no longer here, not opened"));
      expect(open).not.toHaveBeenCalled();
    });

    it("a drag that starts on a star never selects or opens", () => {
      const { open, region } = setup();
      const p = spot("Old/Archive.md");
      fireEvent.pointerDown(region, { button: 0, clientX: p.x, clientY: p.y });
      fireEvent.pointerMove(window, { clientX: p.x + 40, clientY: p.y + 20 });
      fireEvent.pointerUp(window, { button: 0, clientX: p.x + 40, clientY: p.y + 20 });
      expect(open).not.toHaveBeenCalled();
      expect(cardTitle(region)).toBeNull();
    });

    it("Escape clears the selection and its card", () => {
      const { region } = setup();
      const p = spot("Old/Archive.md");
      click(region, p.x, p.y);
      expect(cardTitle(region)).toBe("Archive");
      fireEvent.keyDown(region, { key: "Escape" });
      expect(cardTitle(region)).toBeNull();
      expect(region.querySelector("[data-current]")).toBeNull();
    });

    const openButton = (region: HTMLElement) => region.querySelector<HTMLElement>(".board-sky-card[role=group] button.board-sky-open");

    it("the selected page's card stays at the top right with an Open button; Open opens, Cmd/Ctrl+Open opens a new tab", () => {
      const { open, region } = setup();
      const p = spot("Old/Archive.md");
      click(region, p.x, p.y);
      const group = screen.getByRole("group", { name: "Archive" });
      expect(group.getAttribute("aria-hidden")).toBeNull();
      expect(group.style.right).toBe("16px");
      expect(group.style.top).toBe("16px");
      const btn = within(group).getByRole("button", { name: "Open" });
      fireEvent.click(btn, { metaKey: true });
      expect(open).toHaveBeenLastCalledWith("Old/Archive.md", { newTab: true });
      fireEvent.click(btn);
      expect(open).toHaveBeenLastCalledWith("Old/Archive.md");
    });

    it("hovering another star shows its card for the moment; leaving brings the selected card back", async () => {
      const { region } = setup();
      fireEvent.click(star("Archive")!);
      expect(screen.getByRole("group", { name: "Archive" })).toBeTruthy();
      // Back to the whole sky (the selection stays); the buttons follow the camera on the next frame.
      fireEvent.keyDown(region, { key: "0" });
      await frames();
      expect(screen.getByRole("group", { name: "Archive" })).toBeTruthy();
      const notes = region.querySelector<HTMLElement>('[data-path="Work/Notes.md"]')!;
      const [nx, ny] = [parseFloat(notes.style.left) + parseFloat(notes.style.width) / 2, parseFloat(notes.style.top) + parseFloat(notes.style.height) / 2];
      fireEvent.pointerMove(region, { clientX: nx, clientY: ny });
      expect(cardTitle(region)).toBe("Notes");
      expect(region.querySelector(".board-sky-card")!.getAttribute("aria-hidden")).toBe("true");
      fireEvent.pointerLeave(region);
      await waitFor(() => expect(screen.getByRole("group", { name: "Archive" })).toBeTruthy());
    });

    it("a selected memory's card also offers Open, next to its Link buttons", () => {
      const card: MemoryCard = { path: "Memory/a.md", title: "Plan first", kind: "preference", agent: "Claude Code", stated: true, stale: false, ageDays: 2, area: null, x: 0, y: 0 };
      const dotted: MentionString = { from: "Memory/a.md", to: "Work/Notes.md", name: "Notes", mention: { start: 0, text: "Notes", occurrence: 0 } };
      const memories: MemoryLayerProps = { cards: [card], links: [], dotted: [dotted], badges: [], areas: [], agent: null, onAgent: vi.fn(), onLink: vi.fn(), onTurnIntoPage: vi.fn() };
      const { open } = setup({ memories });
      fireEvent.click(screen.getByRole("button", { name: /^Preference memory: Plan first/ }));
      const group = screen.getByRole("group", { name: /Plan first/ });
      const names = within(group).getAllByRole("button").map((b) => b.textContent);
      expect(names).toEqual(["Open", "Link Notes"]);
      fireEvent.click(within(group).getByRole("button", { name: "Open" }));
      expect(open).toHaveBeenCalledWith("Memory/a.md");
    });

    it("choosing a search result selects it and puts focus on Open; Enter opens; Escape goes back to the search field", () => {
      const { open, region } = setup();
      const box = screen.getByRole("combobox", { name: "Find a page" });
      act(() => box.focus());
      fireEvent.change(box, { target: { value: "arch" } });
      fireEvent.keyDown(box, { key: "Enter" });
      expect(open).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(openButton(region));
      fireEvent.keyDown(document.activeElement!, { key: "Escape" });
      expect(document.activeElement).toBe(box);
      fireEvent.change(box, { target: { value: "arch" } });
      fireEvent.keyDown(box, { key: "Enter" });
      // A button's Enter is its click.
      fireEvent.click(document.activeElement!);
      expect(open).toHaveBeenCalledWith("Old/Archive.md");
    });

    it("Escape in a selected card from a star goes back to that star's button", () => {
      const { region } = setup();
      fireEvent.click(star("Notes")!);
      act(() => star("Notes")!.focus());
      act(() => openButton(region)!.focus());
      fireEvent.keyDown(openButton(region)!, { key: "Escape" });
      expect(document.activeElement).toBe(star("Notes"));
    });

    it("Escape forgets the selecting click: a click on the old spot right after it does not open (review C1)", () => {
      const { open, region } = setup();
      const p = spot("Old/Archive.md");
      click(region, p.x, p.y);
      fireEvent.keyDown(region, { key: "Escape" });
      click(region, p.x + 2, p.y);
      expect(open).not.toHaveBeenCalled();
    });

    it("a drag forgets the selecting click too", () => {
      const { open, region } = setup();
      const p = spot("Old/Archive.md");
      click(region, p.x, p.y);
      fireEvent.pointerDown(region, { button: 0, clientX: 300, clientY: 300 });
      fireEvent.pointerMove(window, { clientX: 340, clientY: 300 });
      fireEvent.pointerUp(window, { button: 0, clientX: 340, clientY: 300 });
      click(region, p.x + 2, p.y);
      expect(open).not.toHaveBeenCalled();
    });

    it("a selected page deleted while its card holds focus: the selection clears, the status says so, focus goes back to search (review I1)", async () => {
      const open = vi.fn();
      const ui = (ps: SkyPage[]) => <SkyView label="Overview" pages={ps} links={links} colors={{}} actions={{ open }} now={NOW} />;
      const { rerender } = render(ui(pages));
      const region = screen.getByRole("application", { name: "Overview" });
      const box = screen.getByRole("combobox", { name: "Find a page" });
      act(() => box.focus());
      fireEvent.change(box, { target: { value: "arch" } });
      fireEvent.keyDown(box, { key: "Enter" });
      expect(document.activeElement?.textContent).toBe("Open");
      rerender(ui(pages.filter((q) => q.path !== "Old/Archive.md")));
      await waitFor(() => expect(status()).toBe("Archive is no longer here, not opened"));
      expect(cardTitle(region)).toBeNull();
      expect(document.activeElement).toBe(box);
      expect(open).not.toHaveBeenCalled();
    });

    it("the pointer still on the star it just selected: the card is the fixed one, with Open (review I2)", () => {
      const { region } = setup();
      const p = spot("Old/Archive.md");
      fireEvent.pointerMove(region, { clientX: p.x, clientY: p.y });
      click(region, p.x, p.y);
      // Reduced motion: the camera is on it now; the pointer moves onto it where it is drawn.
      fireEvent.pointerMove(region, { clientX: 600, clientY: 400 });
      const group = screen.getByRole("group", { name: "Archive" });
      expect(group.style.right).toBe("16px");
      expect(within(group).getByRole("button", { name: "Open" })).toBeTruthy();
    });

    it("Enter on the sky opens the page a click selected, as the status says (review minor)", () => {
      const { open, region } = setup();
      const p = spot("Old/Archive.md");
      click(region, p.x, p.y);
      fireEvent.keyDown(region, { key: "Enter" });
      expect(open).toHaveBeenCalledWith("Old/Archive.md");
      fireEvent.keyDown(region, { key: "Enter", metaKey: true });
      expect(open).toHaveBeenLastCalledWith("Old/Archive.md", { newTab: true });
    });

    it("axe: no violations with a selected card open", async () => {
      const { region } = setup();
      fireEvent.click(star("Plan")!);
      expect(openButton(region)).not.toBeNull();
      expect(await axeViolations(region)).toEqual([]);
    });
  });

  it("the day is read again when the window comes back, since timers do not count time asleep", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      vi.setSystemTime(new Date(2026, 11, 15, 23));
      render(<SkyView label="Overview" pages={pages} links={links} colors={{}} actions={{ open: vi.fn() }} />);
      expect(star("Ideas")!.getAttribute("aria-label")).toMatch(/edited today$/);
      // Asleep until 08:00: the clock moved, no timer fired.
      vi.setSystemTime(new Date(2026, 11, 16, 8));
      act(() => void document.dispatchEvent(new Event("visibilitychange")));
      expect(star("Ideas")!.getAttribute("aria-label")).toMatch(/edited yesterday$/);
      vi.setSystemTime(new Date(2026, 11, 17, 8));
      act(() => void window.dispatchEvent(new Event("focus")));
      expect(star("Ideas")!.getAttribute("aria-label")).toMatch(/edited 2 days ago$/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("the edited times and Today follow the clock past midnight, with no change to the data", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      vi.setSystemTime(new Date(2026, 11, 15, 23, 59));
      render(<SkyView label="Overview" pages={pages} links={links} colors={{}} actions={{ open: vi.fn() }} />);
      expect(star("Ideas")!.getAttribute("aria-label")).toMatch(/edited today$/);
      await act(() => vi.advanceTimersByTimeAsync(2 * 60_000));
      expect(star("Ideas")!.getAttribute("aria-label")).toMatch(/edited yesterday$/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("search finds any page, even one out of view: ArrowDown and Enter select the chosen one, Cmd/Ctrl+Enter opens a new tab, Esc clears", async () => {
    const { open, region } = setup();
    for (let i = 0; i < 10; i++) fireEvent.keyDown(region, { key: "+" });
    await waitFor(() => expect(star("Archive")).toBeNull());
    const box = screen.getByRole("combobox", { name: "Find a page" });
    fireEvent.keyDown(region, { key: "/" });
    expect(document.activeElement).toBe(box);
    fireEvent.change(box, { target: { value: "a" } });
    const list = screen.getByRole("listbox", { name: "Pages found" });
    expect(within(list).getAllByRole("option").map((o) => o.querySelector(".board-sky-option")!.textContent)).toEqual(["Archive", "Ideas", "Plan"]);
    // Each result shows its folder path, so pages with one title tell apart.
    expect(within(list).getAllByRole("option").map((o) => o.querySelector("small")!.textContent)).toEqual(["Old", "Top level", "Work"]);
    expect(box.getAttribute("aria-expanded")).toBe("true");
    expect(box.getAttribute("aria-activedescendant")).toBe(within(list).getAllByRole("option")[0]!.id);
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "Enter" });
    // Enter selects the page and flies there; it does not open it.
    expect(open).not.toHaveBeenCalled();
    expect(region.querySelector(".board-sky-card h3")?.textContent).toBe("Plan");
    fireEvent.change(box, { target: { value: "arch" } });
    fireEvent.keyDown(box, { key: "Enter", metaKey: true });
    expect(open).toHaveBeenLastCalledWith("Old/Archive.md", { newTab: true });
    fireEvent.change(box, { target: { value: "zzz" } });
    expect(screen.getByText("No page matches.")).toBeTruthy();
    fireEvent.keyDown(box, { key: "Escape" });
    expect((box as HTMLInputElement).value).toBe("");
  });

  it("a star the filters leave out is not drawn, has no button and is not found", () => {
    setup({ shown: new Set(["Work/Plan.md", "Work/Notes.md"]) });
    expect(star("Archive")).toBeNull();
    expect(star("Ideas")).toBeNull();
    expect(star("Plan")).toBeTruthy();
    fireEvent.change(screen.getByRole("combobox", { name: "Find a page" }), { target: { value: "arch" } });
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    // Links to a hidden page are not counted as shown ones, but the name still says how many it has.
    expect(star("Plan")!.getAttribute("aria-label")).toMatch(/2 links/);
  });

  it("the level buttons say which level shows and fly to it", async () => {
    setup();
    const group = screen.getByRole("group", { name: "Zoom level" });
    const pressed = () => within(group).getAllByRole("button").filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.textContent);
    expect(pressed()).toEqual(["Whole sky"]);
    fireEvent.click(within(group).getByRole("button", { name: "Scrolls" }));
    await waitFor(() => expect(pressed()).toEqual(["Scrolls"]));
    fireEvent.click(within(group).getByRole("button", { name: "Stars" }));
    await waitFor(() => expect(pressed()).toEqual(["Stars"]));
    fireEvent.click(within(group).getByRole("button", { name: "Whole sky" }));
    await waitFor(() => expect(pressed()).toEqual(["Whole sky"]));
  });

  it("memories are marks with buttons named by their card; focused, the card offers Link for each mention", () => {
    const card: MemoryCard = { path: "Memory/a.md", title: "Plan first", kind: "preference", agent: "Claude Code", stated: true, stale: false, ageDays: 2, area: null, x: 0, y: 0 };
    const dotted: MentionString = { from: "Memory/a.md", to: "Work/Notes.md", name: "Notes", mention: { start: 0, text: "Notes", occurrence: 0 } };
    const onLink = vi.fn();
    const memories: MemoryLayerProps = { cards: [card], links: [{ from: "Memory/a.md", to: "Work/Plan.md" }], dotted: [dotted], badges: [], areas: [], agent: null, onAgent: vi.fn(), onLink, onTurnIntoPage: vi.fn() };
    const { open } = setup({ memories });
    const mark = screen.getByRole("button", { name: "Preference memory: Plan first, from Claude Code, 2 days old" });
    act(() => mark.focus());
    const link = within(screen.getByRole("group", { name: /Plan first/ })).getByRole("button", { name: "Link Notes" });
    fireEvent.click(link);
    expect(onLink).toHaveBeenCalledWith(dotted);
    fireEvent.keyDown(mark, { key: "Enter" });
    expect(open).toHaveBeenCalledWith("Memory/a.md");
  });

  it("Escape in a memory's card, or a link made from it, puts focus back on the memory's mark", () => {
    const card: MemoryCard = { path: "Memory/a.md", title: "Plan first", kind: "preference", agent: "Claude Code", stated: true, stale: false, ageDays: 2, area: null, x: 0, y: 0 };
    const dotted: MentionString = { from: "Memory/a.md", to: "Work/Notes.md", name: "Notes", mention: { start: 0, text: "Notes", occurrence: 0 } };
    const memories: MemoryLayerProps = { cards: [card], links: [], dotted: [dotted], badges: [], areas: [], agent: null, onAgent: vi.fn(), onLink: vi.fn(), onTurnIntoPage: vi.fn() };
    const ui = (m: MemoryLayerProps) => <SkyView label="Overview" pages={pages} links={links} colors={{}} actions={{ open: vi.fn() }} now={NOW} memories={m} />;
    const { rerender } = render(ui(memories));
    const mark = () => screen.getByRole("button", { name: /^Preference memory: Plan first,/ });
    const link = () => within(screen.getByRole("group", { name: /Plan first/ })).getByRole("button", { name: "Link Notes" });
    act(() => mark().focus());
    act(() => link().focus());
    fireEvent.keyDown(link(), { key: "Escape" });
    expect(document.activeElement).toBe(mark());
    expect(screen.getByRole("group", { name: /Plan first/ })).toBeTruthy(); // the card stays while its mark has focus
    act(() => link().focus());
    fireEvent.click(link());
    rerender(ui({ ...memories, dotted: [dotted] })); // a refresh before the mentions are matched again: focus stays
    expect(document.activeElement).toBe(link());
    rerender(ui({ ...memories, dotted: [] })); // linked: the mention and its button are gone
    expect(document.activeElement).toBe(mark());
  });

  it("draws on demand while the window is not focused: once the intro has run, no frame is asked for while nothing changes", async () => {
    reduced = false;
    let draws = 0;
    const raf = vi.spyOn(window, "requestAnimationFrame");
    setup({ onDraw: () => void draws++ });
    // The intro runs for under 4 s, then the sky is still.
    await waitFor(
      async () => {
        const before = draws;
        await frames(150);
        expect(draws).toBe(before);
      },
      { timeout: 7000 },
    );
    expect(draws).toBeGreaterThan(1);
    const asked = raf.mock.calls.length;
    await frames(400);
    expect(raf.mock.calls.length).toBe(asked);
    // A pointer over empty sky changes nothing and asks for nothing.
    fireEvent.pointerMove(screen.getByRole("application", { name: "Overview" }), { clientX: 2, clientY: 2 });
    await frames(100);
    expect(raf.mock.calls.length).toBe(asked);
    // A key that zooms asks for frames while the zoom eases, then stops again.
    fireEvent.keyDown(screen.getByRole("application", { name: "Overview" }), { key: "+" });
    await waitFor(() => expect(raf.mock.calls.length).toBeGreaterThan(asked));
    await waitFor(
      async () => {
        const before = raf.mock.calls.length;
        await frames(150);
        expect(raf.mock.calls.length).toBe(before);
      },
      { timeout: 4000 },
    );
  });
  it("one button cap counts pages and memories together, keeps the focused one and says how many are in view", () => {
    const card = (i: number): MemoryCard => ({ path: `Memory/m${i}.md`, title: `Memory ${i}`, kind: "note", agent: "Claude Code", stated: true, stale: false, ageDays: 1, area: null, x: 0, y: 0 });
    const cards = Array.from({ length: 410 }, (_, i) => card(i));
    const memories: MemoryLayerProps = { cards, links: [], dotted: [], badges: [], areas: [], agent: null, onAgent: vi.fn(), onLink: vi.fn(), onTurnIntoPage: vi.fn() };
    const { region } = setup({ memories });
    expect(stars(region).length).toBe(400);
    expect(stars(region).filter((b) => b.dataset.kind === "star")).toHaveLength(4); // pages first
    // For screen readers; the eyes get the short line under the sky.
    expect(screen.getByText(/414 pages and memories in view, 400 have buttons/).classList.contains("sr-only")).toBe(true);
    expect(screen.getByText(/Today is at the Moon/).classList.contains("sr-only")).toBe(false);
    const last = stars(region).find((b) => b.dataset.kind === "memory")!;
    act(() => last.focus());
    expect(stars(region).some((b) => b.dataset.path === last.dataset.path)).toBe(true);
    expect(stars(region).length).toBe(400);
  });

  it("the region's description carries the button count; a zoom that crosses the cap says it once in the status", async () => {
    const card = (i: number): MemoryCard => ({ path: `Memory/m${i}.md`, title: `Memory ${i}`, kind: "note", agent: "Claude Code", stated: true, stale: false, ageDays: 1, area: null, x: 0, y: 0 });
    const memories: MemoryLayerProps = { cards: Array.from({ length: 410 }, (_, i) => card(i)), links: [], dotted: [], badges: [], areas: [], agent: null, onAgent: vi.fn(), onLink: vi.fn(), onTurnIntoPage: vi.fn() };
    const { region } = setup({ memories });
    const count = /pages and memories in view, 400 have buttons/;
    const described = () => (region.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
    expect(described()).toMatch(count);
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("");
    // Zoomed in past the memories round the Moon: under the cap, nothing said, nor in the description.
    for (let i = 0; i < 8; i++) fireEvent.keyDown(region, { key: "+" });
    await frames(200);
    expect(described()).not.toMatch(count);
    expect(status.textContent).toBe("");
    // Back to the whole sky: over the cap again, said once.
    fireEvent.keyDown(region, { key: "0" });
    await waitFor(() => expect(status.textContent).toMatch(count));
    expect(described()).toMatch(count);
    expect(screen.getAllByText(count)).toHaveLength(2); // the status and the description's hidden text, never two live
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("a focused memory that falls beyond the button cap keeps its button and its focus", () => {
    const card = (i: number): MemoryCard => ({ path: `Memory/m${i}.md`, title: `Memory ${i}`, kind: "note", agent: "Claude Code", stated: true, stale: false, ageDays: 1, area: null, x: 0, y: 0 });
    const layer = (cards: MemoryCard[]): MemoryLayerProps => ({ cards, links: [], dotted: [], badges: [], areas: [], agent: null, onAgent: vi.fn(), onLink: vi.fn(), onTurnIntoPage: vi.fn() });
    const ui = (m: MemoryLayerProps) => <SkyView label="Overview" pages={pages} links={links} colors={{}} actions={{ open: vi.fn() }} now={NOW} memories={m} />;
    const focused = card(999);
    const { rerender } = render(ui(layer([focused])));
    const region = screen.getByRole("application", { name: "Overview" });
    const button = () => stars(region).find((b) => b.dataset.path === focused.path);
    act(() => button()!.focus());
    // 409 memories now come before it: without focus it would be far past the 400th button.
    rerender(ui(layer([...Array.from({ length: 409 }, (_, i) => card(i)), focused])));
    expect(stars(region).length).toBe(400);
    expect(stars(region).filter((b) => b.dataset.kind === "memory").map((b) => b.dataset.path)).not.toContain("Memory/m400.md");
    expect(button()).toBeDefined();
    expect(document.activeElement).toBe(button());
  });

  it("keyboard focus on a memory wins over the pointer hovering it: its Link stays reachable and the card stays put", () => {
    const card: MemoryCard = { path: "Memory/a.md", title: "Plan first", kind: "preference", agent: "Claude Code", stated: true, stale: false, ageDays: 2, area: null, x: 0, y: 0 };
    const dotted: MentionString = { from: "Memory/a.md", to: "Work/Notes.md", name: "Notes", mention: { start: 0, text: "Notes", occurrence: 0 } };
    const memories: MemoryLayerProps = { cards: [card], links: [], dotted: [dotted], badges: [], areas: [], agent: null, onAgent: vi.fn(), onLink: vi.fn(), onTurnIntoPage: vi.fn() };
    const { region } = setup({ memories });
    const mark = screen.getByRole("button", { name: /^Preference memory: Plan first,/ });
    act(() => mark.focus());
    const x = parseFloat(mark.style.left) + 12;
    const y = parseFloat(mark.style.top) + 12;
    fireEvent.pointerMove(region, { clientX: x, clientY: y });
    const group = screen.getByRole("group", { name: /Plan first/ });
    expect(group.hasAttribute("data-fixed")).toBe(true);
    const link = within(group).getByRole("button", { name: "Link Notes" });
    expect(link.tabIndex).toBe(0);
    act(() => link.focus());
    fireEvent.pointerMove(region, { clientX: x + 1, clientY: y });
    expect(screen.getByRole("group", { name: /Plan first/ }).hasAttribute("data-fixed")).toBe(true);
  });

  it("Cmd/Ctrl+click on a star deleted during the press opens nothing: the click is picked at release", () => {
    const open = vi.fn();
    const ui = (ps: SkyPage[]) => <SkyView label="Overview" pages={ps} links={links} colors={{}} actions={{ open }} now={NOW} />;
    const { rerender } = render(ui(pages));
    const region = screen.getByRole("application", { name: "Overview" });
    const fit = fitScale(1200, 800);
    const at = skyLayout(pages, links, NOW).stars.find((s) => s.path === "Old/Archive.md")!;
    const p = toScreen({ x: 0, y: 0, s: fit }, { w: 1200, h: 800, fit }, at.x, at.y);
    for (const mods of [{ metaKey: true }, { ctrlKey: true }, {}]) {
      rerender(ui(pages));
      fireEvent.pointerDown(region, { button: 0, clientX: p.x, clientY: p.y, ...mods });
      rerender(ui(pages.filter((q) => q.path !== "Old/Archive.md")));
      fireEvent.pointerUp(window, { button: 0, clientX: p.x, clientY: p.y });
    }
    // Nothing opens, not even a neighbour that the release now lands on.
    expect(open).not.toHaveBeenCalled();
  });

  it("a star replaced during the press by another at the same spot: the release opens neither", () => {
    const open = vi.fn();
    const ui = (ps: SkyPage[]) => <SkyView label="Overview" pages={ps} links={links} colors={{}} actions={{ open }} now={NOW} />;
    const fit = fitScale(1200, 800);
    const shown = (ps: SkyPage[], path: string) => {
      const at = skyLayout(ps, links, NOW).stars.find((s) => s.path === path)!;
      return toScreen({ x: 0, y: 0, s: fit }, { w: 1200, h: 800, fit }, at.x, at.y);
    };
    const p = shown(pages, "Old/Archive.md");
    const rest = pages.filter((q) => q.path !== "Old/Archive.md");
    // A page in the same folder and age whose star lands within a pixel of the deleted one.
    const next = Array.from({ length: 5000 }, (_, i) => page(`Old/N${i}.md`, `N${i}`, 400)).find((n) => {
      const q = shown([...rest, n], n.path);
      return Math.hypot(q.x - p.x, q.y - p.y) < 1;
    })!;
    expect(next).toBeDefined();
    const { rerender } = render(ui(pages));
    const region = screen.getByRole("application", { name: "Overview" });
    fireEvent.pointerDown(region, { button: 0, clientX: p.x, clientY: p.y, metaKey: true });
    rerender(ui([...rest, next]));
    fireEvent.pointerUp(window, { button: 0, clientX: p.x, clientY: p.y });
    expect(open).not.toHaveBeenCalled();
  });

  it("Escape with focus on the toolbar closes a pointer preview, and a move within the same star keeps it closed", () => {
    render(<SkyView label="Overview" pages={pages} links={links} colors={{}} actions={{ open: vi.fn() }} now={NOW} />);
    const region = screen.getByRole("application", { name: "Overview" });
    const card = () => region.querySelector(".board-sky-card");
    const fit = fitScale(1200, 800);
    const at = skyLayout(pages, links, NOW).stars.find((s) => s.path === "Old/Archive.md")!;
    const p = toScreen({ x: 0, y: 0, s: fit }, { w: 1200, h: 800, fit }, at.x, at.y);
    fireEvent.pointerMove(region, { clientX: p.x, clientY: p.y });
    expect(card()).not.toBeNull();
    const whole = within(screen.getByRole("group", { name: "Zoom level" })).getByRole("button", { name: "Whole sky" });
    act(() => whole.focus());
    fireEvent.keyDown(whole, { key: "Escape" });
    expect(card()).toBeNull();
    fireEvent.pointerMove(region, { clientX: p.x + 1, clientY: p.y });
    expect(card()).toBeNull();
  });

  it("the pointer preview can be reached: it stays put a moment after the star, while the pointer is on it, then goes (WCAG 1.4.13)", async () => {
    const { region } = setup();
    const card = () => region.querySelector<HTMLElement>(".board-sky-card");
    const fit = fitScale(1200, 800);
    const at = skyLayout(pages, links, NOW).stars.find((s) => s.path === "Old/Archive.md")!;
    const p = toScreen({ x: 0, y: 0, s: fit }, { w: 1200, h: 800, fit }, at.x, at.y);
    fireEvent.pointerMove(region, { clientX: p.x, clientY: p.y });
    const placed = card()!.style.cssText;
    expect(card()!.querySelector("h3")!.textContent).toBe("Archive");
    // Off the star, toward the card: it stays where it was, and stays while the pointer is on it.
    fireEvent.pointerMove(region, { clientX: p.x + 40, clientY: p.y + 40 });
    expect(card()?.style.cssText).toBe(placed);
    fireEvent.pointerEnter(card()!);
    await frames(HOVER_GRACE_MS + 200);
    expect(card()?.style.cssText).toBe(placed);
    // Off the card (and on no star): it goes after the grace.
    fireEvent.pointerLeave(card()!);
    expect(card()).not.toBeNull();
    await frames(HOVER_GRACE_MS + 200);
    expect(card()).toBeNull();
    // Leaving the star for empty sky without reaching the card: gone after the grace too.
    fireEvent.pointerMove(region, { clientX: p.x, clientY: p.y });
    expect(card()).not.toBeNull();
    fireEvent.pointerMove(region, { clientX: 2, clientY: 2 });
    await frames(HOVER_GRACE_MS + 200);
    expect(card()).toBeNull();
  });

  it("a constellation's preview goes outside the band, clear of the names; a star's beside the pointer", () => {
    const view = { w: 1440, h: 860 };
    const fit = fitScale(view.w, view.h);
    const band = { x: 720, y: 430, r0: SKY.BAND0 * fit, r1: SKY.BAND1 * fit };
    const card = { w: 240, h: 170 };
    for (const am of [-0.4, 0.5, 2.6, -2.2]) {
      const pointer = { x: band.x + Math.cos(am) * (band.r0 + band.r1) / 2, y: band.y + Math.sin(am) * (band.r0 + band.r1) / 2 };
      const { left, top } = cardPlace(pointer, view, card, band, am);
      // Wholly outside the band, or (a name at the top, with no room above it) wholly inside it.
      const near = Math.hypot(Math.max(left, Math.min(band.x, left + card.w)) - band.x, Math.max(top, Math.min(band.y, top + card.h)) - band.y);
      const far = Math.max(...[left, left + card.w].flatMap((x) => [top, top + card.h].map((y) => Math.hypot(x - band.x, y - band.y))));
      expect(near >= band.r1 + 15 || far <= band.r0 - 8).toBe(true);
      expect(left).toBeGreaterThanOrEqual(12);
      expect(left + card.w).toBeLessThanOrEqual(view.w - 12);
    }
    expect(cardPlace({ x: 100, y: 100 }, view, card, null)).toEqual({ left: 118, top: 118 });
  });

  it("the hub: the most linked page of the last 30 days, the newer on a tie; else the most recent; the same whatever the order", () => {
    const st = (path: string, days: number, x = 0, y = 0): SkyStar => ({ path, title: path, folder: "", x, y, ang: 0, rad: 0, days, degree: 0, band: 1 });
    const [a, b, c, old, lone] = [st("a", 5), st("b", 2), st("c", 9), st("old", 40), st("lone", 0.5)];
    const nb = new Map<string, SkyStar[]>([["a", [c, old]], ["b", [c, old]], ["c", [a, b]], ["old", [a, b, c]]]);
    // a, b and c have two links each and b is the newest of them; old has three but is 40 days old; lone has none.
    const all = [a, b, c, old, lone];
    for (let i = 0; i < all.length; i++) expect(skyHub([...all.slice(i), ...all.slice(0, i)].reverse(), nb)?.path).toBe("b");
    expect(skyHub([old, a], new Map([["old", [a]]]))?.path).toBe("a"); // no link in 30 days: the most recent
    expect(skyHub([lone], new Map())?.path).toBe("lone");
    expect(skyHub([], new Map())).toBeUndefined();
    // Its group: the hub and its 12 nearest spokes.
    const far = Array.from({ length: 20 }, (_, i) => st(`s${i}`, 3, (i + 1) * 100, 0));
    const g = hubGroup(st("h", 1), new Map([["h", [...far].reverse()]]));
    expect(g.map((p) => p.path)).toEqual(["h", ...far.slice(0, GROUP_SPOKES).map((p) => p.path)]);
  });

  it("the Stars fit the hub's group in about 70 % of the stage, hub and spokes on screen; the Scrolls never move away from the hub", () => {
    const view = { w: 1440, h: 860 };
    const fit = fitScale(view.w, view.h);
    const f = { ...view, fit };
    const on = (c: { x: number; y: number; s: number }, p: { x: number; y: number }, m = 0) => {
      const q = toScreen(c, f, p.x, p.y);
      return q.x >= m && q.x <= view.w - m && q.y >= m && q.y <= view.h - m;
    };
    const hub = { x: -1500, y: 200 };
    for (const spokes of [
      [{ x: -1300, y: 300 }, { x: -1900, y: -100 }, { x: -1450, y: 650 }], // round the hub
      [{ x: -800, y: 200 }, { x: -700, y: 500 }, { x: -900, y: -100 }], // all to one side
      [{ x: 2500, y: -2500 }], // far: the Stars' least scale cannot hold it
    ]) {
      const stars = groupFrame(hub, spokes, "stars", fit, view);
      expect(stars.s).toBeGreaterThanOrEqual(fit * 2.2);
      expect(stars.s).toBeLessThan(1);
      expect(on(stars, hub, 0.15 * Math.min(view.w, view.h) - 1)).toBe(true);
      const scrolls = groupFrame(hub, spokes, "scrolls", fit, view);
      expect(scrolls.s).toBeCloseTo(1.3, 6);
      expect(on(scrolls, hub, 100)).toBe(true);
      // Stars → Scrolls: the camera moves toward the hub on each axis, or not at all.
      for (const k of ["x", "y"] as const) expect((scrolls[k] - stars[k]) * (hub[k] - stars[k])).toBeGreaterThanOrEqual(-1e-9);
      if (spokes.length > 1) {
        for (const p of spokes) expect(on(stars, p)).toBe(true);
        const xs = [hub, ...spokes].map((p) => toScreen(stars, f, p.x, p.y).x);
        const ys = [hub, ...spokes].map((p) => toScreen(stars, f, p.x, p.y).y);
        // About 70 % of the stage, less only where the Stars' greatest scale stops it.
        const fill = Math.max((Math.max(...xs) - Math.min(...xs)) / view.w, (Math.max(...ys) - Math.min(...ys)) / view.h);
        expect(fill).toBeLessThanOrEqual(0.7 + 1e-9);
        if (stars.s < 0.95) expect(fill).toBeCloseTo(0.7, 6);
      }
    }
    // A box that fits at the Scrolls' scale: the same centre at both levels.
    const close = [{ x: -1450, y: 230 }];
    const [a, b] = [groupFrame(hub, close, "stars", fit, view), groupFrame(hub, close, "scrolls", fit, view)];
    expect([b.x, b.y]).toEqual([a.x, a.y]);
    // One page: centred on it at the Stars' usual scale.
    expect(groupFrame(hub, [], "stars", fit, view)).toEqual({ ...hub, s: levelScale("stars", fit) });
  });

  it("Stars then Scrolls frame the hub's group without a sideways jump, and Whole sky → Scrolls lands where Stars → Scrolls does", async () => {
    const { region } = setup();
    const levels = within(screen.getByRole("group", { name: "Zoom level" }));
    const centre = (path: string) => {
      const b = stars(region).find((x) => x.dataset.path === path);
      if (!b) return undefined;
      const [l, t, w, h] = ["left", "top", "width", "height"].map((k) => parseFloat(b.style.getPropertyValue(k))) as [number, number, number, number];
      return { x: l + w / 2, y: t + h / 2 };
    };
    const inView = (p?: { x: number; y: number }) => !!p && p.x >= 0 && p.x <= 1200 && p.y >= 0 && p.y <= 800;
    fireEvent.click(levels.getByRole("button", { name: "Stars" }));
    await frames();
    // Plan (2 links, 3 days) is the hub; Notes and Ideas its spokes.
    const s1 = centre("Work/Plan.md")!;
    for (const p of ["Work/Plan.md", "Work/Notes.md", "Ideas.md"]) expect(inView(centre(p))).toBe(true);
    fireEvent.click(levels.getByRole("button", { name: "Scrolls" }));
    await frames();
    const s2 = centre("Work/Plan.md")!;
    expect(inView(s2)).toBe(true);
    // The hub stays on its side of the middle: the camera moved toward it, not past it.
    expect((s2.x - 600) * (s1.x - 600)).toBeGreaterThanOrEqual(-1);
    expect((s2.y - 400) * (s1.y - 400)).toBeGreaterThanOrEqual(-1);
    fireEvent.click(levels.getByRole("button", { name: "Whole sky" }));
    await frames();
    fireEvent.click(levels.getByRole("button", { name: "Scrolls" }));
    await frames();
    expect(centre("Work/Plan.md")!.x).toBeCloseTo(s2.x, 3);
    expect(centre("Work/Plan.md")!.y).toBeCloseTo(s2.y, 3);
  });

  it("the levels with no links, one page, or none: the most recent page in the middle, and no error", async () => {
    const middle = async (label: string, list: SkyPage[], path: string) => {
      render(<SkyView label={label} pages={list} links={[]} colors={{}} actions={{ open: vi.fn() }} now={NOW} />);
      const region = screen.getByRole("application", { name: label });
      for (const l of ["Stars", "Scrolls"]) {
        fireEvent.click(within(screen.getByRole("group", { name: "Zoom level" })).getByRole("button", { name: l }));
        await frames();
        const b = stars(region).find((x) => x.dataset.path === path)!;
        expect(parseFloat(b.style.left) + parseFloat(b.style.width) / 2).toBeCloseTo(600, 3);
        expect(parseFloat(b.style.top) + parseFloat(b.style.height) / 2).toBeCloseTo(400, 3);
      }
      cleanup();
    };
    // No links: the newest page, even in the smaller constellation.
    await middle("Unlinked", [page("Big/x.md", "X", 5), page("Big/y.md", "Y", 6), page("Small/z.md", "Z", 1)], "Small/z.md");
    await middle("One", [page("Solo.md", "Solo", 100)], "Solo.md");
    render(<SkyView label="None" pages={[]} links={[]} colors={{}} actions={{ open: vi.fn() }} now={NOW} />);
    for (const l of ["Stars", "Scrolls", "Whole sky"]) fireEvent.click(within(screen.getByRole("group", { name: "Zoom level" })).getByRole("button", { name: l }));
    await frames();
    expect(screen.getByRole("application", { name: "None" })).toBeDefined();
  });

  it("the Stars from the whole sky never land with every page off screen", async () => {
    const two = [page("B/0.md", "Zero", 0), page("B/1.md", "One", 1), page("A/x.md", "Far", 300)];
    render(<SkyView label="Overview" pages={two} links={[{ from: "B/0.md", to: "B/1.md" }]} colors={{}} actions={{ open: vi.fn() }} now={NOW} />);
    const region = screen.getByRole("application", { name: "Overview" });
    fireEvent.click(within(screen.getByRole("group", { name: "Zoom level" })).getByRole("button", { name: "Stars" }));
    await frames();
    const on = stars(region).filter((b) => {
      const [l, t] = [parseFloat(b.style.left), parseFloat(b.style.top)];
      return l > -20 && l < 1200 && t > -20 && t < 800;
    });
    expect(on.length).toBeGreaterThan(0);
  });

  it("the Scrolls from the whole sky go to this week's page, not an older one nearer the spot they aim at", async () => {
    const big = [page("Big/0.md", "Today page", 0), page("Big/Old.md", "Old page", 8), ...[2, 3, 4].map((i) => page(`Big/${i}.md`, `P${i}`, 30 * i)), page("Small/a.md", "A", 50)];
    render(<SkyView label="Overview" pages={big} links={[]} colors={{}} actions={{ open: vi.fn() }} now={NOW} />);
    const region = screen.getByRole("application", { name: "Overview" });
    fireEvent.click(within(screen.getByRole("group", { name: "Zoom level" })).getByRole("button", { name: "Scrolls" }));
    await frames();
    const b = stars(region).find((x) => x.dataset.path === "Big/0.md");
    expect(b).toBeDefined();
    const [l, t, w, h] = ["left", "top", "width", "height"].map((k) => parseFloat(b!.style.getPropertyValue(k))) as [number, number, number, number];
    expect(l >= 0 && t >= 0 && l + w <= 1200 && t + h <= 800).toBe(true);
  });

  it("Escape during a zoom keeps the preview closed when the camera settles, until the pointer moves", async () => {
    const { region } = setup();
    const card = () => region.querySelector(".board-sky-card");
    const fit = fitScale(1200, 800);
    const at = skyLayout(pages, links, NOW).stars.find((s) => s.path === "Old/Archive.md")!;
    const p = toScreen({ x: 0, y: 0, s: fit }, { w: 1200, h: 800, fit }, at.x, at.y);
    fireEvent.pointerMove(region, { clientX: p.x, clientY: p.y });
    expect(card()).not.toBeNull();
    fireEvent.keyDown(region, { key: "+" });
    fireEvent.keyDown(region, { key: "Escape" });
    await frames(120);
    expect(card()).toBeNull();
    fireEvent.pointerMove(region, { clientX: p.x + 1, clientY: p.y });
    await frames(HOVER_GRACE_MS + 100);
    expect(card()).not.toBeNull();
  });

  it("the cap message goes from the status once a zoom brings the stars in view back under the cap", async () => {
    const card = (i: number): MemoryCard => ({ path: `Memory/m${i}.md`, title: `Memory ${i}`, kind: "note", agent: "Claude Code", stated: true, stale: false, ageDays: 1, area: null, x: 0, y: 0 });
    const memories: MemoryLayerProps = { cards: Array.from({ length: 410 }, (_, i) => card(i)), links: [], dotted: [], badges: [], areas: [], agent: null, onAgent: vi.fn(), onLink: vi.fn(), onTurnIntoPage: vi.fn() };
    const { region } = setup({ memories });
    const status = screen.getByRole("status");
    for (let i = 0; i < 8; i++) fireEvent.keyDown(region, { key: "+" });
    await frames(200);
    fireEvent.keyDown(region, { key: "0" });
    await waitFor(() => expect(status.textContent).toMatch(/400 have buttons/));
    for (let i = 0; i < 8; i++) fireEvent.keyDown(region, { key: "+" });
    await frames(200);
    expect(status.textContent).toBe("");
  });

  it("a cap message still waiting to be said goes when the view comes back under the cap before it is said", async () => {
    const card = (i: number): MemoryCard => ({ path: `Memory/m${i}.md`, title: `Memory ${i}`, kind: "note", agent: "Claude Code", stated: true, stale: false, ageDays: 1, area: null, x: 0, y: 0 });
    const memories: MemoryLayerProps = { cards: Array.from({ length: 450 }, (_, i) => card(i)), links: [], dotted: [], badges: [], areas: [], agent: null, onAgent: vi.fn(), onLink: vi.fn(), onTurnIntoPage: vi.fn() };
    setup({ memories });
    const status = screen.getByRole("status");
    const levels = within(screen.getByRole("group", { name: "Zoom level" }));
    fireEvent.click(levels.getByRole("button", { name: "Scrolls" }));
    await frames(200);
    expect(status.textContent).toBe("");
    // Whole sky (capped: its message is queued), then back to the Scrolls inside the 100 ms.
    fireEvent.click(levels.getByRole("button", { name: "Whole sky" }));
    await frames(40);
    fireEvent.click(levels.getByRole("button", { name: "Scrolls" }));
    for (let i = 0; i < 10; i++) {
      await frames(30);
      expect(status.textContent).toBe("");
    }
  });

  it("after a drag, what is under the pointer where it let go takes the preview", async () => {
    const { region } = setup();
    const card = () => region.querySelector(".board-sky-card");
    const fit = fitScale(1200, 800);
    const at = skyLayout(pages, links, NOW).stars.find((s) => s.path === "Old/Archive.md")!;
    const p = toScreen({ x: 0, y: 0, s: fit }, { w: 1200, h: 800, fit }, at.x, at.y);
    // Drag the star itself 60 px: it ends under the pointer, where no hover was while dragging.
    fireEvent.pointerDown(region, { button: 0, clientX: p.x, clientY: p.y });
    fireEvent.pointerMove(window, { clientX: p.x + 30, clientY: p.y });
    fireEvent.pointerMove(window, { clientX: p.x + 60, clientY: p.y });
    fireEvent.pointerUp(window, { button: 0, clientX: p.x + 60, clientY: p.y });
    await frames(120);
    expect(card()?.querySelector("h3")?.textContent).toBe("Archive");
  });

  it("a drag's preview is picked where the pointer let go, not where it last moved", async () => {
    const { region } = setup();
    const card = () => region.querySelector(".board-sky-card");
    const fit = fitScale(1200, 800);
    const at = skyLayout(pages, links, NOW).stars.find((s) => s.path === "Old/Archive.md")!;
    const p = toScreen({ x: 0, y: 0, s: fit }, { w: 1200, h: 800, fit }, at.x, at.y);
    // Pressed on empty sky 100 px left of the star and dragged 30 px: the star is now 30 px right of where it was. The
    // release comes 100 px further on, on the star, with no move in between.
    fireEvent.pointerDown(region, { button: 0, clientX: p.x - 100, clientY: p.y });
    fireEvent.pointerMove(window, { clientX: p.x - 70, clientY: p.y });
    fireEvent.pointerUp(window, { button: 0, clientX: p.x + 30, clientY: p.y });
    await frames(120);
    expect(card()?.querySelector("h3")?.textContent).toBe("Archive");
  });

  it("Escape while a trackpad pan settles keeps the preview it was about to show closed", async () => {
    const { region } = setup();
    const card = () => region.querySelector(".board-sky-card");
    const fit = fitScale(1200, 800);
    const at = skyLayout(pages, links, NOW).stars.find((s) => s.path === "Ideas.md")!;
    const p = toScreen({ x: 0, y: 0, s: fit }, { w: 1200, h: 800, fit }, at.x, at.y);
    fireEvent.pointerMove(region, { clientX: p.x, clientY: p.y });
    expect(card()).not.toBeNull();
    // A slight pan: hover goes at once and comes back when the pan settles (120 ms), unless Escape came first.
    fireEvent.wheel(region, { deltaX: 1.5, deltaY: 0.5 });
    expect(card()).toBeNull();
    fireEvent.keyDown(region, { key: "Escape" });
    // jsdom's frame clock runs behind performance.now: the 120 ms window ends some frames later than it says.
    await frames(700);
    expect(card()).toBeNull();
    fireEvent.pointerMove(region, { clientX: p.x + 1, clientY: p.y });
    expect(card()).not.toBeNull();
  });

  it("a trackpad pan moves the preview off with the star; once it stops, what is under the pointer leads", async () => {
    const { region } = setup();
    const card = () => region.querySelector(".board-sky-card");
    const fit = fitScale(1200, 800);
    const at = skyLayout(pages, links, NOW).stars.find((s) => s.path === "Ideas.md")!;
    const p = toScreen({ x: 0, y: 0, s: fit }, { w: 1200, h: 800, fit }, at.x, at.y);
    fireEvent.pointerMove(region, { clientX: p.x, clientY: p.y });
    expect(card()?.querySelector("h3")?.textContent).toBe("Ideas");
    fireEvent.wheel(region, { deltaX: 3.5, deltaY: 300.5 });
    await frames(300);
    expect(card()?.querySelector("h3")?.textContent).not.toBe("Ideas");
  });

  it("a zoom under a still pointer that puts a time ring under it: moving off that ring redraws, so it is not left lit", async () => {
    let draws = 0;
    const { region } = setup({ onDraw: () => void draws++ });
    const fit = fitScale(1200, 800);
    const layout = skyLayout(pages, links, NOW);
    const f = { w: 1200, h: 800, fit };
    // A spot on no ring at the whole sky that a ring passes once + zooms 1.5 times round the middle.
    const ring = layout.rings.map((r, i) => ({ r, i })).find(({ r, i }) => {
      const p = { x: 600 + r.radius * fit * 1.5, y: 400 };
      return r.key !== "today" && ringAt(layout, { x: 0, y: 0, s: fit }, f, p.x, p.y) === -1 && ringAt(layout, { x: 0, y: 0, s: fit * 1.5 }, f, p.x, p.y) === i;
    })!;
    expect(ring).toBeDefined();
    const p = { x: 600 + ring.r.radius * fit * 1.5, y: 400 };
    fireEvent.pointerMove(region, { clientX: p.x, clientY: p.y });
    await frames();
    fireEvent.keyDown(region, { key: "+" });
    await frames();
    const before = draws;
    // Off every ring, along the same line from the Moon (so over the same constellation: nothing else changes).
    const zoomed = { x: 0, y: 0, s: fit * 1.5 };
    const off = [...Array(40).keys()].map((k) => p.x + 10 + k * 5).find((x) => ringAt(layout, zoomed, f, x, p.y) === -1 && (x - 600) / zoomed.s < SKY.BAND1)!;
    expect(off).toBeDefined();
    fireEvent.pointerMove(region, { clientX: off, clientY: p.y });
    await frames();
    expect(draws).toBeGreaterThan(before);
  });

  it("a constellation's card waits a moment when the pointer leaves for empty sky, and sits within the constellation's reach", async () => {
    const { region } = setup();
    const card = () => region.querySelector<HTMLElement>(".board-sky-card");
    const fit = fitScale(1200, 800);
    const f = skyLayout(pages, links, NOW).folders.find((x) => x.name === "Work")!;
    const r = (SKY.BAND0 + SKY.BAND1) / 2;
    fireEvent.pointerMove(region, { clientX: 600 + Math.cos(f.am) * r * fit, clientY: 400 + Math.sin(f.am) * r * fit });
    expect(card()?.querySelector("h3")?.textContent).toBe("Work");
    fireEvent.pointerMove(region, { clientX: 2, clientY: 2 });
    expect(card()?.querySelector("h3")?.textContent).toBe("Work");
    await frames(HOVER_GRACE_MS + 200);
    expect(card()).toBeNull();
    // The card's nearest corner is past the rim, within the reach.
    const view = { w: 1440, h: 860 };
    const band = { x: 720, y: 430, r0: SKY.BAND0 * fit, r1: SKY.BAND1 * fit, reach: (SKY.BAND1 + FOLDER_REACH) * fit };
    for (const am of [-0.4, 0.5, 2.6, -2.2]) {
      const pointer = { x: band.x + (Math.cos(am) * (band.r0 + band.r1)) / 2, y: band.y + (Math.sin(am) * (band.r0 + band.r1)) / 2 };
      const { left, top } = cardPlace(pointer, view, { w: 240, h: 170 }, band, am);
      const near = Math.hypot(Math.max(left, Math.min(band.x, left + 240)) - band.x, Math.max(top, Math.min(band.y, top + 170)) - band.y);
      const far = Math.max(...[left, left + 240].flatMap((x) => [top, top + 170].map((y) => Math.hypot(x - band.x, y - band.y))));
      expect((near > band.r1 && near < band.reach) || far <= band.r0 - 8).toBe(true);
    }
  });

  it("a card that goes while the pointer is on it (Escape) does not keep the next card from going", async () => {
    const { region } = setup();
    const card = () => region.querySelector<HTMLElement>(".board-sky-card");
    const fit = fitScale(1200, 800);
    const layout = skyLayout(pages, links, NOW);
    const at = (path: string) => toScreen({ x: 0, y: 0, s: fit }, { w: 1200, h: 800, fit }, layout.stars.find((s) => s.path === path)!.x, layout.stars.find((s) => s.path === path)!.y);
    const a = at("Old/Archive.md");
    fireEvent.pointerMove(region, { clientX: a.x, clientY: a.y });
    fireEvent.pointerEnter(card()!);
    fireEvent.keyDown(region, { key: "Escape" });
    expect(card()).toBeNull();
    const b = at("Ideas.md");
    fireEvent.pointerMove(region, { clientX: b.x, clientY: b.y });
    expect(card()?.querySelector("h3")?.textContent).toBe("Ideas");
    fireEvent.pointerMove(region, { clientX: 2, clientY: 2 });
    await frames(HOVER_GRACE_MS + 200);
    expect(card()).toBeNull();
  });

  it("Escape closes the preview while its star keeps focus; the next focus move shows it again", () => {
    const { region } = setup();
    const card = () => region.querySelector(".board-sky-card");
    const plan = star("Plan")!;
    act(() => plan.focus());
    expect(card()?.querySelector("h3")?.textContent).toBe("Plan");
    fireEvent.keyDown(plan, { key: "Escape" });
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(star("Plan"));
    // Hovering empty sky does not bring it back; focus on another star does.
    fireEvent.pointerMove(region, { clientX: 2, clientY: 2 });
    expect(card()).toBeNull();
    act(() => star("Ideas")!.focus());
    expect(card()?.querySelector("h3")?.textContent).toBe("Ideas");
    fireEvent.keyDown(star("Ideas")!, { key: "Escape" });
    expect(card()).toBeNull();
    act(() => star("Plan")!.focus());
    expect(card()?.querySelector("h3")?.textContent).toBe("Plan");
  });

  it("a move to a display with another pixel ratio resizes the canvas and paints at that ratio, each time", async () => {
    // The live resolution listeners, by the query each one watches.
    const live = new Map<() => void, string>();
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("reduce"),
      media: query,
      addEventListener: (_: string, l: () => void) => void (query.includes("resolution") && live.set(l, query)),
      removeEventListener: (_: string, l: () => void) => void live.delete(l),
    }));
    const watching = () => [...live.values()];
    const fire = () => act(() => [...live.keys()].forEach((l) => l()));
    vi.stubGlobal("devicePixelRatio", 1);
    const { region } = setup();
    const canvas = region.querySelector("canvas")!;
    expect(canvas.width).toBe(1200);
    expect(watching()).toEqual(["(resolution: 1dppx)"]);
    vi.stubGlobal("devicePixelRatio", 2);
    fire();
    await waitFor(() => expect(canvas.width).toBe(2400));
    expect(canvas.height).toBe(1600);
    expect(watching()).toEqual(["(resolution: 2dppx)"]);
    vi.stubGlobal("devicePixelRatio", 1.5);
    fire();
    await waitFor(() => expect(canvas.width).toBe(1800));
    expect(canvas.height).toBe(1200);
    expect(watching()).toEqual(["(resolution: 1.5dppx)"]);
    cleanup();
    expect(watching()).toEqual([]);
  });

  it("unmounting mid-press asks for no more frames", async () => {
    reduced = false;
    const raf = vi.spyOn(window, "requestAnimationFrame");
    const { region } = setup();
    await frames(100);
    fireEvent.pointerDown(region, { button: 0, clientX: 600, clientY: 400 });
    fireEvent.pointerMove(window, { clientX: 640, clientY: 420 });
    await frames(100); // the drag's frame has run: nothing is pending when the view goes
    const asked = raf.mock.calls.length;
    cleanup();
    await frames(100);
    expect(raf.mock.calls.length).toBe(asked);
  });

  describe("the sky's own motion", () => {
    const asked = (raf: { mock: { calls: unknown[] } }) => raf.mock.calls.length;
    /** Frames keep being asked for over `ms` with no input. */
    const keepsGoing = async (raf: { mock: { calls: unknown[] } }, ms = 200) => {
      const before = asked(raf);
      await frames(ms);
      return asked(raf) > before + 2;
    };

    it("runs only while the sky is on screen, the window shown and focused, and motion allowed", () => {
      const on = { reduced: false, onScreen: true, shown: true, focused: true };
      expect(skyAnimates(on)).toBe(true);
      expect(skyAnimates({ ...on, reduced: true })).toBe(false);
      expect(skyAnimates({ ...on, onScreen: false })).toBe(false);
      expect(skyAnimates({ ...on, shown: false })).toBe(false);
      expect(skyAnimates({ ...on, focused: false })).toBe(false);
    });

    it("paints every frame while something moved lately, then about 30 a second", () => {
      // A 60 Hz and a 120 Hz display, one second each: busy, then still for longer than STILL_MS.
      for (const hz of [60, 120]) {
        const count = (busyAt: number, from: number) => {
          let last = -1e9;
          let n = 0;
          for (let t = from; t < from + 1000; t += 1000 / hz) if (frameDue(t, last, busyAt)) (n++, (last = t));
          return n;
        };
        expect(count(0, 0)).toBeGreaterThanOrEqual(hz - 1);
        const still = count(0, STILL_MS + 1000);
        expect(still).toBeGreaterThanOrEqual(28);
        expect(still).toBeLessThanOrEqual(31);
      }
      expect(IDLE_FRAME_MS).toBeCloseTo(1000 / 30);
    });

    it("keeps asking for frames while focused, stops on blur and when the window is hidden, and starts again on focus", async () => {
      reduced = false;
      windowFocused = true;
      const raf = vi.spyOn(window, "requestAnimationFrame");
      const { region } = setup();
      // A zoom key ends the intro; once its easing settles, only the sky's own motion asks for frames.
      fireEvent.keyDown(region, { key: "-" });
      await frames(800);
      expect(await keepsGoing(raf)).toBe(true);
      windowFocused = false;
      fireEvent.blur(window);
      await frames(60); // the frame already asked for runs, and asks for no other
      const stopped = asked(raf);
      await frames(200);
      expect(asked(raf)).toBe(stopped);
      windowFocused = true;
      fireEvent.focus(window);
      expect(await keepsGoing(raf)).toBe(true);
      const shown = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      fireEvent(document, new Event("visibilitychange"));
      await frames(60);
      const hidden = asked(raf);
      await frames(200);
      expect(asked(raf)).toBe(hidden);
      shown.mockReturnValue("visible");
      fireEvent(document, new Event("visibilitychange"));
      expect(await keepsGoing(raf)).toBe(true);
    });

    it("never runs with reduced motion: the sky is drawn once and stays still, focused or not", async () => {
      reduced = true;
      windowFocused = true;
      const raf = vi.spyOn(window, "requestAnimationFrame");
      let draws = 0;
      setup({ onDraw: () => void draws++ });
      await frames(100);
      expect(draws).toBeGreaterThan(0);
      const settled = asked(raf);
      await frames(300);
      expect(asked(raf)).toBe(settled);
    });

    /** The listeners on each media query, so a test can change one (reduced motion turned on, say). */
    const mediaListeners = () => {
      const live = new Map<string, Set<() => void>>();
      vi.stubGlobal("matchMedia", (query: string) => ({
        get matches() {
          return reduced && query.includes("reduce");
        },
        media: query,
        addEventListener: (_: string, f: () => void) => void (live.get(query) ?? live.set(query, new Set()).get(query)!).add(f),
        removeEventListener: (_: string, f: () => void) => void live.get(query)?.delete(f),
      }));
      return (match: string) => [...live].filter(([q]) => q.includes(match)).forEach(([, fs]) => fs.forEach((f) => act(() => f())));
    };

    it("stops when the sky scrolls out of view and starts again when it comes back (IntersectionObserver)", async () => {
      reduced = false;
      windowFocused = true;
      // A stand-in observer: it reports only on the elements it was asked to observe, as a real one does.
      const watched: { cb: (entries: { isIntersecting: boolean }[]) => void; els: Element[] }[] = [];
      vi.stubGlobal(
        "IntersectionObserver",
        class {
          w: (typeof watched)[number];
          constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
            this.w = { cb, els: [] };
            watched.push(this.w);
          }
          observe(el: Element) {
            this.w.els.push(el);
          }
          disconnect() {
            this.w.els = [];
          }
        },
      );
      const raf = vi.spyOn(window, "requestAnimationFrame");
      const { region } = setup();
      const scroll = (on: boolean) => act(() => watched.filter((w) => w.els.includes(region)).forEach((w) => w.cb([{ isIntersecting: on }])));
      fireEvent.keyDown(region, { key: "-" }); // ends the intro: only the sky's own motion asks for frames
      await frames(800);
      expect(await keepsGoing(raf)).toBe(true);
      scroll(false);
      await frames(60);
      const out = asked(raf);
      await frames(200);
      expect(asked(raf)).toBe(out);
      scroll(true);
      expect(await keepsGoing(raf)).toBe(true);
    });

    it("stops a running loop when reduced motion is turned on", async () => {
      reduced = false;
      windowFocused = true;
      const fire = mediaListeners();
      const raf = vi.spyOn(window, "requestAnimationFrame");
      const { region } = setup();
      fireEvent.keyDown(region, { key: "-" });
      await frames(800);
      expect(await keepsGoing(raf)).toBe(true);
      reduced = true;
      fire("reduce");
      await frames(60);
      const settled = asked(raf);
      await frames(300);
      expect(asked(raf)).toBe(settled);
    });

    it("stops while the document is hidden, focused or not", async () => {
      reduced = false;
      windowFocused = true;
      const raf = vi.spyOn(window, "requestAnimationFrame");
      const { region } = setup();
      fireEvent.keyDown(region, { key: "-" });
      await frames(800);
      expect(await keepsGoing(raf)).toBe(true);
      vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      fireEvent(document, new Event("visibilitychange"));
      await frames(60);
      const hidden = asked(raf);
      await frames(200);
      expect(asked(raf)).toBe(hidden);
    });

    it("reduced motion turned on during the intro puts the camera where the intro ends", async () => {
      reduced = false;
      const fire = mediaListeners();
      const { region } = setup();
      await frames(120); // the intro is under way: zoomed out
      const fit = fitScale(1200, 800);
      const at = skyLayout(pages, links, NOW).stars.find((s) => s.path === "Old/Archive.md")!;
      const want = toScreen({ x: 0, y: 0, s: fit }, { w: 1200, h: 800, fit }, at.x, at.y);
      const centre = () => {
        const b = region.querySelector<HTMLElement>('[data-path="Old/Archive.md"]')!;
        return { x: parseFloat(b.style.left) + parseFloat(b.style.width) / 2, y: parseFloat(b.style.top) + parseFloat(b.style.height) / 2 };
      };
      expect(Math.abs(centre().x - want.x)).toBeGreaterThan(5);
      reduced = true;
      fire("reduce");
      await frames(60);
      expect(centre().x).toBeCloseTo(want.x, 0);
      expect(centre().y).toBeCloseTo(want.y, 0);
    });

    it("stops when the view unmounts", async () => {
      reduced = false;
      windowFocused = true;
      const raf = vi.spyOn(window, "requestAnimationFrame");
      setup();
      expect(await keepsGoing(raf)).toBe(true);
      cleanup();
      await frames(60);
      const gone = asked(raf);
      await frames(200);
      expect(asked(raf)).toBe(gone);
    });
  });
});
