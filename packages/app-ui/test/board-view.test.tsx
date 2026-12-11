// @vitest-environment jsdom
// The Board view (ADR-0056): notes as buttons in an application region, select / open / move, strings that turn Moon
// for the selected note, pan and zoom, squares below 40 %, only notes in view in the DOM, the List view, the context
// menu, undo keys, reduced motion, and Thai titles that wrap inside a note.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardView, cancelPresses, type BoardActions, type BoardKeep, type MemoryLayerProps } from "../src/board/BoardView.tsx";
import type { MemoryCard, MentionString } from "../src/board/memory-model.ts";
import type { BoardExtra, BoardNote, BoardString } from "../src/board/model.ts";

const note = (path: string, x: number, y: number, extra: Partial<BoardNote> = {}): BoardNote => ({
  path, title: path.replace(/\.md$/, ""), excerpt: `About ${path}`, tags: [], color: null, x, y, state: "pinned", links: 0, ...extra,
});

const A = note("A.md", 0, 0, { tags: ["idea", "ocr"], links: 2, color: "blue" });
const B = note("B.md", 300, 0, { links: 1 });
const C = note("C.md", 0, 300, { links: 1 });
const notes = [A, B, C];
const strings: BoardString[] = [{ from: "A.md", to: "B.md" }, { from: "A.md", to: "C.md" }];

