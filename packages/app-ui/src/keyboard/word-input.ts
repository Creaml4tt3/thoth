import type { Platform } from "./shortcuts.ts";
import { wordBoundary, wordDeleteRange, type WordDirection } from "../editor/word-bounds.ts";

/** The word move or delete a keydown asks for, or null: not the platform's word key, or an IME owns the key. */
export function wordKey(event: KeyboardEvent, platform: Platform): { dir: WordDirection; deleting: boolean } | null {
  const mod = platform === "mac" ? event.altKey && !event.ctrlKey : event.ctrlKey && !event.altKey;
  // Safari can send a key the IME still owns with isComposing false and keyCode 229.
  if (!mod || event.metaKey || event.isComposing || event.keyCode === 229) return null;
  const dir: WordDirection | null = event.key === "ArrowLeft" || event.key === "Backspace" ? "backward" : event.key === "ArrowRight" || event.key === "Delete" ? "forward" : null;
  return dir && { dir, deleting: event.key === "Backspace" || event.key === "Delete" };
}

/** For an <input>'s keydown: handles a word move or delete inside unspaced text and returns true, else false. */
export function handleWordKey(event: KeyboardEvent | React.KeyboardEvent<HTMLInputElement>, input: HTMLInputElement, platform: Platform): boolean {
  const key = wordKey("nativeEvent" in event ? event.nativeEvent : event, platform);
  if (!key) return false;
  const { dir, deleting } = key;
  const start = input.selectionStart ?? 0;
  const end = input.selectionEnd ?? start;
  const backwardSel = input.selectionDirection === "backward";
  const head = backwardSel ? start : end;
  if (deleting) {
    if (start !== end) return false;
    const range = wordDeleteRange(input.value, start, dir, platform);
    if (!range) return false;
    event.preventDefault();
    input.setRangeText("", range[0], range[1], "end");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  }
  // A move without Shift collapses a selection: the browser's own move does that.
  if (!event.shiftKey && start !== end) return false;
  const at = wordBoundary(input.value, head, dir, platform);
  if (at === null) return false;
  event.preventDefault();
  if (event.shiftKey) {
    const anchor = backwardSel ? end : start;
    input.setSelectionRange(Math.min(anchor, at), Math.max(anchor, at), at < anchor ? "backward" : "forward");
  } else {
    input.setSelectionRange(at, at);
  }
  return true;
}
