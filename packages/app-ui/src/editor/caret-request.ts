/**
 * Where the caret goes in a page about to open (the Board's "Turn into a page" puts it under "In my words"): one
 * request per page, taken by the first editor of that page that is ready.
 */
const requests = new Map<string, string>();

/** The next editor of `page` (its mode key's page) puts the caret on the line under the heading `heading`. */
export function requestCaretUnder(page: string, heading: string): void {
  requests.set(page, heading);
}

/** The heading asked for `page`, once: null when nothing was asked. */
export function takeCaretRequest(page: string): string | null {
  const heading = requests.get(page) ?? null;
  requests.delete(page);
  return heading;
}
