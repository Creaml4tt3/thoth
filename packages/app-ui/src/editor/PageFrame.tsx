import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject, type WheelEvent } from "react";
import { isMarkdownPath, stripExtension } from "@thoth/domain";
import { Button } from "../ui/Button.tsx";
import { Icon } from "../ui/Icon.tsx";
import { tip } from "../ui/Tooltip.tsx";
import { useShortcutHint } from "../keyboard/hints.ts";
import { useStrings } from "../strings/index.ts";
import { ConflictDialog } from "./ConflictDialog.tsx";
import { PageEditor, type PageEditorHandle } from "./PageEditor.tsx";
import { createEditorContext } from "./context.ts";
import { EMPTY_LOOKUP, type LinkLookup } from "./links.ts";
import type { PageMedia } from "./media.ts";
import { EMPTY_SUGGESTER, type LinkSuggester } from "./link-suggest.ts";
import { registerEditorActions } from "../keyboard/editor-actions.ts";
import { usePageSession } from "./usePageSession.ts";
import { usePageHost, type ExportTarget } from "./host.ts";
import { canType, type PageDates, type PageStore, type SaveStatus } from "./page-session.ts";
import type { EditorStrings } from "../strings/en.ts";
import { EDITOR_MODES, pageEditorMode, rememberPageEditorMode, type EditorMode } from "./mode.ts";
import { loadPlainEditor, plainEditorNow } from "./plain/load.ts";
import { pageKey } from "./session-pool.ts";
import { HistoryDialog } from "../history/HistoryDialog.tsx";
import { HistoryButton, HistoryMenuButton } from "../history/HistoryButton.tsx";
import { useHistoryRequest } from "../history/request.ts";
import type { HistorySource } from "../history/model.ts";
import type { PageSession } from "./page-session.ts";
import { usePaneActive } from "../tabs/pane.ts";
import { takeCaretRequest } from "./caret-request.ts";
import type { OpenOptions } from "../tabs/model.ts";
import type { Caret } from "./caret.ts";

/** Where each page was left (a tab switched away from, the page closed): its caret, its scroll, and whether it had focus. */
const left = new Map<string, Left>();
/** The pages left in this very moment: a page in both panes goes from both in one render. */
const leaving = new Set<string>();
interface Left {
  caret: Caret;
  scrollTop: number;
  focused: boolean;
  /** The same caret by lines, for a page whose text a rename changed. */
  at: { anchor: Place; head: Place };
  /** Its file has another name since, and its title may have too. */
  renamed?: true;
}

/** Page files of `space` moved (`from` is a page or a folder): where each was left goes with it, or is forgotten without `keep`. */
export function caretsFollow(space: string, from: string, to: string, keep = true): void {
  const start = pageKey({ kind: "file" }, space, "");
  const under = (key: string, path: string) => key === start + path || key.startsWith(`${start}${path}/`);
  // A page that had the new name before is gone.
  for (const key of [...left.keys()]) if (under(key, to)) left.delete(key);
  for (const [key, was] of [...left]) {
    if (!under(key, from)) continue;
    left.delete(key);
    if (keep) left.set(start + to + key.slice(start.length + from.length), { ...was, renamed: true });
  }
}

/** A place in a text: its line, and that line's text on both sides of it. */
interface Place {
  line: number;
  before: string;
  after: string;
}

function placeOf(text: string, offset: number): Place {
  const above = text.slice(0, offset).split("\n");
  return { line: above.length - 1, before: above.at(-1)!, after: text.slice(offset).split("\n", 1)[0]! };
}

/** Where `place` is in `text`. A rename or a move writes the title and links anew, each inside its line: no line comes or goes, but for a title that its frontmatter folds over two. */
function offsetOf({ line, before, after }: Place, text: string): number {
  const lines = text.split("\n");
  const n = Math.min(line, lines.length - 1);
  const now = lines[n]!;
  // At a line's end it stays at the end, also when the new title starts with the old one.
  const column = after.trim() !== "" && now.startsWith(before) ? before.length : Math.max(0, now.length - after.length);
  return lines.slice(0, n).reduce((sum, l) => sum + l.length + 1, column);
}

