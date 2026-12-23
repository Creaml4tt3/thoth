import { EditorContent, useEditor } from "@tiptap/react";
import { useEffect, useImperativeHandle, useMemo, useRef, type Ref } from "react";
import { docToMarkdown, markdownToDoc } from "@thoth/editor";
import { Extension, type JSONContent } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { EditorState, Plugin, Selection, TextSelection } from "@tiptap/pm/state";
import type { FormatCommand } from "../keyboard/editor-actions.ts";
import type { EditorBridge } from "./page-session.ts";
import { canFormat, formatSelection } from "./format.ts";
import { createEditorExtensions } from "./extensions.ts";
import type { EditorContext } from "./context.ts";
import { docPosition, markdownOffset, type Caret } from "./caret.ts";
import { taskChecks } from "@thoth/content";

export interface PageEditorHandle extends EditorBridge {
  focus(): void;
  /** Where the selection is, in `markdown()`'s text. */
  caret(): Caret;
  /** Puts the selection back where `caret` was in the loaded text, without scrolling; then takes focus, also without scrolling, when `focus`. */
  restore(caret: Caret, focus: boolean): void;
  /** Focuses an empty last line to write on (one is made when there is none; that is not an edit) and types `text` there. */
  write?(text?: string, focus?: boolean): void;
  /** Focuses the line under the first heading that reads `heading` (an empty one when there is none); false when no heading does. */
  focusUnder?(heading: string): boolean;
  /** Puts the caret at `offset` in `markdown()`'s text, scrolls it into view and takes focus. */
  /** Puts the caret on the task whose check is at `offset`, in view; false when this editor cannot place it exactly. */
  revealAt?(offset: number): boolean;
  /** Blocks mode only: text is selected that can be styled. */
  canFormat?(): boolean;
  /** Blocks mode only: styles the selection (the command palette). */
  format?(command: FormatCommand): boolean;
}

interface Props {
  ctx: EditorContext;
  /** Fired for every user edit (not for programmatic loads). */
  onEdit(): void;
  onSaveShortcut(): void;
  handleRef: Ref<PageEditorHandle>;
  /** Asked at every change by the person or a command: true refuses it. Loading a text is not one. */
  locked?: (() => boolean) | undefined;
}