let reduced = false;
beforeEach(() => {
  reduced = false;
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: reduced && query.includes("reduce"), media: query, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function setup(props: { notes?: BoardNote[]; strings?: BoardString[]; actions?: Partial<BoardActions>; noMove?: boolean; extras?: BoardExtra[]; keep?: BoardKeep } = {}) {
  const actions: BoardActions = { open: vi.fn(), ...(props.noMove ? {} : { move: vi.fn() }), ...props.actions };
  const view = render(<BoardView label="OCR research" notes={props.notes ?? notes} strings={props.strings ?? strings} extras={props.extras ?? []} actions={actions} keep={props.keep} />);
  const region = screen.getByRole("application", { name: "OCR research" });
  const plane = () => region.querySelector<HTMLElement>(".board-plane")!;
  return { actions, region, plane, container: view.container, user: userEvent.setup() };
}
const noteButton = (name: RegExp) => screen.getByRole("button", { name });
const activeStrings = (root: HTMLElement) => [...root.querySelectorAll("path[data-active]")].map((p) => `${p.getAttribute("data-from")}–${p.getAttribute("data-to")}`);

describe("BoardView", () => {
  it("is an application region with instructions, and each note is a button named by what it shows and its links", () => {
    const { region } = setup();
    expect(region.getAttribute("aria-describedby")).toBeTruthy();
    expect(document.getElementById(region.getAttribute("aria-describedby")!)!.textContent).toMatch(/arrow keys/i);
    expect(noteButton(/^A,/).getAttribute("aria-label")).toBe("A, About A.md, #idea #ocr, 2 links");
    expect(noteButton(/^B,/).getAttribute("aria-label")).toBe("B, About B.md, 1 link");
    expect(noteButton(/^A,/).getAttribute("data-color")).toBe("blue");
    expect(noteButton(/^B,/).hasAttribute("data-color")).toBe(false);
    expect(noteButton(/^A,/).getAttribute("data-state")).toBe("pinned");
    // Strings are decoration: one quadratic path per pair, hidden from assistive technology.
    const svg = region.querySelector("svg.board-strings")!;
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.querySelectorAll("path")).toHaveLength(2);
    expect(svg.querySelector("path")!.getAttribute("d")).toMatch(/^M[\d.-]+ [\d.-]+Q/);
  });

  it("walks notes in reading order: top to bottom, then left to right", () => {
    setup({ notes: [note("Low.md", 0, 400), note("Right.md", 400, 0), note("Left.md", 0, 0)] });
    expect(screen.getAllByRole("button", { name: /links?$/ }).map((b) => b.getAttribute("aria-label")!.split(",")[0])).toEqual(["Left", "Right", "Low"]);
  });

  it("a board too big to fit opens at 100 % on its first note, never on the empty corner of a round layout", () => {
    // A ring of notes 10,000 wide: the box's top-left corner has no note in it.
    const ring = Array.from({ length: 60 }, (_, i) => note(`R${i}.md`, Math.round(5000 + 5000 * Math.cos((i / 60) * 2 * Math.PI)), Math.round(5000 + 5000 * Math.sin((i / 60) * 2 * Math.PI))));
    setup({ notes: ring });
    expect(screen.getByRole("group", { name: "Zoom" }).textContent).toContain("100%");
    expect(screen.getByRole("button", { name: /^R45,/ })).toBeTruthy(); // the top of the ring
  });

  it("a click selects a note and turns its strings Moon; empty paper and Escape clear it", async () => {
    const { region, user } = setup();
    await user.click(noteButton(/^B,/));
    expect(noteButton(/^B,/).getAttribute("aria-pressed")).toBe("true");
    expect(noteButton(/^A,/).getAttribute("aria-pressed")).toBe("false");
    expect(activeStrings(region)).toEqual(["A.md–B.md"]);
    await user.click(noteButton(/^A,/));
    expect(activeStrings(region)).toEqual(["A.md–B.md", "A.md–C.md"]);
    fireEvent.pointerDown(region, { button: 0, clientX: 900, clientY: 700 });
    fireEvent.pointerUp(window, { button: 0, clientX: 900, clientY: 700 });
    expect(activeStrings(region)).toEqual([]);
    await user.click(noteButton(/^A,/));
    await user.keyboard("{Escape}");
    expect(noteButton(/^A,/).getAttribute("aria-pressed")).toBe("false");
  });

  it("double-click and Enter open the page; Cmd/Ctrl+click opens it in a new tab without selecting it", async () => {
    const { actions, user } = setup();
    await user.dblClick(noteButton(/^A,/));
    expect(actions.open).toHaveBeenLastCalledWith("A.md");
    noteButton(/^B,/).focus();
    await user.keyboard("{Enter}");
    expect(actions.open).toHaveBeenLastCalledWith("B.md");
    await user.keyboard("{Control>}");
    await user.click(noteButton(/^C,/));
    await user.keyboard("{/Control}");
    expect(actions.open).toHaveBeenLastCalledWith("C.md", { newTab: true });
    expect(noteButton(/^C,/).getAttribute("aria-pressed")).toBe("false");
  });

  it("arrow keys move the selected note 8 px, Shift 40 px", async () => {
    const { actions, user } = setup();
    await user.click(noteButton(/^B,/));
    await user.keyboard("{ArrowRight}");
    expect(actions.move).toHaveBeenLastCalledWith("B.md", 308, 0, false);
    await user.keyboard("{Shift>}{ArrowDown}{/Shift}");
    expect(actions.move).toHaveBeenLastCalledWith("B.md", 308, 40, false);
    expect(noteButton(/^B,/).style.left).toBe("308px");
  });

  it("a held arrow key's repeats join the first press's move; a keyup ends the hold", async () => {
    const { actions, user } = setup();
    await user.click(noteButton(/^B,/));
    const b = noteButton(/^B,/);
    fireEvent.keyDown(b, { key: "ArrowRight" });
    for (let i = 0; i < 10; i++) fireEvent.keyDown(b, { key: "ArrowRight", repeat: true });
    fireEvent.keyUp(b, { key: "ArrowRight" });
    fireEvent.keyDown(b, { key: "ArrowRight", repeat: true }); // a repeat after the keyup starts a new step
    const joins = vi.mocked(actions.move!).mock.calls.map((c) => c[3]);
    expect(joins).toEqual([false, ...Array(10).fill(true), false]);
    expect(actions.move).toHaveBeenLastCalledWith("B.md", 396, 0, false);
  });

  it("an unselected note does not move with the arrow keys", async () => {
    const { actions, user } = setup();
    noteButton(/^B,/).focus();
    await user.keyboard("{ArrowRight}");
    expect(actions.move).not.toHaveBeenCalled();
  });

  it("dragging a note lifts it, moves it on drop, and it wobbles for 300 ms", () => {
    vi.useFakeTimers();
    const { actions } = setup();
    const b = noteButton(/^B,/);
    fireEvent.pointerDown(b, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 12, clientY: 10 }); // under the 4 px threshold
    expect(b.hasAttribute("data-lifted")).toBe(false);
    fireEvent.pointerMove(window, { clientX: 40, clientY: 30 });
    expect(b.hasAttribute("data-lifted")).toBe(true);
    fireEvent.pointerUp(window, { clientX: 40, clientY: 30 });
    expect(actions.move).toHaveBeenCalledWith("B.md", 330, 20, false);
    expect(b.hasAttribute("data-lifted")).toBe(false);
    expect(b.hasAttribute("data-wobble")).toBe(true);
    act(() => void vi.advanceTimersByTime(300));
    expect(noteButton(/^B,/).hasAttribute("data-wobble")).toBe(false);
  });

  it("a drag that ends without a real pointerup puts the note back: pointercancel, lost capture, Esc, the window hidden or left", () => {
    const ends: [string, (b: HTMLElement) => void][] = [
      ["pointercancel", () => fireEvent.pointerCancel(window, { clientX: 40, clientY: 30 })],
      ["lost capture", (b) => fireEvent(b, new Event("lostpointercapture"))],
      ["Esc", (b) => fireEvent.keyDown(b, { key: "Escape" })],
      ["hidden", () => {
        Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
        fireEvent(document, new Event("visibilitychange"));
        delete (document as { hidden?: boolean }).hidden;
      }],
      ["blur", () => fireEvent(window, new Event("blur"))],
    ];
    for (const [why, end] of ends) {
      const { actions } = setup();
      const b = noteButton(/^B,/);
      fireEvent.click(b); // selected, so a stray Esc would clear the selection
      fireEvent.pointerDown(b, { button: 0, clientX: 10, clientY: 10 });
      fireEvent.pointerMove(window, { clientX: 40, clientY: 30 });
      expect(b.style.left, why).toBe("330px");
      end(b);
      fireEvent.pointerUp(window, { clientX: 40, clientY: 30 }); // the button let go after: too late
      expect(actions.move, why).not.toHaveBeenCalled();
      expect(b.style.left, why).toBe("300px");
      expect(b.hasAttribute("data-lifted"), why).toBe(false);
      if (why === "Esc") expect(b.getAttribute("aria-pressed"), "Esc ends the drag only").toBe("true");
      cleanup();
    }
  });

  it("a board that goes away mid-drag (another tab) moves nothing when the button is let go", () => {
    const { actions } = setup();
    fireEvent.pointerDown(noteButton(/^B,/), { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 40, clientY: 30 });
    cleanup();
    fireEvent.pointerUp(window, { clientX: 40, clientY: 30 });
    expect(actions.move).not.toHaveBeenCalled();
  });

  it("a press that drifts 3 px is a click: it selects and moves nothing", () => {
    const { actions } = setup();
    const b = noteButton(/^B,/);
    fireEvent.pointerDown(b, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 13, clientY: 10 });
    fireEvent.pointerUp(window, { clientX: 13, clientY: 10 });
    fireEvent.click(b, { detail: 1 });
    expect(actions.move).not.toHaveBeenCalled();
    expect(b.style.left).toBe("300px");
    expect(b.getAttribute("aria-pressed")).toBe("true");
  });

  it("Tab never moves a note, even the selected one", async () => {
    const { actions, user } = setup();
    await user.click(noteButton(/^A,/));
    await user.keyboard("{Tab}{Shift>}{Tab}{/Shift}");
    expect(actions.move).not.toHaveBeenCalled();
    expect(noteButton(/^A,/).style.left).toBe("0px");
  });

  it("leaving mid-drag (cancelPresses: a space or screen switch) puts the note back", () => {
    const { actions } = setup();
    const b = noteButton(/^B,/);
    fireEvent.pointerDown(b, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 40, clientY: 30 });
    act(() => cancelPresses());
    fireEvent.pointerUp(window, { clientX: 40, clientY: 30 });
    expect(actions.move).not.toHaveBeenCalled();
    expect(b.style.left).toBe("300px");
  });

  it("a remount with the same keep shows the same zoom, pan and selection", async () => {
    const keep: BoardKeep = {};
    const first = setup({ keep });
    await first.user.click(noteButton(/^B,/));
    fireEvent.keyDown(first.region, { key: "+" });
    const transform = first.plane().style.transform;
    cleanup();
    const again = setup({ keep });
    expect(again.plane().style.transform).toBe(transform);
    expect(noteButton(/^B,/).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("125%")).toBeTruthy();
  });

  it("removing the last note leaves focus on the board, where Cmd/Ctrl+Z reaches undo", async () => {
    const undo = vi.fn();
    const { region, user } = setup({ notes: [A], strings: [], actions: { unpin: vi.fn(), undo } });
    noteButton(/^A,/).focus();
    await user.keyboard("{Shift>}{F10}{/Shift}");
    await user.click(screen.getByRole("menuitem", { name: "Remove from board" }));
    expect(document.activeElement).toBe(region);
    await user.keyboard("{Control>}z{/Control}");
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it("a click on empty canvas keeps focus on the board", async () => {
    const { region, user } = setup();
    await user.click(noteButton(/^A,/));
    await user.pointer({ keys: "[MouseLeft]", target: region.querySelector(".board-plane")! });
    expect(document.activeElement).toBe(region);
  });

  it("under prefers-reduced-motion a dropped note does not wobble", () => {
    reduced = true;
    const { actions } = setup();
    const b = noteButton(/^B,/);
    fireEvent.pointerDown(b, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 40, clientY: 10 });
    fireEvent.pointerUp(window, { clientX: 40, clientY: 10 });
    expect(actions.move).toHaveBeenCalledWith("B.md", 330, 0, false);
    expect(b.hasAttribute("data-wobble")).toBe(false);
  });

  it("without move (the Overview) a dragged note still moves for the session", () => {
    setup({ noMove: true });
    const b = noteButton(/^B,/);
    fireEvent.pointerDown(b, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 60, clientY: 10 });
    fireEvent.pointerUp(window, { clientX: 60, clientY: 10 });
    expect(b.style.left).toBe("350px");
  });

  it("a session move outlives a filter that hides the note and shows it again (the Overview)", () => {
    const actions: BoardActions = { open: vi.fn() };
    const view = render(<BoardView label="Overview" notes={notes} strings={strings} actions={actions} />);
    fireEvent.pointerDown(noteButton(/^B,/), { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 60, clientY: 10 });
    fireEvent.pointerUp(window, { clientX: 60, clientY: 10 });
    view.rerender(<BoardView label="Overview" notes={[A, C]} strings={[]} actions={actions} />);
    expect(screen.queryByRole("button", { name: /^B,/ })).toBeNull();
    view.rerender(<BoardView label="Overview" notes={notes} strings={strings} actions={actions} />);
    expect(noteButton(/^B,/).style.left).toBe("350px");
  });

  it("dragging empty paper pans; Ctrl+wheel zooms around the pointer; plain wheel pans", () => {
    const { region, plane } = setup();
    const before = plane().style.transform;
    fireEvent.pointerDown(region, { button: 0, clientX: 900, clientY: 700 });
    fireEvent.pointerMove(window, { clientX: 950, clientY: 720 });
    fireEvent.pointerUp(window, { clientX: 950, clientY: 720 });
    const [x, y] = translate(plane());
    const [x0, y0] = translate({ style: { transform: before } } as HTMLElement);
    expect([x - x0, y - y0]).toEqual([50, 20]);
    fireEvent.wheel(region, { deltaX: 10, deltaY: 30 });
    expect(translate(plane())).toEqual([x - 10, y - 30]);
    fireEvent.wheel(region, { ctrlKey: true, deltaY: -100, clientX: 0, clientY: 0 });
    expect(zoom(plane())).toBeGreaterThan(1);
    // The point under the pointer (the region's corner) stays put: the translate scales with the zoom.
    const z = zoom(plane());
    expect(translate(plane())[0]).toBeCloseTo((x - 10) * z, 5);
  });

  it("+, - and 0 zoom; the zoom buttons and percent show it; zoom stays within 10 %–200 %", async () => {
    const { region, user } = setup();
    region.focus();
    await user.keyboard("-");
    expect(screen.getByText("80%")).toBeTruthy();
    await user.keyboard("0");
    expect(screen.getByText("100%")).toBeTruthy();
    await user.keyboard("=");
    expect(screen.getByText("125%")).toBeTruthy();
    for (let i = 0; i < 10; i++) await user.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByText("200%")).toBeTruthy();
    for (let i = 0; i < 20; i++) await user.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(screen.getByText("10%")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Zoom to fit" }));
    expect(screen.queryByText("10%")).toBeNull();
  });

  it("below 40 % notes are coloured squares in one SVG, with no note buttons", async () => {
    const { region, user } = setup();
    for (let i = 0; i < 5; i++) await user.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(screen.getByText("33%")).toBeTruthy();
    expect(screen.queryAllByRole("button", { name: /links?$/ })).toEqual([]);
    const rects = region.querySelectorAll("svg.board-squares rect");
    expect(rects).toHaveLength(3);
    expect((rects[0] as SVGRectElement).style.fill).toContain("--thoth-note-blue");
  });

  it("only notes in view are in the DOM", () => {
    setup({ notes: [...notes, note("Far.md", 100_000, 100_000)] });
    expect(screen.queryByRole("button", { name: /^Far,/ })).toBeNull();
    expect(noteButton(/^A,/)).toBeTruthy();
  });

  it("draws Obsidian's text cards and groups plainly: readable, not buttons, not in the Tab order; listed in the List view", async () => {
    const box = { y: 0, width: 300, height: 200 };
    const extras: BoardExtra[] = [
      { id: "g", kind: "group", text: "Ideas", x: -20, ...box },
      { id: "t", kind: "text", text: "Remember the milk\nand bread", x: 400, ...box },
      { id: "l", kind: "link", text: "https://example.com", x: 800, ...box },
      { id: "far", kind: "text", text: "Far away", x: 100_000, ...box },
    ];
    const { region, user } = setup({ extras });
    const card = screen.getByText(/Remember the milk/);
    const group = screen.getByText("Ideas");
    for (const el of [card, group, screen.getByText("https://example.com")]) {
      expect(el.closest("button, a, [tabindex], [aria-hidden]")).toBe(region); // only the region itself is focusable
    }
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText("Far away")).toBeNull(); // culled like notes
    expect(screen.getAllByRole("button").some((b) => b.textContent?.includes("Remember"))).toBe(false);
    await user.click(screen.getByRole("button", { name: "List view" }));
    expect(within(screen.getByRole("list", { name: "Also on this board" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Ideas",
      "Remember the milk",
      "https://example.com",
      "Far away",
    ]);
  });

  it("List view shows the same notes and their links as a plain list", async () => {
    const { actions, user } = setup();
    const toggle = screen.getByRole("button", { name: "List view" });
    await user.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("application")).toBeNull();
    const list = screen.getByRole("list", { name: "OCR research" });
    const a = within(list).getAllByRole("listitem")[0]!;
    expect(within(a).getByRole("list", { name: "Links of A" }).textContent).toBe("BC");
    await user.click(within(a).getByRole("button", { name: "A" }));
    expect(actions.open).toHaveBeenLastCalledWith("A.md");
    await user.click(toggle);
    expect(screen.getByRole("application")).toBeTruthy();
  });

  it("the context menu (Shift+F10) opens, opens in a new tab, removes and reveals", async () => {
    const unpin = vi.fn();
    const reveal = vi.fn();
    const { actions, user } = setup({ actions: { unpin, reveal } });
    noteButton(/^A,/).focus();
    await user.keyboard("{Shift>}{F10}{/Shift}");
    const menu = screen.getByRole("menu");
    expect(within(menu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Open", "Open in new tab", "Remove from board", "Reveal in sidebar"]);
    await user.click(within(menu).getByRole("menuitem", { name: "Open in new tab" }));
    expect(actions.open).toHaveBeenLastCalledWith("A.md", { newTab: true });
    fireEvent.contextMenu(noteButton(/^A,/), { clientX: 20, clientY: 20 });
    await user.click(screen.getByRole("menuitem", { name: "Remove from board" }));
    expect(unpin).toHaveBeenCalledWith("A.md");
    fireEvent.keyDown(noteButton(/^A,/), { key: "ContextMenu" });
    await user.click(screen.getByRole("menuitem", { name: "Reveal in sidebar" }));
    expect(reveal).toHaveBeenCalledWith("A.md");
  });

  it("without unpin or reveal the menu has only Open and Open in new tab", async () => {
    const { user } = setup();
    noteButton(/^A,/).focus();
    await user.keyboard("{Shift>}{F10}{/Shift}");
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Open", "Open in new tab"]);
  });

  it("a suggested note is faded and a click pins it; a missing note says so and can be removed", async () => {
    const pin = vi.fn();
    const unpin = vi.fn();
    const { user } = setup({
      notes: [A, note("S.md", 300, 0, { state: "suggested" }), note("Gone.md", 0, 300, { state: "missing", excerpt: "" })],
      actions: { pin, unpin },
    });
    const s = noteButton(/^S,/);
    expect(s.getAttribute("data-state")).toBe("suggested");
    expect(s.getAttribute("aria-label")).toBe("S, About S.md, 0 links, suggested");
    await user.click(s);
    expect(pin).toHaveBeenCalledWith("S.md");
    const gone = noteButton(/^Gone,/);
    expect(gone.getAttribute("aria-label")).toBe("Gone, missing note");
    expect(gone.textContent).toContain("Missing note");
    gone.focus();
    await user.keyboard("{Shift>}{F10}{/Shift}");
    expect((screen.getByRole("menuitem", { name: "Open" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("menuitem", { name: "Remove from board" }));
    expect(unpin).toHaveBeenCalledWith("Gone.md");
  });

  it("Cmd/Ctrl+Z undoes and Shift+Cmd/Ctrl+Z redoes", async () => {
    const undo = vi.fn();
    const redo = vi.fn();
    const { region, user } = setup({ actions: { undo, redo } });
    region.focus();
    await user.keyboard("{Control>}z{/Control}");
    expect(undo).toHaveBeenCalledTimes(1);
    await user.keyboard("{Control>}{Shift>}Z{/Shift}{/Control}");
    expect(redo).toHaveBeenCalledTimes(1);
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it("Thai titles wrap and clamp inside the note", () => {
    setup({ notes: [note("ไทย.md", 0, 0, { title: "บันทึกการวิจัยเรื่องการรู้จำอักขระด้วยแสงสำหรับภาษาไทยที่ยาวมาก" })] });
    const button = screen.getByRole("button", { name: /^บันทึก/ });
    const title = button.querySelector(".board-title")!;
    const excerpt = button.querySelector(".board-excerpt")!;
    expect(title).toBeTruthy();
    expect(excerpt).toBeTruthy();
    const css = readFileSync(fileURLToPath(import.meta.url).replace(/test[\\/][^\\/]+$/, "src/board/board.css"), "utf8");
    for (const cls of [".board-title", ".board-excerpt"]) {
      const rule = new RegExp(`${cls.replace(".", "\\.")}[^{]*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
      expect(rule).toMatch(/overflow-wrap:\s*anywhere/);
      expect(rule).toMatch(/-webkit-line-clamp:\s*\d/);
    }
  });
});

describe("BoardView, focus and safety (review round 1)", () => {
  it("an arrow move that passes another note in reading order keeps focus on the moved note", async () => {
    const { user } = setup({ notes: [note("A.md", 0, 0), note("B.md", 300, 8)] });
    await user.click(noteButton(/^B,/));
    expect(document.activeElement).toBe(noteButton(/^B,/));
    await user.keyboard("{Shift>}{ArrowUp}{/Shift}");
    expect(noteButton(/^B,/).style.top).toBe("-32px");
    expect(document.activeElement).toBe(noteButton(/^B,/));
    // DOM order follows the stored positions, so the focused button is not moved in the DOM (Chromium blurs it).
    expect(screen.getAllByRole("button", { name: /links?$/ }).map((b) => b.dataset.path)).toEqual(["A.md", "B.md"]);
  });

  it("the paper clips instead of scrolling, and focusing a note partly out of view pans it into view", () => {
    const css = readFileSync(fileURLToPath(import.meta.url).replace(/test[\\/][^\\/]+$/, "src/board/board.css"), "utf8");
    expect(/\.board-paper \{[^}]*overflow:\s*clip/.test(css)).toBe(true);
    const { region, plane } = setup();
    const [x0] = translate(plane());
    fireEvent.wheel(region, { deltaX: x0 + 50, deltaY: 0 }); // A's left edge now 50 px left of the board
    expect(translate(plane())[0]).toBe(-50);
    act(() => noteButton(/^A,/).focus());
    const [x, y] = translate(plane());
    const z = zoom(plane());
    expect(x).toBeGreaterThanOrEqual(0); // A is at board x 0
    expect(x + 160 * z).toBeLessThanOrEqual(1200);
    expect(y).toBeGreaterThanOrEqual(0);
  });

  it("a focused note panned out of view stays in the DOM with focus", () => {
    const { region } = setup();
    act(() => noteButton(/^B,/).focus());
    fireEvent.wheel(region, { deltaX: 100_000, deltaY: 0 });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("B, About B.md, 1 link");
    expect(screen.queryByRole("button", { name: /^A,/ })).toBeNull();
  });

  it("List view keeps the zoom and pan; a board whose notes arrive after mount still fits", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(screen.getByText("80%")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "List view" }));
    await user.click(screen.getByRole("button", { name: "List view" }));
    expect(screen.getByText("80%")).toBeTruthy();
    cleanup();
    const actions: BoardActions = { open: vi.fn() };
    const view = render(<BoardView label="Late" notes={[]} strings={[]} actions={actions} />);
    view.rerender(<BoardView label="Late" notes={[note("Far.md", 5000, 5000)]} strings={[]} actions={actions} />);
    expect(screen.getByRole("button", { name: /^Far,/ })).toBeTruthy();
  });

  it("a double-click on a suggestion pins it once", async () => {
    const pin = vi.fn();
    const { user } = setup({ notes: [A, note("S.md", 300, 0, { state: "suggested" })], actions: { pin } });
    await user.dblClick(noteButton(/^S,/));
    expect(pin).toHaveBeenCalledTimes(1);
  });

  it("List view marks suggested notes (with Pin to board) and missing ones", async () => {
    const pin = vi.fn();
    const { user } = setup({ notes: [A, note("S.md", 300, 0, { state: "suggested" }), note("Gone.md", 0, 300, { state: "missing" })], strings: [], actions: { pin } });
    await user.click(screen.getByRole("button", { name: "List view" }));
    const [, s, gone] = within(screen.getByRole("list", { name: "OCR research" })).getAllByRole("listitem");
    expect(s!.textContent).toContain("Suggested");
    await user.click(within(s!).getByRole("button", { name: "Pin to board" }));
    expect(pin).toHaveBeenCalledWith("S.md");
    expect(gone!.textContent).toContain("Missing note");
  });

  it("the instructions mention Space to select and Escape to clear", () => {
    const { region } = setup();
    const text = document.getElementById(region.getAttribute("aria-describedby")!)!.textContent!;
    expect(text).toMatch(/Space/);
    expect(text).toMatch(/Escape/);
  });
});

describe("BoardView, drawing string (Task 7)", () => {
  /** The screen point over a board point, from the plane's transform (the region sits at 0,0 in jsdom). */
  const screenAt = (plane: HTMLElement, x: number, y: number) => {
    const [tx, ty] = translate(plane);
    const z = zoom(plane);
    return { clientX: tx + x * z, clientY: ty + y * z };
  };
  const pinOf = (name: RegExp) => noteButton(name).querySelector<HTMLElement>(".board-pin")!;
  /** What the screen shows at a point, as a browser's elementFromPoint (jsdom has none): `cover` (a toast, a card) if set,
   * else the note drawn last there, else the paper. */
  let cover: Element | null = null;
  beforeEach(() => {
    cover = null;
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      value: (x: number, y: number) => {
        if (cover) return cover;
        const plane = document.querySelector<HTMLElement>(".board-plane")!;
        const [tx, ty] = translate(plane);
        const z = zoom(plane);
        const [bx, by] = [(x - tx) / z, (y - ty) / z];
        const hit = [...plane.querySelectorAll<HTMLElement>(".board-note")].reverse().find((el) => {
          const [l, t] = [parseFloat(el.style.left), parseFloat(el.style.top)];
          return bx >= l && bx <= l + 160 && by >= t && by <= t + 120;
        });
        return hit ?? plane.parentElement;
      },
    });
  });
  afterEach(() => void delete (document as { elementFromPoint?: unknown }).elementFromPoint);
  const says = (text: string) => waitFor(() => expect(screen.getByRole("status").textContent).toBe(text));
  const drawFromA = (plane: HTMLElement, x: number, y: number, end: "pointerUp" | "pointerCancel" = "pointerUp") => {
    fireEvent.pointerDown(pinOf(/^A,/), { button: 0, ...screenAt(plane, 80, 0) });
    fireEvent.pointerMove(window, screenAt(plane, x, y));
    expect(plane.querySelector(".board-string-draft")).toBeTruthy();
    fireEvent[end](window, screenAt(plane, x, y));
  };

  it("dragging from A's pin onto B links A to B once, and says so", async () => {
    const drawLink = vi.fn(async () => "linked" as const);
    const { actions, plane } = setup({ actions: { drawLink } });
    drawFromA(plane(), 380, 60);
    await act(async () => {});
    expect(drawLink).toHaveBeenCalledTimes(1);
    expect(drawLink).toHaveBeenCalledWith("A.md", "B.md");
    expect(actions.move).not.toHaveBeenCalled(); // the pin draws string, it does not move the note
    await says("Linked.");
    expect(plane().querySelector(".board-string-snap")).toBeTruthy();
  });

  it("dropping on paper, on the same note, or cancelling draws nothing", async () => {
    const drawLink = vi.fn(async () => "linked" as const);
    const { plane } = setup({ actions: { drawLink } });
    drawFromA(plane(), 700, 700);
    await act(async () => {});
    drawFromA(plane(), 100, 60);
    await act(async () => {});
    drawFromA(plane(), 380, 60, "pointerCancel");
    await act(async () => {});
    expect(drawLink).not.toHaveBeenCalled();
    expect(plane().querySelector(".board-string-draft")).toBeNull();
  });

  it("a drop where no note shows links nothing and says so: on paper, over a toast or card; on itself, nothing", async () => {
    const drawLink = vi.fn(async () => "linked" as const);
    const { plane } = setup({ actions: { drawLink } });
    drawFromA(plane(), 700, 700);
    await act(async () => {});
    await says("Nothing to link here.");
    // A toast over B: the drop lands on the toast, not through it.
    const toast = document.body.appendChild(Object.assign(document.createElement("div"), { className: "toast" }));
    cover = toast;
    drawFromA(plane(), 380, 60);
    await act(async () => {});
    await says("Nothing to link here.");
    cover = null;
    toast.remove();
    // On its own note: nothing, and nothing said.
    drawFromA(plane(), 100, 60);
    await act(async () => {});
    await act(() => new Promise((r) => setTimeout(r, 150)));
    expect(screen.getByRole("status").textContent).toBe("Nothing to link here.");
    expect(drawLink).not.toHaveBeenCalled();
  });

  it("shows when the page changed or is gone; no snap under reduced motion", async () => {
    reduced = true;
    const drawLink = vi.fn<NonNullable<BoardActions["drawLink"]>>(async () => "changed");
    const { plane } = setup({ actions: { drawLink } });
    drawFromA(plane(), 380, 60);
    await act(async () => {});
    await says("The page changed; nothing was written.");
    expect(plane().querySelector(".board-string-snap")).toBeNull();
    expect(plane().querySelector(".board-string-draft")).toBeNull();
    drawLink.mockResolvedValueOnce("gone");
    drawFromA(plane(), 380, 60);
    await act(async () => {});
    await says("That page is gone.");
  });

  it("snaps only when linked; a failure says so; the same outcome twice is announced again", async () => {
    const drawLink = vi.fn<NonNullable<BoardActions["drawLink"]>>(async () => "changed");
    const { plane } = setup({ actions: { drawLink } });
    drawFromA(plane(), 380, 60);
    await act(async () => {});
    await says("The page changed; nothing was written.");
    expect(plane().querySelector(".board-string-snap")).toBeNull();
    // The same words again: the region empties first, so a screen reader hears them a second time.
    drawFromA(plane(), 380, 60);
    await act(async () => {});
    expect(screen.getByRole("status").textContent).toBe("");
    await says("The page changed; nothing was written.");
    drawLink.mockRejectedValueOnce(new Error("disk"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    drawFromA(plane(), 380, 60);
    await act(async () => {});
    await says("Couldn’t add the link.");
    expect(plane().querySelector(".board-string-snap")).toBeNull();
  });

  it("a drop where notes overlap links to the one on top", async () => {
    const drawLink = vi.fn(async () => "linked" as const);
    const { plane } = setup({ notes: [A, B, note("D.md", 340, 40)], actions: { drawLink } });
    drawFromA(plane(), 380, 60);
    await act(async () => {});
    expect(drawLink).toHaveBeenCalledWith("A.md", "D.md");
  });

  it("without drawLink the pin moves the note as before and the menu has no Link to…", async () => {
    const { actions, plane, user } = setup();
    fireEvent.pointerDown(pinOf(/^A,/), { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 60, clientY: 10 });
    fireEvent.pointerUp(window, { clientX: 60, clientY: 10 });
    expect(actions.move).toHaveBeenCalled();
    expect(plane().querySelector(".board-string-draft")).toBeNull();
    noteButton(/^B,/).focus();
    await user.keyboard("{Shift>}{F10}{/Shift}");
    expect(screen.queryByRole("menuitem", { name: "Link to…" })).toBeNull();
  });

  it("Link to… lists the other notes, filters, chooses with the keyboard, and returns focus to the note", async () => {
    const drawLink = vi.fn(async () => "linked" as const);
    const { user } = setup({ notes: [A, B, C, note("Docs/Deep.md", 600, 0, { title: "Deep" })], actions: { drawLink } });
    noteButton(/^A,/).focus();
    await user.keyboard("{Shift>}{F10}{/Shift}");
    await user.click(screen.getByRole("menuitem", { name: "Link to…" }));
    const dialog = screen.getByRole("dialog", { name: "Link A to…" });
    const options = () => within(dialog).getAllByRole("option").map((o) => o.textContent);
    expect(options()).toEqual(["B", "C", "DeepDocs"]);
    await user.keyboard("c");
    expect(options()).toEqual(["C"]);
    await user.keyboard("{Backspace}{ArrowDown}{Enter}");
    expect(drawLink).toHaveBeenCalledWith("A.md", "C.md");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(noteButton(/^A,/));
    await says("Linked.");
  });

  it("Link to… is a picker beside the note, not a modal: Tab closes it and moves on from the note; a press outside closes it", async () => {
    const drawLink = vi.fn(async () => "linked" as const);
    const { region, user } = setup({ actions: { drawLink } });
    noteButton(/^A,/).focus();
    await user.keyboard("{Shift>}{F10}{/Shift}");
    await user.click(screen.getByRole("menuitem", { name: "Link to…" }));
    const picker = screen.getByRole("dialog", { name: "Link A to…" });
    expect(picker.getAttribute("aria-modal")).toBeNull();
    expect(document.activeElement).toBe(within(picker).getByRole("combobox"));
    await user.keyboard("{Tab}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Note: A" })); // back on A, then on to A's "…"
    fireEvent.contextMenu(noteButton(/^B,/), { clientX: 20, clientY: 20 });
    await user.click(screen.getByRole("menuitem", { name: "Link to…" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    await user.pointer({ keys: "[MouseLeft]", target: region });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(drawLink).not.toHaveBeenCalled();
  });

  it("Link to… chooses with a click; Escape closes without linking", async () => {
    const drawLink = vi.fn(async () => "linked" as const);
    const { user } = setup({ actions: { drawLink } });
    fireEvent.contextMenu(noteButton(/^B,/), { clientX: 20, clientY: 20 });
    await user.click(screen.getByRole("menuitem", { name: "Link to…" }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(drawLink).not.toHaveBeenCalled();
    fireEvent.contextMenu(noteButton(/^B,/), { clientX: 20, clientY: 20 });
    await user.click(screen.getByRole("menuitem", { name: "Link to…" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("option", { name: /^A/ }));
    expect(drawLink).toHaveBeenCalledWith("B.md", "A.md");
  });
});

function translate(el: HTMLElement): [number, number] {
  const m = /translate\(([-\d.e]+)px,\s*([-\d.e]+)px\)/.exec(el.style.transform)!;
  return [Number(m[1]), Number(m[2])];
}
function zoom(el: HTMLElement): number {
  return Number(/scale\(([\d.e-]+)\)/.exec(el.style.transform)![1]);
}

describe("BoardView with memories", () => {
  const card = (path: string, over: Partial<MemoryCard> = {}): MemoryCard => ({
    path, title: path.replace(/^.*\//, "").replace(/\.md$/, ""), kind: "preference", agent: "Claude Code", stated: false, stale: false, ageDays: 3, area: null, x: 600, y: 0, ...over,
  });
  const cards = [card("M/tabs.md", { stated: true }), card("M/old.md", { kind: "work", agent: "Codex", stale: true, ageDays: 40, x: 600, y: 200 })];
  const dotted: MentionString[] = [{ from: "M/tabs.md", to: "B.md", name: "B", mention: { start: 0, text: "B", occurrence: 0 } }];
  function withMemories(over: Partial<MemoryLayerProps> = {}) {
    const props: MemoryLayerProps = {
      cards,
      links: [{ from: "A.md", to: "M/tabs.md" }],
      dotted,
      badges: [{ name: "Claude Code", count: 1, agents: ["Claude Code"] }, { name: "Codex", count: 1, agents: ["Codex"] }],
      areas: [{ area: "thoth", count: 5, paths: ["M/tabs.md"] }],
      agent: null,
      onAgent: vi.fn(),
      onLink: vi.fn(),
      onTurnIntoPage: vi.fn(),
      ...over,
    };
    const actions: BoardActions = { open: vi.fn() };
    render(<BoardView label="Overview" notes={notes} strings={strings} actions={actions} memories={props} />);
    const region = screen.getByRole("application", { name: "Overview" });
    return { props, actions, region, user: userEvent.setup() };
  }

  it("draws a memory card with its kind in words, its agent and age, stated and stale marks", () => {
    const { region } = withMemories();
    const tabs = screen.getByRole("button", { name: "Preference memory: tabs, from Claude Code, 3 days old" });
    expect(tabs.getAttribute("data-kind")).toBe("preference");
    // The kind is drawn as a word (from CSS), and the visible text is the title only: the label holds the rest (WCAG 2.5.3).
    expect(tabs.querySelector(".board-memory-kind")?.getAttribute("data-text")).toBe("Preference");
    expect(tabs.textContent).toBe("tabs");
    expect(tabs.querySelector(".board-memory-stated")).toBeTruthy();
    const old = screen.getByRole("button", { name: "Work memory: old, from Codex, 40 days old, older than its check age" });
    expect(old.hasAttribute("data-stale")).toBe(true);
    // A real string to a page, and a dotted one for a mention.
    expect(region.querySelector('svg.board-strings path[data-from="A.md"][data-to="M/tabs.md"]')).toBeTruthy();
    expect(region.querySelector('svg.board-strings path.board-string-dotted[data-from="M/tabs.md"][data-to="B.md"]')).toBeTruthy();
  });

  it("of the memories just saved, at most 3 fly in; the rest, and a forgotten one, are drawn still", () => {
    const five = [1, 2, 3, 4, 5].map((i) => card(`M/n${i}.md`, { x: 0, y: 200 + i * 10 }));
    withMemories({ cards: [...five, ...cards], fresh: new Set(five.map((c) => c.path)), fading: new Set(["M/old.md"]) });
    const states = five.map((c) => screen.getByRole("button", { name: new RegExp(`memory: ${c.title},`) }).getAttribute("data-fresh"));
    expect(states).toEqual(["fly", "fly", "fly", "still", "still"]);
    expect(screen.getByRole("button", { name: /memory: old,/ }).hasAttribute("data-fading")).toBe(true);
  });

  it("the fly-in and the fade have no motion with reduced motion", () => {
    const css = readFileSync(fileURLToPath(import.meta.url).replace(/test[\\/][^\\/]+$/, "src/board/board.css"), "utf8");
    const reduced = css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toMatch(/\.board-memory\[data-fresh="fly"\][^{]*\{[^}]*animation: none/);
    expect(reduced).toMatch(/\.board-memory\[data-fading\][^{]*\{[^}]*transition: none/);
  });

  it("opens a memory like a note, and a dotted string's Link is in the card's menu", async () => {
    const { actions, props, user } = withMemories();
    const tabs = screen.getByRole("button", { name: /^Preference memory: tabs/ });
    await user.dblClick(tabs);
    expect(actions.open).toHaveBeenCalledWith("M/tabs.md");
    fireEvent.contextMenu(tabs);
    await user.click(await screen.findByRole("menuitem", { name: "Link B" }));
    expect(props.onLink).toHaveBeenCalledWith(dotted[0]);
  });

  it("badges filter by agent, and the filter dims the other agents' cards", async () => {
    const { props, user } = withMemories();
    await user.click(screen.getByRole("button", { name: "Show only memories from Codex" }));
    expect(props.onAgent).toHaveBeenCalledWith("Codex");
    cleanup();
    withMemories({ agent: "Codex" });
    expect(screen.getByRole("button", { name: /^Preference memory: tabs/ }).hasAttribute("data-dimmed")).toBe(true);
    expect(screen.getByRole("button", { name: /^Work memory: old/ }).hasAttribute("data-dimmed")).toBe(false);
    expect(screen.getByRole("button", { name: "Show only memories from Codex" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("a topic that glows offers Turn into a page", async () => {
    const { props, user } = withMemories();
    await user.click(screen.getByRole("button", { name: "Turn into a page: thoth" }));
    expect(props.onTurnIntoPage).toHaveBeenCalledWith("thoth");
  });

  it("below 40 % memory cards are squares in the page squares' SVG", async () => {
    const { region } = withMemories();
    for (let i = 0; i < 6; i++) fireEvent.keyDown(region, { key: "-" });
    await waitFor(() => expect(region.querySelector("svg.board-squares")).toBeTruthy());
    expect(region.querySelectorAll('svg.board-squares rect[data-kind="preference"], svg.board-squares rect[data-kind="work"]')).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /memory:/ })).toBeNull();
  });

  it("the list view lists memories by kind, with their mentions to link and Turn into a page", async () => {
    const { props, user } = withMemories();
    await user.click(screen.getByRole("button", { name: "List view" }));
    const group = screen.getByRole("list", { name: "Preference memories" });
    expect(within(group).getByRole("button", { name: "tabs" })).toBeTruthy();
    await user.click(within(screen.getByRole("list", { name: "Pages tabs mentions" })).getByRole("button", { name: "Link B" }));
    expect(props.onLink).toHaveBeenCalledWith(dotted[0]);
    expect(screen.getByText(/40 days old, older than its check age/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Turn into a page: thoth" }));
    expect(props.onTurnIntoPage).toHaveBeenCalledWith("thoth");
    // The agent filter is there too, as buttons.
    expect(screen.getByRole("button", { name: "Show only memories from Claude Code" })).toBeTruthy();
  });

  it("in the list view, hovering an agent leaves the list as it is; choosing one lists only its memories", async () => {
    const { user } = withMemories();
    await user.click(screen.getByRole("button", { name: "List view" }));
    await user.hover(screen.getByRole("button", { name: "Show only memories from Codex" }));
    expect(screen.getByRole("list", { name: "Preference memories" })).toBeTruthy(); // tabs, Claude Code's, still listed
    cleanup();
    withMemories({ agent: "Codex" });
    await userEvent.setup().click(screen.getByRole("button", { name: "List view" }));
    expect(screen.queryByRole("list", { name: "Preference memories" })).toBeNull();
    expect(screen.getByRole("list", { name: "Work memories" })).toBeTruthy();
  });

  it("the glow has no animation with reduced motion", () => {
    const css = readFileSync(fileURLToPath(import.meta.url).replace(/test[\\/][^\\/]+$/, "src/board/board.css"), "utf8");
    const reducedBlock = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reducedBlock).toMatch(/\.board-area[^{]*\{[^}]*animation: none/);
  });
});

describe("BoardView, the note's \"…\" (0.15 Board look)", () => {
  const items = () => screen.getAllByRole("menuitem").map((i) => i.textContent);
  const more = (title: string) => screen.getByRole("button", { name: `Note: ${title}` });
  const full = { unpin: vi.fn(), reveal: vi.fn(), drawLink: vi.fn(async () => "linked" as const) };

  it("every note and every List row has a \"…\" with the same menu as right-click and Shift+F10", async () => {
    const { user } = setup({ actions: full });
    const fromKeys: Record<string, (string | null)[]> = {};
    for (const n of notes) {
      noteButton(new RegExp(`^${n.title},`)).focus();
      await user.keyboard("{Shift>}{F10}{/Shift}");
      fromKeys[n.title] = items();
      await user.keyboard("{Escape}");
      expect(more(n.title).getAttribute("aria-haspopup")).toBe("menu");
      await user.click(more(n.title));
      expect(more(n.title).getAttribute("aria-expanded")).toBe("true");
      expect(items()).toEqual(fromKeys[n.title]);
      await user.keyboard("{Escape}");
      expect(document.activeElement, "Escape gives focus back to the \"…\"").toBe(more(n.title));
      fireEvent.contextMenu(noteButton(new RegExp(`^${n.title},`)), { clientX: 20, clientY: 20 });
      expect(items()).toEqual(fromKeys[n.title]);
      await user.keyboard("{Escape}");
    }
    expect(fromKeys["A"]).toEqual(["Open", "Open in new tab", "Link to…", "Remove from board", "Reveal in sidebar"]);
    await user.click(screen.getByRole("button", { name: "List view" }));
    for (const n of notes) {
      await user.click(more(n.title));
      expect(items(), `List row ${n.title}`).toEqual(fromKeys[n.title]);
      await user.keyboard("{Escape}");
      expect(document.activeElement).toBe(more(n.title));
    }
    // A List row's Shift+F10 opens the same menu too.
    screen.getByRole("button", { name: "A" }).focus();
    await user.keyboard("{Shift>}{F10}{/Shift}");
    expect(items()).toEqual(fromKeys["A"]);
  });

  it("a second press on an open \"…\" closes its menu instead of opening it again", async () => {
    const { user } = setup({ actions: full });
    await user.click(more("A"));
    expect(screen.getByRole("menu")).toBeTruthy();
    await user.click(more("A"));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("a press on the \"…\" never drags the note or pans the board", () => {
    const { actions, plane } = setup({ actions: full });
    const before = plane().style.transform;
    const b = noteButton(/^B,/);
    fireEvent.pointerDown(more("B"), { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 60, clientY: 40 });
    fireEvent.pointerUp(window, { clientX: 60, clientY: 40 });
    expect(b.style.left).toBe("300px");
    expect(b.hasAttribute("data-lifted")).toBe(false);
    expect(actions.move).not.toHaveBeenCalled();
    expect(plane().style.transform).toBe(before);
  });

  it("stays 28 px on screen at any zoom; at 45 % it is gone and Shift+F10 and right-click still open the menu", async () => {
    const { region, plane, user } = setup({ actions: full });
    const css = readFileSync(fileURLToPath(import.meta.url).replace(/test[\\/][^\\/]+$/, "src/board/board.css"), "utf8");
    expect(css).toMatch(/\.board-more \{[^}]*scale:\s*calc\(1 \/ var\(--board-zoom/);
    expect(plane().style.getPropertyValue("--board-zoom")).toBe("1");
    // Three steps out: 51 %, the "…" is still there.
    region.focus();
    await user.keyboard("---");
    expect(screen.getByRole("group", { name: "Zoom" }).textContent).toContain("51%");
    expect(more("A")).toBeTruthy();
    // Ctrl+wheel to 45 %.
    fireEvent.wheel(region, { deltaY: Math.log(0.512 / 0.45) * 100, ctrlKey: true });
    expect(screen.getByRole("group", { name: "Zoom" }).textContent).toContain("45%");
    expect(screen.queryByRole("button", { name: /^Note: / })).toBeNull();
    noteButton(/^A,/).focus();
    await user.keyboard("{Shift>}{F10}{/Shift}");
    expect(items()).toEqual(["Open", "Open in new tab", "Link to…", "Remove from board", "Reveal in sidebar"]);
    await user.keyboard("{Escape}");
    fireEvent.contextMenu(noteButton(/^A,/), { clientX: 20, clientY: 20 });
    expect(screen.getByRole("menu")).toBeTruthy();
  });

  it("a focused \"…\" that goes below 50 % gives focus to its note, not the page", async () => {
    const { region } = setup({ actions: full });
    act(() => more("A").focus());
    fireEvent.wheel(region, { deltaY: Math.log(1 / 0.45) * 100, ctrlKey: true });
    expect(screen.queryByRole("button", { name: /^Note: / })).toBeNull();
    expect(document.activeElement).toBe(noteButton(/^A,/));
  });

  it("Remove from board says the page stays", async () => {
    const { user } = setup({ actions: full });
    await user.click(more("B"));
    await user.click(screen.getByRole("menuitem", { name: "Remove from board" }));
    expect(full.unpin).toHaveBeenCalledWith("B.md");
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Removed “B” from the board. The page stays."));
  });

  it("strings are Moon at 72 % and drawn before the notes, so they run behind them", () => {
    const { region } = setup();
    const css = readFileSync(fileURLToPath(import.meta.url).replace(/test[\\/][^\\/]+$/, "src/board/board.css"), "utf8");
    expect(css).toMatch(/\.board-strings path \{[^}]*stroke:\s*color-mix\(in srgb, var\(--thoth-moon\) 72%, transparent\)/);
    const plane = region.querySelector(".board-plane")!;
    const kids = [...plane.children];
    expect(kids.indexOf(plane.querySelector("svg.board-strings")!)).toBeLessThan(kids.indexOf(plane.querySelector(".board-note")!));
  });

  it("the zoom controls and the status sit outside the canvas, so a press on them never pans it", () => {
    const { region } = setup();
    const zoom = screen.getByRole("group", { name: "Zoom" });
    expect(region.contains(zoom)).toBe(false);
    expect(region.contains(screen.getByRole("status"))).toBe(false);
    expect(zoom.closest(".board-stage")).toBe(region.closest(".board-stage"));
  });
});

it("supports Undo from the focus target after removing a note in List view", async () => {
  const { user, actions } = setup({ actions: { unpin: vi.fn(), undo: vi.fn(), redo: vi.fn() } });
  await user.click(screen.getByRole("button", { name: "List view" }));
  const more = screen.getByRole("button", { name: "Note: A" });
  await user.click(more);
  await user.click(await screen.findByRole("menuitem", { name: /remove/i }));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "List view" }));
  await user.keyboard("{Control>}z{/Control}");
  expect(actions.undo).toHaveBeenCalledTimes(1);
  await user.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
  expect(actions.redo).toHaveBeenCalledTimes(1);
});

it("lets the IME consume Enter in the Link to picker", async () => {
  const { user, actions } = setup({ actions: { drawLink: vi.fn().mockResolvedValue("linked") } });
  noteButton(/^A,/).focus();
  await user.keyboard("{Shift>}{F10}{/Shift}");
  await user.click(await screen.findByRole("menuitem", { name: /link to/i }));
  const picker = await screen.findByRole("combobox");
  fireEvent.compositionStart(picker);
  fireEvent.keyDown(picker, { key: "Enter", isComposing: true, keyCode: 229 });
  expect(actions.drawLink).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(picker);
  fireEvent.compositionEnd(picker);
  await user.keyboard("{Enter}");
  expect(actions.drawLink).toHaveBeenCalledTimes(1);
});
