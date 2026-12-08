/**
 * Mock-up (`pnpm proto` only) of the first-run tour (ADR-0032) in the 0.15.0 look. Same steps, same text, same
 * behaviour as `Tour.tsx`: beside a real control, not modal, Back / Next / Skip tour, "3 of 7", focus moves in and
 * back, Escape skips, the control is described by the step and ringed, a step after the first is said aloud.
 *
 * What changes: raised paper with 12 px corners and no border, 13 px text, 32 px buttons, a small moon that fills
 * as the tour goes on, a quiet ring, and a 100 ms fade between steps instead of a rise. Next and Back ignore the
 * second click of a double click, so one double click never skips a step, and a click in the
 * first 500 ms is taken as the tail of the click that started the tour.
 *
 * The anchors are today's (steps.ts). Where 0.15.0 moves a control, see ANCHORS_0_15 below.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { placeBeside, type Placement } from "@thoth/app-ui/ui/place.ts";
import { shellRoot } from "@thoth/app-ui/order/ContextMenu.tsx";
import { currentPlatform, shortcutText } from "@thoth/app-ui/keyboard/shortcuts.ts";
import { useDesktopStrings } from "../../../strings/index.ts";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { toast } from "@thoth/app-ui/ui/toast.ts";
import { useSession } from "../../../app/context.ts";
import { tourProtoStrings } from "./strings.ts";
import { MoonDisc } from "../../onboarding/proto/moon.tsx";
import { TOUR_STEPS, anchorOf, availableSteps, type TourStep, type TourStepId } from "../steps.ts";
import { clearTour, markTourSeen, useTourRequest } from "../store.ts";
import "./tour.css";

/**
 * Where each step points in the 0.15.0 frame (the Level 1 mock-up, .tmp/redesign/body.html), for when the frame is
 * built. Today's selectors are in steps.ts.
 */
export const ANCHORS_0_15: Record<TourStepId, string> = {
  tree: "the Pages tree under the PAGES label (same place, new rows)",
  create: "moves: the single New page + in the PAGES label (⌘N); New folder and Import go to its menu",
  search: "renamed: the Search field under the space switcher (⌘K)",
  editor: "same: the open page's first block",
  tabs: "moves: the tabs in the one top bar, beside the window buttons",
  home: "splits: Home is the first of the Home / Timeline / Board switch; leaving a Private Space moves into the space switcher at the top",
  assistant: "moves: the Assistant button in the sidebar footer (the mascot flies out from it)",
};

const WAIT_MS = 3000;
const view = () => ({ width: document.documentElement.clientWidth || window.innerWidth, height: document.documentElement.clientHeight || window.innerHeight });

function describe(el: Element, id: string, add: boolean) {
  const ids = (el.getAttribute("aria-describedby") ?? "").split(/\s+/).filter((x) => x && x !== id);
  if (add) ids.push(id);
  if (ids.length > 0) el.setAttribute("aria-describedby", ids.join(" "));
  else el.removeAttribute("aria-describedby");
}

/** A pointer click this soon after the tour appears is the tail of the click that started it, not an answer. */
const SETTLE_MS = 500;