/** Tiptap editor over the Thoth schema. It holds the document; `PageSession` decides when it is saved. */
export function PageEditor({ ctx, onEdit, onSaveShortcut, handleRef, locked }: Props) {
  const frontmatter = useRef("");
  const loading = useRef(false);
  /** The last `markdown()` result and what it was made from: a ProseMirror doc never changes in place, so the same doc is the same text. */
  const lastText = useRef<{ doc: unknown; frontmatter: string; text: string } | null>(null);
  const edit = useRef(onEdit);
  const save = useRef(onSaveShortcut);
  edit.current = onEdit;
  save.current = onSaveShortcut;
  const refuse = useRef(locked);
  refuse.current = locked;
  const extensions = useMemo(
    () => [
      ...createEditorExtensions(ctx),
      Extension.create({ name: "thothLocked", addProseMirrorPlugins: () => [new Plugin({ filterTransaction: (tr) => !tr.docChanged || loading.current || !refuse.current?.() })] }),
    ],
    [ctx],
  );

  const editor = useEditor({
    extensions,
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: { class: "prose", role: "textbox", "aria-multiline": "true", "aria-label": ctx.strings.content, spellcheck: "true" },
      handleKeyDown: (_view, event) => {
        if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "s") {
          event.preventDefault();
          save.current();
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ transaction }) => {
      if (loading.current || !transaction.docChanged) return;
      edit.current();
    },
  });

  const markdown = (): string => {
    if (!editor) return "";
    // An autosave asks twice (before and after the write) and a split view asks again; serializing a long page is slow.
    const doc = editor.state.doc;
    const last = lastText.current;
    if (last && last.doc === doc && last.frontmatter === frontmatter.current) return last.text;
    const text = docToMarkdown(doc.toJSON() as JSONContent, { frontmatter: frontmatter.current });
    lastText.current = { doc, frontmatter: frontmatter.current, text };
    return text;
  };

  /** Puts the caret in the empty paragraph at `at`. An empty paragraph has no Markdown form, so a page as read has none: without `empty` one is made, and it is not an edit. */
  const writeAt = (at: number, empty: boolean, focus = true) => {
    if (!editor) return;
    const tr = empty ? editor.state.tr : editor.state.tr.insert(at, editor.schema.nodes["paragraph"]!.create());
    loading.current = true;
    try {
      tr.setSelection(Selection.near(tr.doc.resolve(at + 1))).setMeta("addToHistory", false);
      editor.view.dispatch(focus ? tr.scrollIntoView() : tr);
    } finally {
      loading.current = false;
    }
    // Now, not a frame later as Tiptap's: focus could have gone elsewhere since.
    if (focus) editor.view.focus();
  };

  const emptyLast = (doc: Node) => doc.lastChild?.type.name === "paragraph" && doc.lastChild.content.size === 0;
  /** The empty line at the end of the page, made when it has none. */
  const writeAtEnd = (focus: boolean) => {
    if (!editor) return;
    const { doc } = editor.state;
    writeAt(emptyLast(doc) ? doc.content.size - doc.lastChild!.nodeSize : doc.content.size, emptyLast(doc), focus);
  };

  useImperativeHandle(
    handleRef,
    (): PageEditorHandle => ({
      markdown,
      load(source) {
        if (!editor) return;
        const { doc: json, frontmatter: fm } = markdownToDoc(source);
        frontmatter.current = fm;
        const old = editor.state;
        const hadFocus = editor.isFocused;
        const doc = editor.schema.nodeFromJSON(json);
        // A fresh state (not a transaction) so undo history starts clean: Undo must never resurrect replaced text.
        const next = EditorState.create({ schema: editor.schema, doc, plugins: old.plugins });
        const at = (pos: number): number => Math.max(0, Math.min(pos, doc.content.size));
        const selection = Selection.near(doc.resolve(at(old.selection.from)));
        loading.current = true;
        try {
          editor.view.updateState(next.apply(next.tr.setSelection(selection).setMeta("addToHistory", false)));
        } finally {
          loading.current = false;
        }
        if (hadFocus) editor.commands.focus(undefined, { scrollIntoView: false });
      },
      setEditable(editable) {
        editor?.setEditable(editable, false);
      },
      focus() {
        // Now, not a frame later as Tiptap's: a key pressed meanwhile would be missed.
        editor?.view.dispatch(editor.state.tr.scrollIntoView());
        editor?.view.focus();
      },
      caret() {
        if (!editor) return { anchor: 0, head: 0 };
        const { doc, selection } = editor.state;
        const text = markdown();
        if (selection.empty && emptyLast(doc) && selection.head === doc.content.size - 1) return { anchor: text.length, head: text.length, pm: selection.toJSON(), line: true };
        const head = markdownOffset(doc, selection.head, text, frontmatter.current);
        const anchor = selection.empty ? head : markdownOffset(doc, selection.anchor, text, frontmatter.current);
        return { anchor, head, pm: selection.toJSON() };
      },
      restore(caret, focus) {
        if (!editor) return;
        if (caret.line && caret.head === markdown().length) return writeAtEnd(focus);
        const { doc } = editor.state;
        let selection: Selection | null = null;
        // Its own selection when it made the caret (a tab come back to: the same text); else the Markdown's offsets (Plain's).
        if (caret.pm !== undefined) {
          try {
            selection = Selection.fromJSON(doc, caret.pm);
          } catch {
            selection = null; // the text changed while the page was away
          }
        }
        if (!selection) {
          const text = markdown();
          const head = docPosition(doc, caret.head, text, frontmatter.current);
          const anchor = caret.anchor === caret.head ? head : docPosition(doc, caret.anchor, text, frontmatter.current);
          selection = TextSelection.between(doc.resolve(anchor), doc.resolve(head));
        }
        editor.view.dispatch(editor.state.tr.setSelection(selection));
        // The view's own focus, now and without scrolling: Tiptap's waits a frame, and could take focus from where it went since.
        if (focus) editor.view.focus();
      },
      revealAt(offset) {
        if (!editor) return false;
        const { doc } = editor.state;
        // By the task's place among the page's checkboxes: offsets mapped through Blocks' own Markdown drift where it
        // writes a block differently (`*` bullets as `-`). When Blocks does not hold them all as task items, it cannot say.
        const checks = taskChecks(markdown());
        const items: number[] = [];
        doc.descendants((node, pos) => void (node.type.name === "taskItem" && items.push(pos)));
        const at = checks.indexOf(offset);
        if (at < 0 || items.length !== checks.length) return false;
        editor.view.dispatch(editor.state.tr.setSelection(Selection.near(doc.resolve(items[at]! + 2))).scrollIntoView());
        editor.view.focus();
        return true;
      },
      write(text = "", focus = true) {
        writeAtEnd(focus);
        if (!editor) return;
        const { view } = editor;
        // Key by key, so `- ` makes a list and Enter a new item, as when it is typed here.
        for (const key of text) {
          const { from, to } = view.state.selection;
          if (key === "\n") view.someProp("handleKeyDown", (f) => f(view, new KeyboardEvent("keydown", { key: "Enter" })));
          else if (!view.someProp("handleTextInput", (f) => f(view, from, to, key, () => view.state.tr.insertText(key, from, to)))) view.dispatch(view.state.tr.insertText(key, from, to));
        }
      },
      focusUnder(heading) {
        if (!editor) return false;
        let after = -1;
        editor.state.doc.forEach((node, offset) => {
          if (after < 0 && node.type.name === "heading" && node.textContent === heading) after = offset + node.nodeSize;
        });
        if (after < 0) return false;
        const next = editor.state.doc.nodeAt(after);
        writeAt(after, next?.type.name === "paragraph" && next.content.size === 0);
        return true;
      },
      canFormat: () => (editor ? canFormat(editor) : false),
      format: (command) => (editor ? formatSelection(editor, command) : false),
    }),
    [editor],
  );

  useEffect(() => () => editor?.destroy(), [editor]);

  return <EditorContent editor={editor} className="editor-surface" />;
}
