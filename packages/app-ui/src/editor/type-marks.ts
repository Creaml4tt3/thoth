/**
 * Inline Markdown and web addresses become the real thing as they are typed (ADR-0069), Blocks mode only: `**bold**`,
 * `*italic*`, `` `code` ``, `~~strike~~`, `==highlight==`, `[text](https://…)` at the closing character, and a web
 * address at the space or Enter after it. Backspace or undo right after gives back what was typed.
 *
 * - `2*3*4`, `(a+b)*c*d` and `x==y==z` stay: after a Latin letter, a digit or a `)` nothing opens. After a Thai letter it does, since Thai
 *   has no spaces between words.
 * - An open backtick may be code: nothing after it turns into anything until the one that closes it.
 * - `_` does nothing: `__init__` and `snake_case` are typed far more often than underscored italics.
 * - Addresses follow the paste rules (ADR-0020): `http`, `https` and `mailto` only. Code is left alone.
 */
import { Extension, InputRule } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { MarkType, Node as PMNode } from "@tiptap/pm/model";
import { Plugin, type EditorState, type Transaction } from "@tiptap/pm/state";
import { findUrls, isPasteLinkHref } from "./paste-links.ts";

/** `MARK`…`MARK` around text that does not start or end with a space. */
const pair = (mark: string, not: string) => new RegExp(`(?<![A-Za-z0-9)\\\\${not}])${mark}([^\\s${not}](?:[^${not}]*[^\\s${not}])?)${mark}$`);

/** A backtick that opens code, and what follows it. */
const OPEN = "(?<![A-Za-z0-9`\\\\])`((?![\\s`])[^`]";

const MARKS: [name: string, size: number, find: RegExp][] = [
  ["bold", 2, pair("\\*\\*", "*")],
  ["italic", 1, pair("\\*", "*")],
  ["strike", 2, pair("~~", "~")],
  ["highlight", 2, pair("==", "=")],
  ["inlineCode", 1, new RegExp(`${OPEN}+)\`$`)],
];

/** May `type` go on the text there: no code in it, and for a link no other link. */
function free(doc: PMNode, from: number, to: number, type: MarkType): boolean {
  let ok = doc.resolve(from).parent.type.allowsMarkType(type);
  doc.nodesBetween(from, to, (node) => {
    if (node.isText && node.marks.some((m) => m.type.name === "inlineCode" || (m.type === type && type.name === "link"))) ok = false;
  });
  return ok;
}

const UNCLOSED = new RegExp(`${OPEN}*)$`);

/** Is a backtick open before `at`? */
const codeOpen = (doc: PMNode, at: number): boolean => {
  const $at = doc.resolve(at);
  return UNCLOSED.test($at.parent.textBetween(0, $at.parentOffset, undefined, "\ufffc"));
};

/** Is `at` in a word that has a web address before it? A `*` there is part of the address. */
const inAddress = (doc: PMNode, at: number): boolean => {
  const $at = doc.resolve(at);
  return /https?:\/\/|www\./i.test($at.parent.textBetween(0, $at.parentOffset, undefined, "\ufffc").split(/\s/).at(-1)!);
};

/** Marks the text between the `open` and `close` characters around it, and takes those away. */
function unwrap(tr: Transaction, range: { from: number; to: number }, open: number, close: number, type: MarkType, attrs?: Record<string, unknown>): void {
  // What is typed next is like the closing character, not like the end of the text inside, which may have a style of its own.
  const next = (tr.storedMarks ?? tr.selection.$from.marks()).filter((m) => m.type !== type);
  tr.delete(range.to - close, range.to).delete(range.from, range.from + open);
  tr.addMark(range.from, range.to - open - close, type.create(attrs)).setStoredMarks(next);
}

/** The web address that ends `text`; only the punctuation left out of a link may follow it. */
function addressAtEnd(text: string): { from: number; to: number; href: string } | null {
  const found = findUrls(text).at(-1);
  return found && !/\s/.test(text.slice(found.to)) ? found : null;
}

function linkBeforeCaret(state: EditorState): Transaction | null {
  const link = state.schema.marks["link"]!;
  const { $from, empty } = state.selection;
  if (!empty || !$from.parent.isTextblock || $from.parent.type.spec.code) return null;
  // A picture or a page link counts as one character, as it does in positions.
  const found = addressAtEnd($from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc"));
  if (!found) return null;
  const [from, to] = [$from.start() + found.from, $from.start() + found.to];
  return free(state.doc, from, to, link) && !codeOpen(state.doc, from) ? state.tr.addMark(from, to, link.create({ href: found.href })).removeStoredMark(link) : null;
}

export function typeMarksExtension() {
  return Extension.create({
    name: "thothTypeMarks",
    // Before Enter's other keys: the address is linked, then Enter does what it does.
    priority: 1000,
    addInputRules() {
      const { marks } = this.editor.schema;
      const link = marks["link"]!;
      return [
        ...MARKS.map(
          ([name, size, find]) =>
            new InputRule({
              find,
              handler: ({ state, range }) => (free(state.doc, range.from, range.to, marks[name]!) && (name === "inlineCode" || !codeOpen(state.doc, range.from)) && !inAddress(state.doc, range.from) ? unwrap(state.tr, range, size, size, marks[name]!) : null),
            }),
        ),
        new InputRule({
          find: /(?<![!\\])\[([^[\]]+)\]\((\S+)\)$/,
          handler: ({ state, range, match }) => {
            const href = match[2]!;
            // `(` inside the address: its own `)` is typed first.
            if (href.split("(").length !== href.split(")").length || !isPasteLinkHref(href) || !free(state.doc, range.from, range.to, link) || codeOpen(state.doc, range.from) || inAddress(state.doc, range.from)) return null;
            unwrap(state.tr, range, 1, href.length + 3, link, { href });
          },
        }),
        new InputRule({
          find: (text) => {
            // Not Enter (`\n`): a rule takes the key; the plugin below links and lets it through.
            const found = /[^\S\n]$/.test(text) ? addressAtEnd(text.slice(0, -1)) : null;
            return found ? { index: found.from, text: text.slice(found.from), data: { length: found.to - found.from, href: found.href } } : null;
          },
          handler: ({ state, range, match }) => {
            const { length, href } = match.data as { length: number; href: string };
            if (!free(state.doc, range.from, range.from + length, link) || codeOpen(state.doc, range.from)) return null;
            state.tr.addMark(range.from, range.from + length, link.create({ href }));
          },
        }),
      ];
    },
    addProseMirrorPlugins: () => [
      new Plugin({
        props: {
          handleKeyDown: (view, event) => {
            if (event.key !== "Enter" || view.composing || !view.editable) return false;
            const tr = linkBeforeCaret(view.state);
            if (tr) view.dispatch(closeHistory(tr));
            return false;
          },
        },
      }),
    ],
  });
}
