/**
 * Templates on a page (spec 2026-12-03 §4.2–4.5): the row "Start from a template" on a page New page just made, the
 * picker behind "More templates…" and the palette's "Start this page from a template…", what using one says (with
 * Undo), and a template picked with "New page from template…", filled in once the tree's rename ends.
 */
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { PageSession } from "@thoth/app-ui/editor/page-session.ts";
import { isEmptyPage } from "@thoth/app-ui/templates/empty-page.ts";
import { TemplatePicker, type PickerItem } from "@thoth/app-ui/templates/TemplatePicker.tsx";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { usePaneActive } from "@thoth/app-ui/tabs/pane.ts";
import { toast } from "@thoth/app-ui/ui/toast.ts";
import { basename, stripExtension } from "@thoth/domain";
import { isProto } from "../../platform/proto.ts";
import { useSession } from "../../app/context.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { applyTemplate, failureText, templateFile, undoTemplate, type Applied } from "./apply.ts";
import { dropFresh, takeTemplate, useFresh } from "./fresh.ts";
import { setStartersHidden, useStartersHidden } from "./hidden.ts";
import { templateItems, type TemplateItem } from "./list.ts";
import { registerApplyTemplate } from "./page-action.ts";
import { TemplatePreview } from "./proto/TemplatePreview.tsx";
import { protoStrings } from "./proto/strings.ts";
import "./proto/templates-proto.css";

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
export function DesktopTemplatePicker({ onPick, onClose, title }: { onPick(id: string, name: string): void; onClose(): void; /** The page's title, for the mock-up's preview. */ title?: string }) {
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
  // Mock-up only: the preview beside the list (docs/dev/prototype.md).
  const p = protoStrings(lang);
  const proto = isProto()
    ? { aside: (current: PickerItem | undefined) => <TemplatePreview vault={vault} lang={lang} item={current} title={title ?? p.untitled} />, use: p.use, keys: p.keys }
    : undefined;
  return (
    <TemplatePicker
      items={list}
      startersHidden={hidden}
      onPick={(id) => onPick(id, list.find((i) => i.id === id)?.name ?? id)}
      onEdit={edit}
      onToggleStarters={toggle}
      onClose={onClose}
      error={error}
      {...(proto ? { proto } : {})}
    />
  );
}

type Said = { text: string; alert: boolean; undo?: { text: string; replaced: string } };

/** Under the editor of a Private Space page: the row, the picker, and what using a template said. */
export function PageTemplates({ path, session, focus }: { path: string; session: PageSession; focus(): void }) {
  const { vault } = useSession();
  const lang = useStrings().lang;
  const t = useDesktopStrings().templates;
  const fresh = useFresh(path);
  const paneActive = usePaneActive();
  const { items } = useTemplateList();
  /** The picker is open; what the page was when it opened: what using a template may replace. */
  const [picking, setPicking] = useState<{ seen: string | null } | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const busy = useRef(false);
  const labelId = useId();
  const proto = isProto();
  const state = session.getState();
  const known = session.known();
  const usable = state.phase === "ready" && state.editable && !state.conflict;
  const empty = usable && known !== null && isEmptyPage(known);

  const show = (done: Applied) => {
    const notes = done.notes.join(" ");
    // Mock-up only: what using a template says is a toast with Undo, not a line under the page.
    if (proto && done.kind === "applied") {
      dropFresh(path);
      const applied = { text: done.text, replaced: done.replaced };
      toast([t.started(done.name), notes].filter(Boolean).join(" "), {
        kind: "success",
        id: `template:${path}`,
        actions: [{ label: t.undo, onClick: () => void undoTemplate(session, applied, t).then((text) => toast(text, { kind: text === t.undoChanged ? "error" : "info", id: `template:${path}` })) }],
      });
      focus();
      return;
    }
    if (done.kind === "applied") {
      dropFresh(path);
      setSaid({ text: [t.started(done.name), notes].filter(Boolean).join(" "), alert: false, undo: { text: done.text, replaced: done.replaced } });
      focus();
    } else setSaid({ text: [done.message, notes].filter(Boolean).join(" "), alert: true });
  };
  const use = useCallback(
    (id: string, seen: string | null = session.known()) => {
      setPicking(null);
      if (busy.current || seen === null) return;
      busy.current = true;
      void applyTemplate({ vault, session, path, id, seen, lang, now: new Date(), t })
        .then(show)
        .finally(() => void (busy.current = false));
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

  const undo = (applied: { text: string; replaced: string }) =>
    void undoTemplate(session, applied, t).then((text) => setSaid({ text, alert: text === t.undoChanged }));

  // A template picked with "New page from template…" is on its way: no row meanwhile.
  const row = fresh && fresh.template === undefined && empty && items && items.length > 0;
  return (
    <>
      {row && (
        <div role="group" aria-labelledby={labelId} className={`template-row${proto ? " tplp-row" : ""}`} data-template-row>
          <span id={labelId} className="template-row-label">
            {t.row}
          </span>
          {items.slice(0, 3).map((item) => (
            <Button key={idOf(item)} variant="quiet" small onClick={() => use(idOf(item))}>
              {item.name}
            </Button>
          ))}
          <Button variant="quiet" small aria-haspopup="dialog" className={proto ? "tplp-more" : undefined} onClick={() => setPicking({ seen: session.known() })}>
            {t.more}
          </Button>
        </div>
      )}
      {said && (
        <p role={said.alert ? "alert" : "status"} className={`template-notice${said.alert ? " alert alert-danger" : " muted"}`}>
          {said.text}
          {said.undo && (
            <Button variant="quiet" small onClick={() => undo(said.undo!)}>
              {t.undo}
            </Button>
          )}
        </p>
      )}
      {picking && <DesktopTemplatePicker title={stripExtension(basename(path))} onPick={(id) => use(id, picking.seen)} onClose={() => setPicking(null)} />}
    </>
  );
}
