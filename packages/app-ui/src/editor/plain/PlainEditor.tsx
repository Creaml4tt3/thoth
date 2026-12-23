import { useImperativeHandle, useLayoutEffect, useRef, type Ref } from "react";
import { defaultKeymap, history, historyKeymap, indentWithTab, invertedEffects } from "@codemirror/commands";
import { Compartment, EditorSelection, EditorState, StateEffect, StateField, Transaction, type Extension } from "@codemirror/state";
import { EditorView, drawSelection, keymap } from "@codemirror/view";
import type { EditorContext } from "../context.ts";
import type { PageEditorHandle } from "../PageEditor.tsx";
import { livePreview, refreshLinks } from "./live-preview.ts";
import { plainLinkSuggest } from "./link-suggest-plain.ts";
import { currentPlatform } from "../../keyboard/shortcuts.ts";
import { plainWordKeymap } from "./word-keys.ts";
import { markdownHighlighting, markdownSupport } from "./syntax.ts";
import { normalizeLineBreaks, toEditorText } from "./text.ts";

interface Props {
  ctx: EditorContext;
  /** Fired for every user edit (not for programmatic loads). */
  onEdit(): void;
  onSaveShortcut(): void;
  handleRef: Ref<PageEditorHandle>;
  /** Asked at every change by the person, Undo too: true refuses it. Loading a text is not one. */
  locked?: (() => boolean) | undefined;
}

/**
 * True while the last line break is only a place to write on (Blocks' empty last line), not the page's: until a change
 * at the end, Undo of which brings that back.
 */
const setSpare = StateEffect.define<boolean>();
const spareBreak = StateField.define<boolean>({
  create: () => false,
  update(spare, tr) {
    let next = spare && !(tr.docChanged && tr.changes.touchesRange(tr.startState.doc.length));
    for (const effect of tr.effects) if (effect.is(setSpare)) next = effect.value;
    return next;
  },
});
const spareInHistory = invertedEffects.of((tr) => {
  const was = tr.startState.field(spareBreak);
  return was === tr.state.field(spareBreak) ? [] : [setSpare.of(was)];
});

/**
 * Plain mode: the page's Markdown as text, in CodeMirror 6, with live preview
 * (ADR-0012). What is on screen is what is written: there is no model and no
 * serializer, so `markdown()` is the loaded source with the user's keystrokes
 * applied and nothing else. `PageSession` decides when it is saved, exactly as
 * for the block editor.
 */
