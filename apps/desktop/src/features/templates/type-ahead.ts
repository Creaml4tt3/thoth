/**
 * What is typed between Enter on a new page's name and the page under that name (ADR-0060): its file is being renamed,
 * so its editor takes no change. A text field off screen takes the keys meanwhile (a real one, so an input method
 * works in it), and the page's editor gets its text.
 */
const waiting = new Map<string, HTMLTextAreaElement>();

/** Puts focus in the field of the page at `path`. */
export function typeAhead(path: string, label: string): void {
  let field = waiting.get(path);
  if (!field) {
    field = document.createElement("textarea");
    field.className = "type-ahead sr-only";
    field.setAttribute("aria-label", label);
    const made = field;
    made.addEventListener("compositionstart", () => void (made.dataset["composing"] = "true"));
    made.addEventListener("compositionend", () => void delete made.dataset["composing"]);
    document.body.append(made);
    waiting.set(path, field);
  }
  field.focus({ preventScroll: true });
}

export function moveTypeAhead(from: string, to: string): void {
  const field = waiting.get(from);
  if (!field) return;
  waiting.delete(from);
  waiting.set(to, field);
}

/** Gives the text to `write`, which also takes focus, and removes the field; after the word an input method is still composing. */
export function takeTypeAhead(path: string, write: (text: string) => void): void {
  const field = waiting.get(path);
  if (!field) return write("");
  const hand = () => {
    if (waiting.get(path) !== field) return;
    waiting.delete(path);
    write(field.value);
    field.remove();
  };
  if (field.dataset["composing"]) field.addEventListener("compositionend", () => setTimeout(hand), { once: true });
  else hand();
}

export const hasTypeAhead = (path: string): boolean => waiting.has(path);
