/**
 * "Open the History of this page" from anywhere (the page's clock, the palette, Alt+Shift+V, a tree or tab menu, a
 * "See what changed" link): the request waits until the page frame showing that page takes it, at once when it is on
 * screen, or when it opens.
 */
import { useEffect, useRef } from "react";

/** `page`: the page frame's key (a Private Space path, or a workspace page's id); `select`: an entry to open on. */
export interface HistoryRequest {
  page: string;
  select?: string;
}

let pending: HistoryRequest | null = null;
const takers = new Set<(request: HistoryRequest) => boolean>();

export function requestHistory(page: string, select?: string): void {
  pending = { page, ...(select === undefined ? {} : { select }) };
  for (const take of [...takers]) if (pending && take(pending)) pending = null;
}

/** Calls `open` when the History of `page` is asked for (now, or already waiting). Off while `page` is null. */
export function useHistoryRequest(page: string | null, open: (select?: string) => void): void {
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    if (page === null) return;
    const take = (request: HistoryRequest): boolean => {
      if (request.page !== page) return false;
      latest.current(request.select);
      return true;
    };
    if (pending && take(pending)) pending = null;
    takers.add(take);
    return () => void takers.delete(take);
  }, [page]);
}
