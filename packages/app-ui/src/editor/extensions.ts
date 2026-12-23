/**
 * Editor extensions for the app: the schema from `@thoth/editor`, plus node
 * views, history, keymaps, Markdown input rules, the `/` menu, the block
 * handle and the text style toolbar and shortcuts. The schema itself is
 * never changed here (it defines the round-trip guarantees).
 */
import { Extension, InputRule, textblockTypeInputRule, wrappingInputRule, type AnyExtension, type NodeViewRenderer } from "@tiptap/core";
import { history, redo, undo } from "@tiptap/pm/history";
import type { Transaction } from "@tiptap/pm/state";
import { thothExtensions } from "@thoth/editor";
import type { EditorContext } from "./context.ts";
import { calloutView, embedView, inlineRawView, mentionView, preservedView, taskItemView, wikilinkView } from "./node-views.ts";
import { imageView } from "./image-views.ts";
import { imageInsertExtension } from "./image-insert.ts";
import { linkSuggestExtension } from "./link-suggest-blocks.ts";
import { slashExtension } from "./slash-menu.ts";
import { blockHandleExtension } from "./block-handle.ts";
import { caretScrollExtension } from "./caret-scroll.ts";
import { textStylesExtension } from "./selection-toolbar.ts";
import { calloutKeysExtension } from "./callout-keys.ts";
import { listKeysExtension } from "./list-keys.ts";
import { blockJoinKeysExtension } from "./block-join-keys.ts";
import { wordKeysExtension } from "./word-keys-blocks.ts";
import { currentPlatform } from "../keyboard/shortcuts.ts";
import { pasteHtmlExtension, TODO_RULES } from "./paste-html.ts";
import { pasteLinksExtension } from "./paste-links.ts";
import { linkCardsExtension } from "./link-cards.ts";
import { tagPillsExtension } from "./tag-pills.ts";
import { typeMarksExtension } from "./type-marks.ts";
import { webLinksExtension } from "./web-links.ts";
import { slashTarget, turnInto } from "./block-ops.ts";
import type { BlockKind } from "./block-kinds.ts";

/** Converts the text block around the match into `kind` when the typed text was all the block held. */
const blockRule = (find: RegExp, kind: BlockKind, after?: (tr: Transaction, match: RegExpMatchArray) => void) =>
  new InputRule({
    find,
    handler: ({ state, range, match }) => {
      const { tr } = state;
      const $from = tr.doc.resolve(range.from);
      if (!$from.parent.isTextblock || $from.parent.type.name !== "paragraph") return null;
      tr.delete(range.from, range.to);
      const $at = tr.doc.resolve(range.from);
      if ($at.parent.content.size !== 0 || !turnInto(tr, slashTarget($at), kind)) return null;
      after?.(tr, match);
    },
  });

const Editing = Extension.create({
  name: "thothEditing",
  addProseMirrorPlugins: () => [history()],
  addKeyboardShortcuts() {
    return {
      "Mod-z": () => undo(this.editor.state, this.editor.view.dispatch),
      "Mod-y": () => redo(this.editor.state, this.editor.view.dispatch),
      "Mod-Shift-z": () => redo(this.editor.state, this.editor.view.dispatch),
      "Shift-Enter": () => this.editor.commands.insertContent({ type: "hardBreak" }),
    };
  },
  addInputRules() {
    const { nodes } = this.editor.schema;
    return [
      textblockTypeInputRule({ find: /^(#{1,6})\s$/, type: nodes["heading"]!, getAttributes: (match) => ({ level: match[1]!.length }) }),
      wrappingInputRule({ find: /^\s*[-*+•]\s$/, type: nodes["list"]!, getAttributes: { ordered: false, tight: true } }),
      wrappingInputRule({ find: /^(\d{1,9})[.)]\s$/, type: nodes["list"]!, getAttributes: (match) => ({ ordered: true, start: Number(match[1]), tight: true }) }),
      wrappingInputRule({ find: /^\s*>\s$/, type: nodes["blockquote"]! }),
      textblockTypeInputRule({ find: /^```([a-z0-9+-]*)\s$/, type: nodes["code"]!, getAttributes: (match) => ({ lang: match[1] || null }) }),
      // `> ` stays a quote; `>> ` is a toggle (the second `>` is typed before the space, so the quote rule never fires).
      blockRule(/^>>\s$/, "toggle"),
      blockRule(/^\[([\sxX]?)\]\s$/, "todo", (tr, match) => {
        const { $from } = tr.selection;
        if (/x/i.test(match[1]!)) tr.setNodeAttribute($from.before(-1), "checked", true);
      }),
      blockRule(/^---$/, "divider"),
    ];
  },
});

/** Replaces schema extensions by name with versions that have node views. */
export function createEditorExtensions(ctx: EditorContext): AnyExtension[] {
  const views: Record<string, NodeViewRenderer> = {
    callout: calloutView(ctx),
    html: preservedView(ctx),
    math: preservedView(ctx),
    raw: preservedView(ctx),
    inlineRaw: inlineRawView(ctx),
    wikilink: wikilinkView(ctx),
    mention: mentionView(ctx),
    embed: embedView(ctx),
    taskItem: taskItemView(ctx),
    image: imageView(ctx, false),
    inlineImage: imageView(ctx, true),
  };
  const base = thothExtensions().map((ext) => {
    const view = views[ext.name];
    const rules = TODO_RULES[ext.name];
    return view || rules ? ext.extend({ ...(view ? { addNodeView: () => view } : {}), ...(rules ? { parseHTML: () => rules } : {}) }) : ext;
  });
  const links = ctx.links;
  return [
    ...base,
    Editing,
    calloutKeysExtension(),
    listKeysExtension(),
    blockJoinKeysExtension(),
    wordKeysExtension(currentPlatform()),
    slashExtension(ctx),
    blockHandleExtension(ctx.strings, ctx),
    caretScrollExtension(),
    textStylesExtension(ctx.strings, ctx.client),
    linkSuggestExtension(ctx),
    imageInsertExtension(ctx),
    pasteLinksExtension(ctx),
    pasteHtmlExtension(),
    typeMarksExtension(),
    tagPillsExtension(),
    webLinksExtension(ctx),
    ...(links ? [linkCardsExtension({ ...ctx, links })] : []),
  ];
}