const moved = ({ caret, at }: Left, text: string): Caret => ({ anchor: offsetOf(at.anchor, text), head: offsetOf(at.head, text), ...(caret.line ? { line: true } : {}) });

function ModeSwitch({ mode, disabled, onChange }: { mode: EditorMode; disabled: boolean; onChange(mode: EditorMode): void }) {
  const t = useStrings().editor;
  const hint = useShortcutHint("editor.mode");
  return (
    <div className="mode-switch" role="group" aria-label={t.modeGroup}>
      {EDITOR_MODES.map((m) => (
        <button
          key={m.id}
          type="button"
          className="icon-btn mode-option"
          aria-label={t.modes[m.id].label}
          aria-pressed={mode === m.id}
          {...(hint ? { "aria-keyshortcuts": hint.aria } : {})}
          {...tip(t.modes[m.id].label, hint?.keys, t.modes[m.id].hint)}
          disabled={disabled}
          onClick={() => onChange(m.id)}
        >
          <Icon name={m.id === "blocks" ? "blocks" : "text"} />
          <span className="mode-option-label" aria-hidden="true">
            {t.modes[m.id].label}
          </span>
        </button>
      ))}
    </div>
  );
}

/** Under this header width (px) History moves from its own button into the "…" menu: the page's crumb needs the room. */
export const HEADER_COMPACT_BELOW = 560;

/** True while the element is narrower than `below` px. Unknown (false) until the first measure. */
function useNarrow(el: RefObject<HTMLElement | null>, below: number): boolean {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const node = el.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver((entries) => {
      const width = entries[entries.length - 1]?.contentRect.width;
      if (width !== undefined) setNarrow(width < below);
    });
    watch.observe(node);
    return () => watch.disconnect();
  }, [el, below]);
  return narrow;
}

