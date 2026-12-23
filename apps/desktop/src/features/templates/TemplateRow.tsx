/**
 * Templates on a page (spec 2026-12-03 §4.2–4.5): the row "Start from a template" right under the title of a page New
 * page just made, the picker behind "More templates…" and the palette's "Start this page from a template…", with a
 * preview of each template, what using one says (a toast with Undo), and a template picked with "New page from
 * template…" or one of Home's cards, filled in once the tree's rename ends.
 */
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { canType, type PageSession } from "@thoth/app-ui/editor/page-session.ts";
import { isEmptyPage } from "@thoth/app-ui/templates/empty-page.ts";
import { TemplatePicker, type PickerItem } from "@thoth/app-ui/templates/TemplatePicker.tsx";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { usePaneActive } from "@thoth/app-ui/tabs/pane.ts";
import { toast } from "@thoth/app-ui/ui/toast.ts";
import { basename, stripExtension } from "@thoth/domain";
import { useSession } from "../../app/context.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { applyTemplate, failureText, templateFile, undoTemplate, undoTemplateOnDisk, type Applied } from "./apply.ts";
import { isMoving } from "../shell/page-lock.ts";
import { dropFresh, focusIsFree, takeTemplate, templateDone, useFresh, wrote } from "./fresh.ts";
import { setStartersHidden, useStartersHidden } from "./hidden.ts";
import { templateItems, type TemplateItem } from "./list.ts";
import { registerApplyTemplate } from "./page-action.ts";
import { TemplatePreview } from "./TemplatePreview.tsx";

export const idOf = (item: TemplateItem): string => (item.kind === "page" ? `page:${item.path}` : `starter:${item.starter.id}`);
const pickerItem = (item: TemplateItem): PickerItem =>
  item.kind === "page"
    ? { id: idOf(item), name: item.name, group: "yours", ...(item.folder ? { folder: item.folder } : {}) }
    : { id: idOf(item), name: item.name, group: "starters", description: item.description };

/** The template list of this Private Space, read after the page is on screen; `reload` after hiding or showing starters. */
export function useTemplateList(): { items: TemplateItem[] | null; hidden: boolean; toggle(): void } {
  const { vault, connection, revision } = useSession();
  const lang = useStrings().lang;
  const hidden = useStartersHidden(connection.root);
  const [items, setItems] = useState<TemplateItem[] | null>(null);
  useEffect(() => {
    let live = true;
    void vault.listPages().then(
      (pages) => live && setItems(templateItems(pages, lang, hidden)),
      () => undefined,
    );
    return () => void (live = false);
  }, [vault, lang, hidden, revision]);
  const toggle = () => setStartersHidden(connection.root, !hidden);
  return { items, hidden, toggle };
}

/** "Choose a template" for this Private Space: Edit writes a starter first if needed and opens the template's page. */
export function DesktopTemplatePicker({ onPick, onClose, title }: { onPick(id: string, name: string): void; onClose(): void; /** The page's title, for the preview. */ title?: string }) {
  const { vault, openPage } = useSession();
  const lang = useStrings().lang;
  const t = useDesktopStrings().templates;
  const { items, hidden, toggle } = useTemplateList();
  const [error, setError] = useState<string | null>(null);
  if (!items) return null;
  const list = items.map(pickerItem);
  const edit = (id: string) =>
    void templateFile(vault, id, lang).then(
      (file) => {
        onClose();
        openPage(file.path);
      },
      (failure: unknown) => setError(failureText(failure, t)),
    );
  return (
    <TemplatePicker
      items={list}
      startersHidden={hidden}
      onPick={(id) => onPick(id, list.find((i) => i.id === id)?.name ?? id)}
      onEdit={edit}
      onToggleStarters={toggle}
      onClose={onClose}
      error={error}
      preview={(current) => <TemplatePreview vault={vault} lang={lang} item={current} title={title ?? t.untitled} />}
    />
  );
}

/** What using a template could not do, under the page; what it did is a toast. */
type Said = { text: string; alert: boolean };

