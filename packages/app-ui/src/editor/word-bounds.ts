import type { Platform } from "../keyboard/shortcuts.ts";

export type WordDirection = "forward" | "backward";

const hasSegmenter = typeof Intl.Segmenter === "function";
const wordSeg = hasSegmenter ? new Intl.Segmenter("th", { granularity: "word" }) : null;
const graphemeSeg = hasSegmenter ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;

const UNSPACED = /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const SKIPPED = /[\s\p{P}\p{M}]/u;

/** True when the first letter from `offset` in `direction` (skipping spaces, punctuation and combining marks) is in an unspaced script. */
export function unspacedAhead(text: string, offset: number, direction: WordDirection): boolean {
  let i = offset;
  for (;;) {
    let ch: string;
    if (direction === "forward") {
      if (i >= text.length) return false;
      ch = String.fromCodePoint(text.codePointAt(i)!);
      i += ch.length;
    } else {
      if (i <= 0) return false;
      const lo = text.charCodeAt(i - 1);
      const pair = i >= 2 && lo >= 0xdc00 && lo <= 0xdfff && text.charCodeAt(i - 2) >= 0xd800 && text.charCodeAt(i - 2) <= 0xdbff;
      ch = text.slice(i - (pair ? 2 : 1), i);
      i -= ch.length;
    }
    if (!SKIPPED.test(ch)) return UNSPACED.test(ch);
  }
}

/** The UTF-16 offset a word move from `offset` lands on, or null to leave the move to today's behavior. */
export function wordBoundary(text: string, offset: number, direction: WordDirection, platform: Platform): number | null {
  if (!wordSeg || !graphemeSeg || !unspacedAhead(text, offset, direction)) return null;
  const words = [...wordSeg.segment(text)].filter((s) => s.isWordLike);
  let target: number;
  if (direction === "backward") {
    const w = words.findLast((s) => s.index < offset);
    if (!w) return null;
    target = w.index;
  } else if (platform === "mac") {
    const w = words.find((s) => s.index + s.segment.length > offset);
    if (!w) return null;
    target = w.index + w.segment.length;
  } else {
    target = words.find((s) => s.index > offset)?.index ?? text.length;
  }
  return target === text.length || graphemeSeg.segment(text).containing(target)?.index === target ? target : null;
}
