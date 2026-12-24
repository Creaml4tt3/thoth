/**
 * The waiting card (spec 5.8, DECISIONS.md "Agent cards"), in the page panel's bottom slot under the toasts: one card
 * for what waits for an answer, with its answer buttons, and "1 of 2" to page through the others.
 *
 * - It never takes focus and never moves the caret: it arrives (once, 300 ms, none under reduced motion) and waits.
 * - ⌘↩ (Ctrl+Enter) works only with focus on the card and runs its main button, Review changes; on a permission card
 *   it does nothing, so Allow only ever takes its own click or key. Esc on the card means Later: it folds to a pill.
 * - A card names its space; away from that space it offers only Review.
 * - After an answer the next card's buttons are inert for 600 ms, so a double click answers once.
 * - While it shows, the page's scroll area keeps room for it (shell.css, `--thoth-card-height`).
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { Icon } from "@thoth/app-ui/ui/Icon.tsx";
import { IconButton } from "@thoth/app-ui/ui/IconButton.tsx";
import { tip } from "@thoth/app-ui/ui/Tooltip.tsx";
import { focusGuarded, once } from "@thoth/app-ui/ui/guards.ts";
import { toast } from "@thoth/app-ui/ui/toast.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { useRunWaiting } from "../agents/waiting.ts";
import { headArt } from "../mascot/MascotArt.tsx";
import { onShowWaiting, useWaiting, type WaitingItem, type WaitingWho } from "./waiting.ts";

/** How long the next card ignores clicks after an answer (DECISIONS.md, Agent cards). */
export const NEXT_CARD_MS = 600;
/** How many files a card lists before "and N more". */
const FILES = 3;
const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const MAIN_KEYS = IS_MAC ? "⌘↩" : "Ctrl+Enter";

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => Array.from(w)[0]!)
    .join("")
    .slice(0, 2)
    .toUpperCase();

function Who({ who }: { who: WaitingWho }) {
  const t = useDesktopStrings().waiting;
  if ("thoth" in who) return <img className="wait-face" src={headArt("review")} alt="" />;
  return (
    <span className="wait-app" aria-hidden="true">
      {initials(who.app)}
      <span className="wait-badge">{t.app}</span>
    </span>
  );
}

