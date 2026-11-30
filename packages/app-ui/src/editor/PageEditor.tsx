import { EditorContent, useEditor } from "@tiptap/react";
import { useEffect, useImperativeHandle, useMemo, useRef, type Ref } from "react";
import { docToMarkdown, markdownToDoc } from "@thoth/editor";
import type { JSONContent } from "@tiptap/core";
import { EditorState, Selection } from "@tiptap/pm/state";
import type { FormatCommand } from "../keyboard/editor-actions.ts";
import type { EditorBridge } from "./page-session.ts";
import { canFormat, formatSelection } from "./format.ts";
import { createEditorExtensions } from "./extensions.ts";
import type { EditorContext } from "./context.ts";

export interface PageEditorHandle extends EditorBridge {
  focus(): void;
  /** Focuses the line under the first heading that reads `heading` (an empty one when there is none); false when no heading does. */
  focusUnder?(heading: string): boolean;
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
}

/** Tiptap editor over the Thoth schema. It holds the document; `PageSession` decides when it is saved. */
export function PageEditor({ ctx, onEdit, onSaveShortcut, handleRef }: Props) {
  const frontmatter = useRef("");
  const loading = useRef(false);
  /** The last `markdown()` result and what it was made from: a ProseMirror doc never changes in place, so the same doc is the same text. */
  const lastText = useRef<{ doc: unknown; frontmatter: string; text: string } | null>(null);
  const edit = useRef(onEdit);
  const save = useRef(onSaveShortcut);
  edit.current = onEdit;
  save.current = onSaveShortcut;
  const extensions = useMemo(() => createEditorExtensions(ctx), [ctx]);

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

  useImperativeHandle(
    handleRef,
    (): PageEditorHandle => ({
      markdown() {
        if (!editor) return "";
        // An autosave asks twice (before and after the write) and a split view asks again; serializing a long page is slow.
        const doc = editor.state.doc;
        const last = lastText.current;
        if (last && last.doc === doc && last.frontmatter === frontmatter.current) return last.text;
        const text = docToMarkdown(doc.toJSON() as JSONContent, { frontmatter: frontmatter.current });
        lastText.current = { doc, frontmatter: frontmatter.current, text };
        return text;
      },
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
        editor?.commands.focus();
      },
      focusUnder(heading) {
        if (!editor) return false;
        let after = -1;
        editor.state.doc.forEach((node, offset) => {
          if (after < 0 && node.type.name === "heading" && node.textContent === heading) after = offset + node.nodeSize;
        });
        if (after < 0) return false;
        const next = editor.state.doc.nodeAt(after);
        // An empty paragraph has no Markdown form, so the page as read has none: one is made, and it is not an edit.
        const empty = next?.type.name === "paragraph" && next.content.size === 0;
        const tr = empty ? editor.state.tr : editor.state.tr.insert(after, editor.schema.nodes["paragraph"]!.create());
        loading.current = true;
        try {
          editor.view.dispatch(tr.setSelection(Selection.near(tr.doc.resolve(after + 1))).setMeta("addToHistory", false));
        } finally {
          loading.current = false;
        }
        editor.commands.focus(undefined, { scrollIntoView: true });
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
