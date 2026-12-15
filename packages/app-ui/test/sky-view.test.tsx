// @vitest-environment jsdom
// Thoth's Sky (ADR-0066): the application region and its real buttons (names say what a star shows), roving arrow
// keys, Enter and Cmd/Ctrl+Enter, search that opens a page out of view, filters, zoom levels, a click, memory marks
// with Link, and frames drawn on demand only (none while the sky is still).
import "../../../tests/helpers/jsdom-shims.ts";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MemoryLayerProps } from "../src/board/BoardView.tsx";
import type { MemoryCard, MentionString } from "../src/board/memory-model.ts";
import type { GraphLink } from "../src/board/model.ts";
import { fitScale, toScreen } from "../src/board/sky-draw.ts";
import { skyLayout } from "../src/board/sky-model.ts";
import { SkyView, type SkyPage } from "../src/board/SkyView.tsx";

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
beforeEach(() => {
  reduced = true;
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: reduced && query.includes("reduce"), media: query, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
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

  it("Enter opens the page (at once with reduced motion), Cmd/Ctrl+Enter in a new tab", () => {
    const { open } = setup();
    fireEvent.keyDown(star("Plan")!, { key: "Enter" });
    expect(open).toHaveBeenCalledWith("Work/Plan.md");
    fireEvent.keyDown(star("Notes")!, { key: "Enter", metaKey: true });
    expect(open).toHaveBeenLastCalledWith("Work/Notes.md", { newTab: true });
  });

  it("with motion, Enter flies to the star first and opens the page when the flight ends", async () => {
    reduced = false;
    const { open } = setup();
    fireEvent.keyDown(star("Plan")!, { key: "Enter" });
    expect(open).not.toHaveBeenCalled();
    await waitFor(() => expect(open).toHaveBeenCalledWith("Work/Plan.md"), { timeout: 4000 });
  });

  it("a drag, the wheel or a zoom key during the flight stops it and still opens the page it announced", () => {
    reduced = false;
    const { open, region } = setup();
    fireEvent.keyDown(star("Plan")!, { key: "Enter" });
    expect(open).not.toHaveBeenCalled();
    // The press holds the open until it is known to be a drag, not a click.
    fireEvent.pointerDown(region, { button: 0, clientX: 600, clientY: 400 });
    expect(open).not.toHaveBeenCalled();
    fireEvent.pointerMove(window, { clientX: 640, clientY: 400 });
    fireEvent.pointerUp(window, { button: 0, clientX: 640, clientY: 400 });
    expect(open).toHaveBeenCalledWith("Work/Plan.md");
    fireEvent.keyDown(star("Notes")!, { key: "Enter" });
    fireEvent.wheel(region, { deltaY: 120 });
    expect(open).toHaveBeenLastCalledWith("Work/Notes.md");
    fireEvent.keyDown(star("Ideas")!, { key: "Enter" });
    fireEvent.keyDown(region, { key: "+" });
    expect(open).toHaveBeenLastCalledWith("Ideas.md");
  });

  it("a click on another star during the flight opens that star, not the one the flight was heading to", () => {
    reduced = false;
    const { open, region } = setup();
    fireEvent.keyDown(star("Plan")!, { key: "Enter" });
    // No frame has run yet: the camera is still the intro's first one.
    const fit = fitScale(1200, 800);
    const at = skyLayout(pages, links, NOW).stars.find((s) => s.path === "Old/Archive.md")!;
    const p = toScreen({ x: 0, y: 0, s: fit * 0.55 }, { w: 1200, h: 800, fit }, at.x, at.y);
    fireEvent.pointerDown(region, { button: 0, clientX: p.x, clientY: p.y });
    fireEvent.pointerUp(window, { button: 0, clientX: p.x, clientY: p.y });
    expect(open).not.toHaveBeenCalled();
    // A zoom key lands the flight now (no wait on frames): the open it runs is the clicked star's.
    fireEvent.keyDown(region, { key: "+" });
    expect(open.mock.calls).toEqual([["Old/Archive.md"]]);
  });

  it("a click on empty sky during the flight still opens the page", () => {
    reduced = false;
    const { open, region } = setup();
    fireEvent.keyDown(star("Plan")!, { key: "Enter" });
    fireEvent.pointerDown(region, { button: 0, clientX: 2, clientY: 2 });
    fireEvent.pointerUp(window, { button: 0, clientX: 2, clientY: 2 });
    expect(open).toHaveBeenCalledWith("Work/Plan.md");
  });

  it("Escape, 0, Show everything or a level button during the flight drops the open and says so", async () => {
    reduced = false;
    const { open, region } = setup();
    const status = () => screen.getByRole("status").textContent;
    const box = screen.getByRole("combobox", { name: "Find a page" });
    const stops = [
      () => fireEvent.keyDown(box, { key: "Escape" }),
      () => fireEvent.keyDown(region, { key: "Escape" }),
      () => fireEvent.keyDown(region, { key: "0" }),
      () => fireEvent.click(screen.getByRole("button", { name: "Show everything" })),
      () => fireEvent.click(within(screen.getByRole("group", { name: "Zoom level" })).getByRole("button", { name: "Scrolls" })),
    ];
    for (const stop of stops) {
      fireEvent.change(box, { target: { value: "plan" } });
      fireEvent.keyDown(box, { key: "Enter" });
      await waitFor(() => expect(status()).toBe("Opening Plan"), { timeout: 4000 });
      stop();
      await waitFor(() => expect(status()).toBe("Stopped, Plan not opened"), { timeout: 4000 });
    }
    await frames(1800); // longer than any flight
    expect(open).not.toHaveBeenCalled();
  });

  it("Escape or a blur while the mouse is down during the flight puts the sky back and drops the open", async () => {
    reduced = false;
    const { open, region } = setup();
    const status = () => screen.getByRole("status").textContent;
    for (const end of [() => fireEvent.keyDown(window, { key: "Escape" }), () => fireEvent.blur(window)]) {
      fireEvent.keyDown(star("Plan")!, { key: "Enter" });
      await waitFor(() => expect(status()).toBe("Opening Plan"), { timeout: 4000 });
      fireEvent.pointerDown(region, { button: 0, clientX: 600, clientY: 400 });
      end();
      await waitFor(() => expect(status()).toBe("Stopped, Plan not opened"), { timeout: 4000 });
    }
    await frames(1800); // longer than any flight
    expect(open).not.toHaveBeenCalled();
  });

  it("Cmd/Ctrl+Enter on a star or in search during the flight opens a new tab and drops the open, like a Cmd/Ctrl click", async () => {
    reduced = false;
    const { open } = setup();
    const status = () => screen.getByRole("status").textContent;
    const box = screen.getByRole("combobox", { name: "Find a page" });
    fireEvent.keyDown(star("Plan")!, { key: "Enter" });
    await waitFor(() => expect(status()).toBe("Opening Plan"), { timeout: 4000 });
    fireEvent.keyDown(star("Notes")!, { key: "Enter", metaKey: true });
    await waitFor(() => expect(status()).toBe("Stopped, Plan not opened"), { timeout: 4000 });
    fireEvent.change(box, { target: { value: "ideas" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(status()).toBe("Opening Ideas"), { timeout: 4000 });
    fireEvent.change(box, { target: { value: "arch" } });
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(status()).toBe("Stopped, Ideas not opened"), { timeout: 4000 });
    await frames(1800);
    expect(open.mock.calls).toEqual([["Work/Notes.md", { newTab: true }], ["Old/Archive.md", { newTab: true }]]);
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

  it("search finds any page, even one out of view: ArrowDown and Enter open the chosen one, Esc clears", async () => {
    const { open, region } = setup();
    for (let i = 0; i < 10; i++) fireEvent.keyDown(region, { key: "+" });
    await waitFor(() => expect(star("Archive")).toBeNull());
    const box = screen.getByRole("combobox", { name: "Find a page" });
    fireEvent.keyDown(region, { key: "/" });
    expect(document.activeElement).toBe(box);
    fireEvent.change(box, { target: { value: "a" } });
    const list = screen.getByRole("listbox", { name: "Pages found" });
    expect(within(list).getAllByRole("option").map((o) => o.querySelector(".board-sky-option")!.textContent)).toEqual(["Archive", "Plan", "Ideas"]);
    expect(box.getAttribute("aria-expanded")).toBe("true");
    expect(box.getAttribute("aria-activedescendant")).toBe(within(list).getAllByRole("option")[0]!.id);
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(open).toHaveBeenCalledWith("Work/Plan.md");
    fireEvent.change(box, { target: { value: "arch" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(open).toHaveBeenLastCalledWith("Old/Archive.md");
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
    fireEvent.click(screen.getByRole("button", { name: "Show everything" }));
    await waitFor(() => expect(pressed()).toEqual(["Whole sky"]));
  });

  it("a click on a star opens its page; Cmd/Ctrl+click opens it in a new tab", () => {
    const { open, region } = setup();
    const layout = skyLayout(pages, links, NOW);
    const at = layout.stars.find((s) => s.path === "Old/Archive.md")!;
    const p = toScreen({ x: 0, y: 0, s: fitScale(1200, 800) }, { w: 1200, h: 800, fit: fitScale(1200, 800) }, at.x, at.y);
    // Cmd/Ctrl first: it opens without flying, so the star is still where it was.
    fireEvent.pointerDown(region, { button: 0, clientX: p.x, clientY: p.y, metaKey: true });
    fireEvent.pointerUp(window, { button: 0, clientX: p.x, clientY: p.y });
    expect(open).toHaveBeenLastCalledWith("Old/Archive.md", { newTab: true });
    fireEvent.pointerDown(region, { button: 0, clientX: p.x, clientY: p.y });
    fireEvent.pointerUp(window, { button: 0, clientX: p.x, clientY: p.y });
    expect(open).toHaveBeenLastCalledWith("Old/Archive.md");
    // A press that moves is a pan, not a click.
    open.mockClear();
    fireEvent.pointerDown(region, { button: 0, clientX: 600, clientY: 400 });
    fireEvent.pointerMove(window, { clientX: 640, clientY: 420 });
    fireEvent.pointerUp(window, { button: 0, clientX: 640, clientY: 420 });
    expect(open).not.toHaveBeenCalled();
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

  it("draws on demand: once the intro has run, no frame is asked for while nothing changes", async () => {
    reduced = false;
    let draws = 0;
    const raf = vi.spyOn(window, "requestAnimationFrame");
    setup({ onDraw: () => void draws++ });
    // The intro runs for well under 2 s, then the sky is still.
    await waitFor(
      async () => {
        const before = draws;
        await frames(150);
        expect(draws).toBe(before);
      },
      { timeout: 4000 },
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
});