function Breadcrumbs({ badge, parts, onCrumb, onBadge, info, status, announce, onHistory, onExport, children }: PageFrameProps["crumbs"] & { info?: ReactNode; status: SaveStatus; announce: string; onHistory?: (() => void) | undefined; onExport?: ((kind: "pdf" | "image") => void) | undefined; children?: ReactNode }) {
  const t = useStrings().editor;
  const header = useRef<HTMLElement>(null);
  const compact = useNarrow(header, HEADER_COMPACT_BELOW);
  const trail = useRef<HTMLElement>(null);
  const path = parts.join("\n");
  // Start at the end, where the page's own crumb is, and stay there when the row's width changes, unless the person
  // scrolled it away from the end.
  useLayoutEffect(() => {
    const el = trail.current;
    if (!el) return;
    let pinned = true;
    // Where the end was when last seen. A scroll event the browser sends after a layout change (it clamped scrollLeft
    // to a shorter row) is judged against that, not against a row that has grown again since: otherwise it reads as the
    // person scrolling away from the end, and the page's crumb is left cut off.
    let edge = 0;
    const end = () => {
      if (pinned) el.scrollLeft = el.scrollWidth;
      edge = el.scrollWidth - el.clientWidth;
    };
    const scrolled = () => {
      const now = el.scrollWidth - el.clientWidth;
      pinned = el.scrollLeft >= Math.min(edge, now) - 1;
      edge = now;
    };
    end();
    el.addEventListener("scroll", scrolled, { passive: true });
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(end);
    watch?.observe(el);
    return () => {
      el.removeEventListener("scroll", scrolled);
      watch?.disconnect();
    };
  }, [path]);
  // A plain wheel scrolls the row sideways (nothing above it scrolls vertically, so nothing is taken away).
  const wheel = (event: WheelEvent<HTMLElement>) => {
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    event.currentTarget.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 16 : 1);
  };
  return (
    <header ref={header} className={compact ? "crumbs crumbs-compact" : "crumbs"}>
      <nav ref={trail} aria-label={t.breadcrumb} className="crumb-trail" onWheel={wheel} {...(onCrumb || onBadge ? {} : { tabIndex: 0 })}>
        <ol>
          <li>
            {onBadge ? (
              <button type="button" className="crumb-btn crumb-badge" onClick={onBadge}>
                {badge}
              </button>
            ) : (
              badge
            )}
          </li>
          {parts.map((part, i) => {
            const last = i === parts.length - 1;
            return (
              <li key={i} {...(last ? { "aria-current": "page" as const, className: "crumb-current" } : {})}>
                {onCrumb && !last ? (
                  <button type="button" className="crumb-btn crumb-text" onClick={() => onCrumb(i)}>
                    {part}
                  </button>
                ) : (
                  <span className="crumb-text">
                    {last && isMarkdownPath(part) ? stripExtension(part) : part}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </nav>
      {/* The dates share the crumb's line (spec 5.7); they give way first when the line is short. */}
      {info && <p className="page-info">{info}</p>}
      <div className="crumb-tools">
        {/* Not a live region: autosave would announce on every pause in typing. Failures are spoken by the alert below. */}
        <span className="save-status" data-state={status}>
          {t.status[status]}
        </span>
        <span className="sr-only" role="status">
          {announce}
        </span>
        {/* Wide: the clock; narrow: History moves into the "…" menu. The "…" is always there where the page can be exported. */}
        {onHistory && !compact && <HistoryButton onClick={onHistory} />}
        {(onExport || (onHistory && compact)) && <HistoryMenuButton onOpen={compact ? onHistory : undefined} onExport={onExport} />}
        {children}
      </div>
    </header>
  );
}

export interface PageFrameProps {
  /** Accessible name of the page region. */
  label: string;
  store: PageStore;
  /** Remembers the editor mode per page: `{ space, page }`. */
  modeKey: { space: string; page: string };
  /**
   * Where the page is. With `onCrumb`, every part but the last (the page) is a button that gets its index; with
   * `onBadge`, the badge is one too. Absent: plain text.
   */
  crumbs: { badge: ReactNode; parts: string[]; onCrumb?: (index: number) => void; onBadge?: () => void };
  /** Changes whenever the stored page may have changed (index revision, change feed). */
  checkTick: number;
  onWritten(): void;
  /** Where the page's images come from and where added ones go (ADR-0028). Absent: images show their placeholder. */
  media?: PageMedia;
  /** Wikilink resolution; null leaves every link unresolved. */
  loadLinks: (() => Promise<{ lookup: LinkLookup; suggester: LinkSuggester }>) | null;
  linkTick: number;
  /** Wikilinks open through here; `options` from the click (a new tab or window, 0.2.7). */
  openLink(path: string, options?: OpenOptions): void;
  /** A `[[Folder/]]` link shows its folder in the sidebar through here (ADR-0049). */
  openFolder?(path: string): void;
  /** Opens the copy that Keep both made. */
  openCopy(ref: string): void;
  readOnlyNote: string;
  missing: { title: string; detail: string };
  /** Shown under a save error (for example a Sign in button). */
  errorAction?: ReactNode;
  footer?: ReactNode;
  /** The page for "Export as PDF…" / "Share as image…" in the header's "…" menu. Absent: no export items. */
  exportTarget?: ExportTarget;
  /** Extra controls in the breadcrumb bar (the desktop's Copy / Move to Private Space). */
  actions?: ReactNode;
  /** Told when the conflict dialog opens and how it was resolved (the web client's anonymous analytics, and the save-conflict notification of ADR-0018). */
  onConflict?(event: { kind: "shown" } | { kind: "resolved"; choice: "mine" | "theirs" | "both" }): void;
  /** Told after each save that wrote the page (the web client's anonymous analytics). */
  onSaved?(): void;
  /** A server page's editor by their account ID, for "Edited … by …"; absent: no name. */
  nameOf?(id: string): string | null;
  /** A workspace page that reloaded because someone changed it says so (ADR-0041): the text for its author's ID. */
  changeNotice?: { text(by: string | null): string | null; dismiss: string };
  /**
   * The page's History (ADR-0059), opened by `requestHistory(modeKey.page)`: where its versions come from (restores go
   * through this page's session), what to call the page, and whether this person may restore.
   */
  history?: { source(session: PageSession): HistorySource; title: string; canRestore: boolean; onOpenSettings?(): void };
  /**
   * Shown under the editor of a ready page, outside its text (the desktop's templates, ADR-0060): it gets the page's
   * session, through which anything it writes goes, a way to put the caret back in the editor, and one to put it on an
   * empty last line.
   */
  below?(page: { session: PageSession; focus(): void; write(): void }): ReactNode;
  /** Asked at every change: true while the page's text may not change (its file is being moved). */
  locked?(): boolean;
  /** The person changed the page's text in the editor (not a load). */
  onEdited?(): void;
}

/**
 * One open page: breadcrumbs, the Blocks or Plain editor, save status and the conflict dialog. Where the page lives is
 * the store's business. A page that opens in Plain mode waits for the Plain editor to load before its session starts,
 * so the text it reads always has an editor to go into.
 */
export function PageFrame(props: PageFrameProps) {
  const plain = pageEditorMode(props.modeKey.space, props.modeKey.page) === "plain";
  const [ready, setReady] = useState(() => !plain || plainEditorNow() !== undefined);
  useEffect(() => {
    if (ready) return;
    let live = true;
    // If it cannot load, the page opens in Blocks: the person still gets their page.
    const done = () => live && setReady(true);
    loadPlainEditor().then(done, done);
    return () => void (live = false);
  }, [ready]);
  return ready ? <PageFrameReady {...props} /> : <section className="page-view" aria-label={props.label} aria-busy="true" />;
}

function PageFrameReady(props: PageFrameProps) {
  const { store, modeKey, loadLinks } = props;
  const strings = useStrings();
  const t = strings.editor;
  const handle = useRef<PageEditorHandle>(null);
  const [mode, setMode] = useState<EditorMode>(() => (pageEditorMode(modeKey.space, modeKey.page) === "plain" && plainEditorNow() ? "plain" : "blocks"));
  /** The text carried from the editor being replaced into the one being mounted, unsaved edits included, and its caret. */
  const carried = useRef<{ text: string; caret: Caret } | null>(null);
  /** A task offset Blocks could not place: revealed by the Plain editor the page switches to. */
  const revealAfterSwitch = useRef<number | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const lookup = useRef<LinkLookup>(EMPTY_LOOKUP);
  const suggester = useRef<LinkSuggester>(EMPTY_SUGGESTER);
  // One context per page: the link opener changes with every index revision, and node views and the Plain editor hold the context.
  const open = useRef(props.openLink);
  open.current = props.openLink;
  const openFolder = useRef(props.openFolder);
  openFolder.current = props.openFolder;
  const pageHost = usePageHost();
  const client = pageHost.client ?? "desktop";
  // Link previews (ADR-0020) know where the page lives: links in a workspace page wait for "Load preview".
  const space = store.kind === "file" ? "private" : "workspace";
  const linkService = pageHost.links;
  const links = useMemo(() => linkService?.forPage({ space, key: `${modeKey.space}\n${modeKey.page}` }), [linkService, space, modeKey.space, modeKey.page]);
  const media = useRef(props.media ?? null);
  media.current = props.media ?? null;
  const pickImage = pageHost.pickImage;
  const ocr = pageHost.ocr;
  const ctx = useMemo(
    () =>
      createEditorContext({
        lookup: () => lookup.current,
        suggester: () => suggester.current,
        openPage: (p, o) => open.current(p, o),
        openFolder: (p) => openFolder.current?.(p),
        strings: t,
        client,
        media: () => media.current,
        ...(links ? { links, openExternal: (url: string) => links.open(url) } : {}),
        ...(pickImage ? { pickImage } : {}),
        ...ocr,
      }),
    [t, client, links, pickImage, ocr],
  );
  // One session per page per window (ADR-0030): an editor of the same page in the other pane shares it.
  const { session, state, member, owner } = usePageSession(store, handle, { checkTick: props.checkTick, onWritten: props.onWritten }, pageKey(store, modeKey.space, modeKey.page), props.label);
  const paneActive = usePaneActive();
  const [historyOpen, setHistoryOpen] = useState<{ select?: string } | null>(null);
  const history = props.history;
  useHistoryRequest(history ? modeKey.page : null, (select) => setHistoryOpen(select === undefined ? {} : { select }));
  const historySource = useMemo(() => (history && session ? history.source(session) : null), [history, session]);

  // "Created … · Edited … by …" on the breadcrumbs' line, outside the page's text.
  const nameOf = props.nameOf;
  const infoText = useMemo(() => pageInfoText(state.dates, t.pageInfo, strings.lang, nameOf), [state.dates, t.pageInfo, strings.lang, nameOf]);

  // Wikilink chips resolve through the index; refresh them when it changes.
  useEffect(() => {
    if (!loadLinks) return;
    let live = true;
    loadLinks()
      .then((next) => {
        if (!live) return;
        lookup.current = next.lookup;
        suggester.current = next.suggester;
        for (const view of ctx.views) view.refresh();
      })
      .catch(() => undefined); // the vault may have closed while this was in flight
    return () => {
      live = false;
    };
  }, [loadLinks, props.linkTick, ctx]);

  // Analytics and notification hooks: no page content, title or id is passed on (the caller knows which page it is).
  const conflictOpen = state.conflict !== null;
  const notify = useRef(props.onConflict);
  notify.current = props.onConflict;
  // With the page in both panes, one of them tells (the owner), so nothing is said twice.
  const tells = useRef(owner);
  tells.current = owner;
  useEffect(() => {
    if (conflictOpen && tells.current) notify.current?.({ kind: "shown" });
  }, [conflictOpen]);
  const saved = useRef(props.onSaved);
  saved.current = props.onSaved;
  useEffect(() => {
    if (state.save === "saved" && tells.current) saved.current?.();
  }, [state.save]);

  // A page come back to has its caret and scroll back, once its text is in. It takes focus back only from nothing: a
  // key that switched tabs from its text, not one pressed in the tab bar or anywhere else.
  const key = pageKey(store, modeKey.space, modeKey.page);
  useLayoutEffect(() => {
    if (state.phase !== "ready") return;
    const was = left.get(key);
    // A page renamed in both panes comes back in both, and where it was is the active one's: that one takes it.
    if (!was?.renamed || paneActive) left.delete(key);
    if (!was || !handle.current) return;
    const idle = document.activeElement === null || document.activeElement === document.body;
    handle.current.restore(was.renamed ? moved(was, handle.current.markdown() ?? "") : was.caret, was.focused && idle && paneActive);
    if (scroll.current) scroll.current.scrollTop = was.scrollTop;
  }, [state.phase, key]);
  const phase = useRef(state.phase);
  phase.current = state.phase;
  const active = useRef(paneActive);
  active.current = paneActive;
  useLayoutEffect(
    () => () => {
      const editor = handle.current;
      // A page left before its text was in keeps what it had.
      if (!editor || !scroll.current || phase.current !== "ready") return;
      // Left in both panes at once: the active one's caret counts.
      if (leaving.has(key) && !active.current) return;
      leaving.add(key);
      queueMicrotask(() => leaving.delete(key));
      const surface = scroll.current.querySelector("[data-editor-mode]");
      const caret = editor.caret();
      const text = editor.markdown() ?? "";
      const at = { anchor: placeOf(text, caret.anchor), head: placeOf(text, caret.head) };
      left.set(key, { caret, at, scrollTop: scroll.current.scrollTop, focused: surface?.contains(document.activeElement) ?? false });
    },
    [key],
  );

  // A page opened with a caret request (the Board's "Turn into a page", a task in the Tasks view) takes it once its text is in.
  useEffect(() => {
    if (state.phase !== "ready") return;
    const request = takeCaretRequest(modeKey.page);
    if (request === null) return;
    if ("heading" in request) handle.current?.focusUnder?.(request.heading);
    // Blocks could not place it exactly: Plain shows the page's own Markdown, where the offset is exact.
    else if (handle.current?.revealAt?.(request.offset) === false) {
      revealAfterSwitch.current = request.offset;
      switchMode("plain");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per page and phase; switchMode is read as it is then
  }, [state.phase, modeKey.page]);

  // "Saved" is spoken only after a failure or a save the person asked for (Mod+S, Retry), never after an autosave.
  const announceNext = useRef(false);
  const [announce, setAnnounce] = useState("");
  const saveNow = () => {
    announceNext.current = true;
    void session?.save();
  };
  useEffect(() => {
    if (state.save === "error") announceNext.current = true;
    if (state.save === "saved" && announceNext.current) {
      announceNext.current = false;
      setAnnounce(t.status.saved);
    } else if (state.save === "dirty") setAnnounce("");
  }, [state.save, t.status.saved]);

  const canSwitch = state.phase === "ready" && !state.conflict;
  const switching = useRef(false);
  const switchMode = useCallback(
    (next: EditorMode) => {
      if (next === mode || !canSwitch || switching.current) return;
      const swap = () => {
        // Read when the swap happens, not when it was asked for: typing while the Plain editor loaded is kept.
        const editor = handle.current;
        const text = editor?.markdown() ?? null;
        carried.current = editor && text !== null ? { text, caret: editor.caret() } : null;
        rememberPageEditorMode(modeKey.space, modeKey.page, next);
        setMode(next);
      };
      if (next === "blocks" || plainEditorNow()) return swap();
      switching.current = true;
      void loadPlainEditor()
        .then(swap, () => undefined)
        .finally(() => void (switching.current = false));
    },
    [mode, canSwitch, modeKey.space, modeKey.page],
  );

  // The new editor starts with the old one's text, so switching never saves and never drops an edit.
  useLayoutEffect(() => {
    const from = carried.current;
    carried.current = null;
    if (from === null || !handle.current) return;
    handle.current.load(from.text);
    handle.current.setEditable(canType(session?.getState() ?? state));
    handle.current.restore(from.caret, false);
    handle.current.focus();
    const reveal = revealAfterSwitch.current;
    revealAfterSwitch.current = null;
    if (reveal !== null) handle.current.revealAt?.(reveal);
    // Only a mode change carries text; `state` is read at that moment.
  }, [mode]);

  useEffect(() => {
    // The mode key acts on the page of the active pane only (ADR-0030).
    if (!paneActive) return;
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === "e") {
        event.preventDefault();
        switchMode(mode === "blocks" ? "plain" : "blocks");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, switchMode, paneActive]);

  // The command palette reaches the open page through these: switch the mode, style the selection.
  useEffect(
    () =>
      paneActive
        ? registerEditorActions({
            toggleMode: () => switchMode(mode === "blocks" ? "plain" : "blocks"),
            canFormat: () => mode === "blocks" && canSwitch && (handle.current?.canFormat?.() ?? false),
            format: (command) => handle.current?.format?.(command) ?? false,
          })
        : undefined,
    [mode, canSwitch, switchMode, paneActive],
  );

  // `edited` also tells the session; `focused` brings the other pane's last edit here before anything is typed.
  const edited = useRef(props.onEdited);
  edited.current = props.onEdited;
  const editorProps = {
    ctx,
    handleRef: handle,
    onEdit: () => {
      member?.edited();
      edited.current?.();
    },
    onSaveShortcut: saveNow,
    locked: props.locked,
  };
  const Plain = plainEditorNow();

  return (
    <section className="page-view" aria-label={props.label}>
      <Breadcrumbs
        {...props.crumbs}
        info={
          state.phase === "ready" && infoText ? (
            // On a workspace page the dates open its History (ADR-0059): who edited it, and what they changed.
            history && store.kind === "workspace" ? (
              <button type="button" className="page-info-link" onClick={() => setHistoryOpen({})}>
                {infoText}
              </button>
            ) : (
              infoText
            )
          ) : null
        }
        status={state.save}
        announce={announce}
        onHistory={history ? () => setHistoryOpen({}) : undefined}
        onExport={pageHost.exportPage && props.exportTarget ? (kind) => pageHost.exportPage!(kind, props.exportTarget!) : undefined}
      >
        {props.actions}
        <ModeSwitch mode={mode} disabled={!canSwitch} onChange={switchMode} />
      </Breadcrumbs>
      <div ref={scroll} className="page-scroll">
        <div className="page-col">
          {state.phase === "missing" && (
            <div className="missing">
              <h1 className="page-title">{props.missing.title}</h1>
              <p className="muted">{props.missing.detail}</p>
            </div>
          )}
          {state.phase === "error" && (
            <p role="alert" className="alert alert-danger">
              {state.error} {props.errorAction}
            </p>
          )}
          {state.phase === "ready" && (
            <>
              {!state.editable && (
                <p className="alert readonly-note" role="note">
                  {props.readOnlyNote}
                </p>
              )}
              {state.error && !state.conflict && (
                <p role="alert" className="alert alert-danger">
                  {state.error}{" "}
                  {state.save === "error" && (
                    <Button variant="quiet" small onClick={saveNow}>
                      {t.retry}
                    </Button>
                  )}
                  {props.errorAction}
                </p>
              )}
              {state.changed && props.changeNotice?.text(state.changed.by) && (
                <p role="status" className="alert change-notice">
                  {props.changeNotice.text(state.changed.by)}{" "}
                  {history && (
                    <Button variant="quiet" small onClick={() => setHistoryOpen({})}>
                      {strings.history.seeChanges}
                    </Button>
                  )}
                  <Button variant="quiet" small onClick={() => session?.dismissChange()}>
                    {props.changeNotice.dismiss}
                  </Button>
                </p>
              )}
              {state.conflictCopy && (
                <p role="status" className="alert alert-warning">
                  {t.copySaved.before}
                  <b>{state.conflictCopy.label}</b>
                  {t.copySaved.after}{" "}
                  <Button variant="quiet" small onClick={() => props.openCopy(state.conflictCopy!.ref)}>
                    {t.openIt}
                  </Button>
                </p>
              )}
            </>
          )}
          <div hidden={state.phase !== "ready"} data-editor-mode={mode} onFocus={() => member?.focused()}>
            {mode === "plain" && Plain ? <Plain key="plain" {...editorProps} /> : <PageEditor key="blocks" {...editorProps} />}
          </div>
          {state.phase === "ready" && session && props.below?.({ session, focus: () => handle.current?.focus(), write: () => handle.current?.write?.() })}
          {state.phase === "ready" && props.footer}
        </div>
      </div>
      {state.conflict && session && owner && (
        <ConflictDialog
          name={props.label}
          where={store.kind === "workspace" ? "server" : "disk"}
          conflict={state.conflict}
          error={state.error}
          onChoose={(choice) =>
            void session.resolveConflict(choice).then(() => {
              if (session.getState().conflict === null) notify.current?.({ kind: "resolved", choice });
            })
          }
        />
      )}
      {historyOpen && history && historySource && (
        <HistoryDialog
          title={history.title}
          source={historySource}
          canRestore={history.canRestore && state.editable}
          onClose={() => setHistoryOpen(null)}
          {...(historyOpen.select === undefined ? {} : { select: historyOpen.select })}
          {...(history.onOpenSettings ? { onOpenSettings: history.onOpenSettings } : {})}
        />
      )}
    </section>
  );
}

/** "Created 20 Nov 2026 · Edited today, 10:14 by Mali": the parts the store knew. */
/** The date formats of each language, made once: the tree asks for every page's line on each render. */
const pageInfoFormats = new Map<string, { day: Intl.DateTimeFormat; time: Intl.DateTimeFormat; relative: Intl.RelativeTimeFormat }>();

export function pageInfoText(
  dates: PageDates,
  t: EditorStrings["pageInfo"],
  lang: string,
  nameOf?: (id: string) => string | null,
  now: Date = new Date(),
): string | null {
  let formats = pageInfoFormats.get(lang);
  if (!formats) {
    formats = { day: new Intl.DateTimeFormat(lang, { dateStyle: "medium" }), time: new Intl.DateTimeFormat(lang, { timeStyle: "short" }), relative: new Intl.RelativeTimeFormat(lang, { numeric: "auto" }) };
    pageInfoFormats.set(lang, formats);
  }
  const { day, time, relative } = formats;
  const valid = (ms: number | null | undefined): ms is number => typeof ms === "number" && Number.isFinite(ms) && ms > 0;
  const when = (ms: number): string => {
    const date = new Date(ms);
    // Today and yesterday by their names; other days by their date. Only today's has the time.
    const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()) / 86_400_000);
    if (days === 0 || days === 1) return `${relative.format(-days, "day")}, ${time.format(date)}`;
    return day.format(date);
  };
  const parts: string[] = [];
  if (valid(dates.created)) parts.push(t.created(when(dates.created)));
  if (valid(dates.updated) && (!valid(dates.created) || dates.updated - dates.created > 60_000)) {
    const name = dates.updatedByMe ? null : dates.updatedBy ? (nameOf?.(dates.updatedBy) ?? null) : null;
    const by = dates.updatedByMe && nameOf ? ` ${t.byYou}` : name ? ` ${t.by(name)}` : "";
    parts.push(t.edited(when(dates.updated)) + by);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}