export function ProtoTour() {
  const request = useTourRequest();
  const t = useDesktopStrings().tour;
  const p = tourProtoStrings(useStrings().lang);
  const { vault, openPage } = useSession();
  /** The ending card is on screen (after the last step's Next). */
  const [ending, setEnding] = useState(false);
  const [steps, setSteps] = useState<TourStep[] | null>(null);
  const [index, setIndex] = useState(0);
  const [place, setPlace] = useState<Placement | null>(null);
  const [said, setSaid] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const before = useRef<Element | null>(null);
  const shownAt = useRef(0);
  const titleId = useId();
  const bodyId = useId();
  const searchKeys = useMemo(() => shortcutText("palette.open", "desktop", currentPlatform()), []);

  useEffect(() => {
    if (!request) return;
    let live = true;
    // Mock-up: the editor step needs an open page. From Settings or Home there is none, so the tour used to drop the
    // step and say "6 of 6". Open the first page first (Home, if there is one), then count the steps.
    const editor = TOUR_STEPS.find((s) => s.id === "editor")!;
    let opened = false;
    const begin = () => {
      if (!live) return;
      setEnding(false);
      const found = availableSteps(TOUR_STEPS);
      if (found.length === 0) return clearTour();
      before.current = document.activeElement;
      shownAt.current = performance.now();
      setSteps(found);
      setIndex(0);
      setSaid("");
    };
    const waitFor = request.waitFor === null ? editor : TOUR_STEPS.find((s) => s.id === request.waitFor)!;
    if (request.waitFor === null && !anchorOf(editor) && !opened) {
      opened = true;
      void vault.listPages().then((pages) => {
        const md = pages.filter((pg) => /\.md$/i.test(pg.path) && !pg.path.includes("/"));
        const first = md.find((pg) => /^home\.md$/i.test(pg.path)) ?? md[0] ?? pages.find((pg) => /\.md$/i.test(pg.path));
        if (live && first) openPage(first.path);
      });
    }
    const until = Date.now() + WAIT_MS;
    const timer = setInterval(() => {
      if (!anchorOf(waitFor) && Date.now() < until) return;
      clearInterval(timer);
      begin();
    }, 50);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [request]);
  useEffect(() => () => clearTour(), []);

  const step = steps?.[index] ?? null;
  // No ring while the ending card shows.
  const anchor = step && !ending ? anchorOf(step) : null;

  const end = (how: "finished" | "skipped") => {
    markTourSeen(how);
    setEnding(false);
    if (how === "skipped") toast(p.skipped, { kind: "info", id: "tour" });
    setSteps(null);
    setPlace(null);
    clearTour();
    const back = before.current;
    before.current = null;
    if (back instanceof HTMLElement && back.isConnected && back !== document.body) back.focus();
  };

  useEffect(() => {
    if (!steps || !step || anchor || ending) return;
    const next = steps.findIndex((s, i) => i > index && anchorOf(s) !== null);
    if (next >= 0) setIndex(next);
    else {
      setSteps(null);
      clearTour();
    }
  });

  useEffect(() => {
    if (!anchor) return;
    describe(anchor, bodyId, true);
    anchor.setAttribute("data-ptour-anchor", "");
    return () => {
      describe(anchor, bodyId, false);
      anchor.removeAttribute("data-ptour-anchor");
    };
  }, [anchor, bodyId]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !anchor || !step) return;
    const near = (step.placeAt ? anchor.querySelector(step.placeAt) : null) ?? anchor;
    const measure = () => setPlace(placeBeside(near.getBoundingClientRect(), el.getBoundingClientRect(), view(), step.sides, { gap: 12 }));
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [anchor, step]);

  const placed = place !== null;
  useEffect(() => {
    if (step && placed) primary.current?.focus();
  }, [step, placed]);

  // The last step's Next leads here: a short ending in the middle of the window, so the tour never just vanishes.
  if (ending && steps) {
    return createPortal(
      <div ref={box} className="ptour ptour-end" role="dialog" aria-labelledby={titleId} aria-describedby={bodyId} style={{}} onKeyDown={(event) => event.key === "Escape" && (event.preventDefault(), end("finished"))}>
        <div className="ptour-step">
          <MoonDisc className="ptour-moon ptour-end-moon" phase={0.5} size={40} />
          <h2 id={titleId} className="ptour-title">
            {p.doneTitle}
          </h2>
          <p id={bodyId} className="ptour-body">
            {p.doneBody}
          </p>
          <div className="ptour-actions">
            <Button variant="ghost" onClick={(event) => !(event.detail > 1) && (setEnding(false), setIndex(steps.length - 1))}>
              {t.back}
            </Button>
            <Button ref={primary} variant="primary" onClick={(event) => !(event.detail > 1) && end("finished")} autoFocus>
              {p.doneButton}
            </Button>
          </div>
        </div>
      </div>,
      shellRoot(),
    );
  }
  if (!steps || !step || !anchor) return null;
  const text = t.steps[step.id];
  const body = typeof text.body === "function" ? text.body(searchKeys) : text.body;
  const last = index === steps.length - 1;
  const go = (to: number) => {
    setIndex(to);
    const next = steps[to]!;
    const nextText = t.steps[next.id];
    setSaid(`${t.progress(to + 1, steps.length)}. ${nextText.title}. ${typeof nextText.body === "function" ? nextText.body(searchKeys) : nextText.body}`);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    end("skipped");
  };
  // The second click of a double click (the first already acted), or a click that lands as the tour appears, does
  // nothing. Keys (detail 0) always act.
  const stray = (event: MouseEvent) => event.detail > 1 || (event.detail > 0 && performance.now() - shownAt.current < SETTLE_MS);
  const style: CSSProperties = place ? { top: place.top, left: place.left } : { top: 0, left: 0, visibility: "hidden" };
  // The moon fills from a thin crescent on the first step to full on the last.
  const phase = steps.length > 1 ? 0.04 + (0.46 * index) / (steps.length - 1) : 0.5;

  return createPortal(
    <div ref={box} className="ptour" role="dialog" aria-labelledby={titleId} aria-describedby={bodyId} data-side={place?.side ?? "bottom"} data-step={step.id} data-moving={index > 0 ? "" : undefined} style={style} onKeyDown={onKeyDown}>
      <div className="ptour-step">
        <p className="ptour-progress">
          <MoonDisc className="ptour-moon" phase={phase} size={14} />
          {t.progress(index + 1, steps.length)}
        </p>
        <h2 id={titleId} className="ptour-title">
          {text.title}
        </h2>
        <p id={bodyId} className="ptour-body">
          {body}
        </p>
        <div className="ptour-actions">
          <Button variant="quiet" className="ptour-skip" onClick={(event) => !stray(event) && end("skipped")}>
            {t.skip}
          </Button>
          <span className="ptour-nav">
            {index > 0 && (
              <Button variant="ghost" onClick={(event) => !stray(event) && go(index - 1)}>
                {t.back}
              </Button>
            )}
            <Button ref={primary} variant="primary" onClick={(event) => !stray(event) && (last ? setEnding(true) : go(index + 1))}>
              {t.next}
            </Button>
          </span>
        </div>
      </div>
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {said}
      </div>
    </div>,
    shellRoot(),
  );
}