export function PlainEditor({ ctx, onEdit, onSaveShortcut, handleRef, locked }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const bom = useRef("");
  const editable = useRef(true);
  const loading = useRef(false);
  const edit = useRef(onEdit);
  const save = useRef(onSaveShortcut);
  edit.current = onEdit;
  save.current = onSaveShortcut;
  const access = useRef(new Compartment());
  const refuse = useRef(locked);
  refuse.current = locked;

  const accessExtensions = (on: boolean): Extension => [EditorState.readOnly.of(!on), EditorView.editable.of(on)];

  const createState = (source: string, cursor = 0): EditorState => {
    const { text, bom: mark, lineBreak } = toEditorText(source);
    bom.current = mark;
    return EditorState.create({
      doc: text,
      selection: EditorSelection.cursor(Math.min(cursor, text.length)),
      extensions: [
        EditorState.lineSeparator.of(lineBreak),
        access.current.of(accessExtensions(editable.current)),
        history(),
        spareBreak,
        spareInHistory,
        drawSelection(),
        EditorView.lineWrapping,
        markdownSupport(),
        markdownHighlighting,
        livePreview(ctx),
        plainLinkSuggest(ctx),
        EditorView.clipboardInputFilter.of(normalizeLineBreaks),
        EditorView.domEventHandlers({
          // Cmd+S and Ctrl+S on every platform, as in the block editor.
          keydown(event) {
            if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== "s") return false;
            event.preventDefault();
            save.current();
            return true;
          },
        }),
        keymap.of([
          ...historyKeymap,
          ...plainWordKeymap(currentPlatform()),
          ...defaultKeymap,
          indentWithTab,
        ]),
        EditorView.contentAttributes.of({ "aria-label": ctx.strings.content, spellcheck: "true", class: "plain-content" }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !loading.current) edit.current();
        }),
      ],
    });
  };

  useLayoutEffect(() => {
    const created = new EditorView({
      state: createState(""),
      parent: host.current!,
      // Here and not in a change filter: Undo and Redo pass those by.
      dispatchTransactions: (trs, target) => {
        if (loading.current || !(refuse.current?.() && trs.some((tr) => tr.docChanged))) target.update(trs);
      },
    });
    view.current = created;
    const handle = { refresh: () => created.dispatch({ effects: refreshLinks.of(null) }) };
    ctx.views.add(handle);
    return () => {
      ctx.views.delete(handle);
      created.destroy();
      view.current = null;
    };
    // The view is created once per mount; `ctx` is stable for a page.
  }, [ctx]);

  const textOf = ({ state }: EditorView) => bom.current + (state.field(spareBreak) ? state.sliceDoc().slice(0, -state.lineBreak.length) : state.sliceDoc());

  /** The caret on the empty last line, made when the text has no line break at its end; that is not an edit. */
  const lastLine = (current: EditorView, scrollIntoView: boolean) => {
    const { doc, lineBreak } = current.state;
    const made = doc.line(doc.lines).length > 0;
    loading.current = true;
    try {
      current.dispatch({
        ...(made ? { changes: { from: doc.length, insert: lineBreak }, effects: setSpare.of(true) } : {}),
        selection: EditorSelection.cursor(doc.length + (made ? 1 : 0)),
        annotations: Transaction.addToHistory.of(false),
        scrollIntoView,
      });
    } finally {
      loading.current = false;
    }
  };

  useImperativeHandle(
    handleRef,
    (): PageEditorHandle => {
      const handle: PageEditorHandle = {
        markdown() {
          const current = view.current;
          return current ? textOf(current) : "";
        },
        load(source) {
          const current = view.current;
          if (!current) return;
          const hadFocus = current.hasFocus;
          loading.current = true;
          try {
            // A fresh state (not a transaction) so undo history starts clean: Undo must never resurrect replaced text.
            current.setState(createState(source, current.state.selection.main.head));
          } finally {
            loading.current = false;
          }
          if (hadFocus) current.focus();
        },
        setEditable(on) {
          editable.current = on;
          view.current?.dispatch({ effects: access.current.reconfigure(accessExtensions(on)) });
        },
        focus() {
          const current = view.current;
          if (!current) return;
          current.focus();
          // As in Blocks: the caret is shown (a mode switch put it where it was there).
          current.dispatch({ effects: EditorView.scrollIntoView(current.state.selection.main.head, { y: "nearest" }) });
        },
        caret() {
          const current = view.current;
          if (!current) return { anchor: 0, head: 0 };
          // The page's Markdown has the BOM, and each line break is the file's (two characters for CRLF, one in CodeMirror).
          const extra = current.state.lineBreak.length - 1;
          const offset = (pos: number) => bom.current.length + pos + extra * (current.state.doc.lineAt(pos).number - 1);
          const { doc, selection } = current.state;
          const { anchor, head, empty } = selection.main;
          const line = empty && doc.lines > 1 && head === doc.length && doc.line(doc.lines).length === 0;
          const end = textOf(current).length;
          return { anchor: Math.min(offset(anchor), end), head: Math.min(offset(head), end), ...(line ? { line } : {}) };
        },
        restore(caret, focus) {
          const current = view.current;
          if (!current) return;
          const { doc, lineBreak } = current.state;
          const text = current.state.sliceDoc();
          const pos = (offset: number) => {
            const at = Math.max(0, Math.min(offset - bom.current.length, text.length));
            const breaks = lineBreak.length > 1 ? text.slice(0, at).split(lineBreak).length - 1 : 0;
            return Math.min(at - breaks, doc.length);
          };
          if (caret.line && caret.head === textOf(current).length) lastLine(current, false);
          else current.dispatch({ selection: EditorSelection.single(pos(caret.anchor), pos(caret.head)) });
          if (focus) current.focus();
        },
        revealAt(offset) {
          const current = view.current;
          if (!current) return false;
          handle.restore({ anchor: offset, head: offset }, true);
          current.dispatch({ effects: EditorView.scrollIntoView(current.state.selection.main.head, { y: "center" }) });
          return true;
        },
        write() {
          const current = view.current;
          if (!current) return;
          lastLine(current, true);
          current.focus();
        },
        focusUnder(heading) {
          const current = view.current;
          if (!current) return false;
          const doc = current.state.doc;
          for (let n = 1; n < doc.lines; n++) {
            if (/^#{1,6}\s+(.*)$/.exec(doc.line(n).text)?.[1]?.trim() !== heading) continue;
            // The blank line after the heading's own blank line, where the page's text would start.
            const line = doc.line(Math.min(n + 2, doc.lines));
            current.dispatch({ selection: EditorSelection.cursor(line.text === "" ? line.from : doc.line(n).to), scrollIntoView: true });
            current.focus();
            return true;
          }
          return false;
        },
      };
      return handle;
    },
    [],
  );

  return <div ref={host} className="editor-surface plain-editor" />;
}
