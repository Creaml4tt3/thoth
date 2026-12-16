/**
 * Where the caret goes in a page about to open: under a heading (the Board's "Turn into a page" puts it under "In my
 * words") or at an offset in the page's Markdown (the Tasks view opens a page at its task). One request per page,
 * taken by the first editor of that page that is ready.
 */
export type CaretRequest = { heading: string } | { offset: number };

const requests = new Map<string, CaretRequest>();

/** The next editor of `page` (its mode key's page) puts the caret on the line under the heading `heading`. */
export function requestCaretUnder(page: string, heading: string): void {
  requests.set(page, { heading });
}

/** The next editor of `page` puts the caret at `offset` in its `markdown()` text (the full source). */
export function requestCaretAt(page: string, offset: number): void {
  requests.set(page, { offset });
}

/** What was asked for `page`, once: null when nothing was asked. */
export function takeCaretRequest(page: string): CaretRequest | null {
  const request = requests.get(page) ?? null;
  requests.delete(page);
  return request;
}