/** Under the editor of a Private Space page: the row, the picker, and what using a template said. */
export function PageTemplates({ path, session, focus, write }: { path: string; session: PageSession; focus(): void; /** Puts the caret on an empty line under the title. */ write(): void }) {
  const { vault } = useSession();
  const lang = useStrings().lang;
  const t = useDesktopStrings().templates;
  const fresh = useFresh(path);
  const paneActive = usePaneActive();
  const activePane = useRef(paneActive);
  activePane.current = paneActive;
  const { items } = useTemplateList();
  /** The picker is open; what the page was when it opened: what using a template may replace. */
  const [picking, setPicking] = useState<{ seen: string | null } | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const busy = useRef(false);
  /** This page's editor is on screen, so its session is live. */
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => void (shown.current = false);
  }, [session]);
  const labelId = useId();
  const state = session.getState();
  const known = session.known();
  const usable = state.phase === "ready" && canType(state);
  const empty = usable && known !== null && isEmptyPage(known);

  /** `from`: what had focus when the template was asked for: the page's own rename field, still saving, is no reason to stay away. */
  const show = (done: Applied, from: Element | null) => {
    const notes = done.notes.join(" ");
    if (done.kind === "applied") {
      dropFresh(path);
      setSaid(null);
      const applied = { text: done.text, replaced: done.replaced };
      // One toast per page: Undo here puts back this page only, and a newer template on it retires this Undo.
      const id = `template:${path}`;
      // The toast may outlive this page's editor (another tab, another page): then Undo checks and writes the file.
      const undo = () => (shown.current ? undoTemplate(session, applied, t) : undoTemplateOnDisk(vault, path, applied, t));
      toast([t.started(done.name), notes].filter(Boolean).join(" "), {
        kind: "success",
        id,
        actions: [{ label: t.undo, undo: true, onClick: () => void undo().then((text) => toast(text, { kind: text === t.undoChanged ? "error" : "info", id })) }],
      });
      // Not when the person is typing elsewhere by now: the palette, a name, another pane.
      const typing = document.activeElement?.closest('[role="dialog"], input, textarea, [contenteditable="true"]');
      if (!typing || typing === from || (activePane.current && typing.closest(".page-scroll"))) focus();
    } else setSaid({ text: [done.message, notes].filter(Boolean).join(" "), alert: true });
  };
  const use = useCallback(
    (id: string, seen: string | null = session.known()) => {
      setPicking(null);
      if (busy.current || seen === null) return templateDone(path);
      busy.current = true;
      const active = document.activeElement;
      const from = active?.matches(".tree-rename") ? active : null;
      void applyTemplate({ vault, session, path, id, seen, lang, now: new Date(), t })
        .then((done) => show(done, from))
        .finally(() => {
          busy.current = false;
          templateDone(path);
        });
    },
    // `show` reads the strings of this render; the session and path name the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [vault, session, path, lang, t],
  );

  // "New page from template…": the picked template waits for the rename to end, then fills the page under its name.
  const waiting = fresh?.template !== undefined && !fresh.renaming;
  useEffect(() => {
    if (!waiting || state.phase !== "ready") return;
    const taken = takeTemplate(path);
    // What Thoth wrote, not what the page holds now: another window may have written it meanwhile.
    if (taken) use(taken.id, taken.blank ?? null);
  }, [waiting, state.phase, path, use]);

  // The palette's "Start this page from a template…", while this is the active page and it is empty.
  useEffect(() => (paneActive && empty ? registerApplyTemplate(() => setPicking({ seen: session.known() })) : undefined), [paneActive, empty, session]);

  // A template picked with "New page from template…" is on its way: no row meanwhile.
  const blank = fresh !== undefined && fresh.template === undefined && !fresh.applying && empty;
  const row = blank && items && items.length > 0;

  const caret = useRef(write);
  caret.current = write;
  // A click that ends the page's rename leaves it to the rename to put the caret here, once the page has its new name.
  const begin = useCallback(() => void (isMoving(path) || caret.current()), [path]);
  // The name is set: the caret goes into the page, so the next key writes. Not when focus went elsewhere meanwhile.
  const writing = blank && fresh.write === true && paneActive;
  useEffect(() => {
    if (!writing) return;
    wrote(path);
    if (focusIsFree()) caret.current();
  }, [writing, path]);
  // Blank space anywhere on the page writes too: with the row under the title, the editor is only a line high.
  const line = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const page = blank ? line.current?.closest<HTMLElement>(".page-scroll") : null;
    if (!page) return;
    const onClick = (event: MouseEvent) => {
      // The page's own blank space (the editor's padding too), not what is on it (a dialog, a notice), nor the end of a selection dragged there.
      if (!(event.target as Element).matches(".page-scroll, .page-col, .prose") || getSelection()?.isCollapsed === false) return;
      if (!(event.shiftKey || event.metaKey || event.ctrlKey || event.altKey)) begin();
    };
    page.addEventListener("click", onClick);
    return () => page.removeEventListener("click", onClick);
  }, [blank, begin]);

  return (
    <>
      {blank && (
        <div ref={line} className="template-write">
          <button type="button" onClick={begin}>
            {t.write}
          </button>
        </div>
      )}
      {row && (
        <div role="group" aria-labelledby={labelId} className="template-row" data-template-row>
          <span id={labelId} className="template-row-label">
            {t.row}
          </span>
          {items.slice(0, 3).map((item) => (
            <Button key={idOf(item)} variant="quiet" small onClick={() => use(idOf(item))}>
              {item.name}
            </Button>
          ))}
          <Button variant="quiet" small aria-haspopup="dialog" onClick={() => setPicking({ seen: session.known() })}>
            {t.more}
          </Button>
        </div>
      )}
      {said && (
        <p role={said.alert ? "alert" : "status"} className={`template-notice${said.alert ? " alert alert-danger" : " muted"}`}>
          {said.text}
        </p>
      )}
      {picking && <DesktopTemplatePicker title={stripExtension(basename(path))} onPick={(id) => use(id, picking.seen)} onClose={() => setPicking(null)} />}
    </>
  );
}