/** `here`: the space on screen (this window's Private Space root, or a workspace's key on a workspace page). */
export function WaitingCard({ here }: { here: string }) {
  useRunWaiting();
  const items = useWaiting();
  const t = useDesktopStrings().waiting;
  const titleId = useId();
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [folded, setFolded] = useState(false);
  const [cooling, setCooling] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const at = useRef(0);
  /** The item being answered (its buttons do nothing more), and the one answered last (its leaving cools the next). */
  const busy = useRef<string | null>(null);
  const answered = useRef<string | null>(null);
  const coolTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** Where focus goes after the person folded or unfolded the card (their own action, never an arrival). */
  const focusTo = useRef<"pill" | "card" | null>(null);

  // The card on screen stays while others arrive: a new one never takes the place of the one under the pointer.
  let index = items.findIndex((i) => i.id === currentId);
  if (index < 0) index = Math.min(at.current, items.length - 1);
  const item: WaitingItem | undefined = items[index];

  useEffect(() => {
    at.current = Math.max(0, index);
    if (item && item.id !== currentId) setCurrentId(item.id);
    if (!item && folded) setFolded(false);
  });

  // The answered card left: the next one ignores clicks for a moment.
  useEffect(() => {
    if (answered.current === null || item?.id === answered.current) return;
    answered.current = null;
    if (!item) return;
    setCooling(true);
    clearTimeout(coolTimer.current);
    coolTimer.current = setTimeout(() => setCooling(false), NEXT_CARD_MS);
  }, [item?.id]); // eslint-disable-line react-hooks/exhaustive-deps -- only a change of the card on screen counts
  useEffect(() => () => clearTimeout(coolTimer.current), []);

  // The bell's entry or ⌘K asked for it: that item, unfolded, with focus on its safe button.
  const [, setAsked] = useState(0);
  useEffect(
    () =>
      onShowWaiting((id) => {
        if (id) setCurrentId(id);
        focusTo.current = "card";
        setFolded(false);
        setAsked((n) => n + 1);
      }),
    [],
  );

  // Room under the writing: the page's scroll area grows by the card's height (shell.css adds the 16 px).
  const shown = item !== undefined;
  useLayoutEffect(() => {
    const el = root.current;
    const main = el?.closest<HTMLElement>(".main");
    if (!el || !main) return;
    // The layout height: the arrival scales the card, and a scaled box measures too small.
    const fit = () => main.style.setProperty("--thoth-card-height", `${el.offsetHeight}px`);
    fit();
    main.setAttribute("data-waiting", "");
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(fit) : null;
    observer?.observe(el);
    return () => {
      observer?.disconnect();
      main.removeAttribute("data-waiting");
      main.style.removeProperty("--thoth-card-height");
    };
  }, [shown]);

  useLayoutEffect(() => {
    const to = focusTo.current;
    focusTo.current = null;
    if (!to || !root.current) return;
    const el = to === "pill" ? root.current.querySelector<HTMLElement>(".wait-pill") : root.current.querySelector<HTMLElement>("[data-safe]");
    if (el) focusGuarded(el);
  });

  if (!item) return null;

  const answer = (act: () => Promise<void> | void) =>
    once(() => {
      if (cooling || busy.current !== null) return;
      const id = item.id;
      busy.current = id;
      answered.current = id;
      void Promise.resolve()
        .then(act)
        .catch((error: unknown) => {
          // Still waiting: its leaving is not the answer's.
          if (answered.current === id) answered.current = null;
          toast(t.failed(error instanceof Error ? error.message : String(error)), { kind: "error", id: `waiting:${id}` });
        })
        .finally(() => {
          if (busy.current === id) busy.current = null;
        });
    });
  const review = () => {
    if (cooling || item.kind !== "changes") return;
    setFolded(true);
    item.review();
  };
  const fold = (from: "key" | "click") => {
    if (from === "key" || root.current?.contains(document.activeElement)) focusTo.current = "pill";
    setFolded(true);
  };
  const go = (step: number) => setCurrentId(items[(index + step + items.length) % items.length]!.id);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      fold("key");
    } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      // The main button, never Allow: a permission is answered only by its own button.
      event.preventDefault();
      event.stopPropagation();
      if (item.kind === "changes") review();
    }
  };

  if (folded) {
    return (
      <div ref={root} className="wait" role="region" aria-label={t.region}>
        <Button
          className="wait-pill"
          aria-label={`${t.pill(items.length)}. ${t.expand}`}
          onClick={() => {
            focusTo.current = "card";
            setFolded(false);
          }}
        >
          <Who who={item.who} />
          <span aria-hidden="true">{t.pill(items.length)}</span>
          <Icon name="chevron-up" />
        </Button>
      </div>
    );
  }

  const away = item.kind === "changes" && item.space.key !== here;
  const meta = [item.meta, item.kind === "changes" ? t.inSpace(item.space.name) : undefined].filter(Boolean).join(" · ");
  return (
    <div ref={root} className="wait" role="region" aria-label={t.region}>
      <div className="wait-card" role="group" aria-labelledby={titleId} data-kind={item.kind} onKeyDown={onKeyDown}>
        <Who who={item.who} />
        <div className="wait-main">
          <div className="wait-head">
            <b id={titleId}>{item.title}</b>
            {meta && <span className="wait-meta">{meta}</span>}
          </div>
          {item.kind === "permission" ? (
            item.body.map((line) => (
              <p key={line} className="wait-body">
                {line}
              </p>
            ))
          ) : (
            <ul className="wait-files">
              {item.files.slice(0, FILES).map((file, i) => (
                <li key={`${file.path}\n${i}`}>
                  <Icon name="page" />
                  <span className="wait-path">{file.path}</span>
                  {file.added !== undefined && file.added > 0 && (
                    <span className="wait-add">
                      <span aria-hidden="true">+{file.added}</span>
                      <span className="sr-only">{t.added(file.added)}</span>
                    </span>
                  )}
                  {file.removed !== undefined && file.removed > 0 && (
                    <span className="wait-del">
                      <span aria-hidden="true">−{file.removed}</span>
                      <span className="sr-only">{t.removed(file.removed)}</span>
                    </span>
                  )}
                </li>
              ))}
              {item.files.length > FILES && <li className="wait-more">{t.more(item.files.length - FILES)}</li>}
            </ul>
          )}
          <div className="wait-actions" inert={cooling} data-cooling={cooling ? "" : undefined}>
            {item.kind === "permission" ? (
              <>
                <Button variant="primary" onClick={answer(item.allow)}>
                  {t.allow}
                </Button>
                <Button variant="quiet" data-safe="" onClick={answer(item.deny)}>
                  {t.deny}
                </Button>
              </>
            ) : (
              <>
                <Button variant="primary" data-safe="" aria-keyshortcuts={IS_MAC ? "Meta+Enter" : "Control+Enter"} {...tip(t.review, MAIN_KEYS)} onClick={once(review)}>
                  {t.review}
                </Button>
                {!away && item.applyAll && (
                  <Button variant="ghost" onClick={answer(item.applyAll)}>
                    {t.applyAll}
                  </Button>
                )}
                {!away && (
                  <Button variant="quiet" onClick={answer(item.decline)}>
                    {t.decline}
                  </Button>
                )}
              </>
            )}
            {items.length > 1 && (
              <span className="wait-nav">
                <IconButton icon="chevron-left" label={t.previous} onClick={() => go(-1)} />
                <span>{t.position(index + 1, items.length)}</span>
                <IconButton icon="chevron-right" label={t.next} onClick={() => go(1)} />
              </span>
            )}
          </div>
        </div>
        <IconButton className="wait-later" icon="chevron-down" label={t.later} aria-keyshortcuts="Escape" data-tip-keys="Esc" onClick={() => fold("click")} />
      </div>
    </div>
  );
}
