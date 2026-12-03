/**
 * Answering the shell's close request (ADR-0019, amendment of 2026-12-03). The window locks itself (`inert`: no typing,
 * no clicks, no tab switch) before its edits are read, so nothing typed after can be left out of the save. Saved: it
 * answers the request by its number and stays locked while the shell closes it (or, in a Quit, waits for the others);
 * it unlocks when the request is over without closing it (an older request's answer), or when the Quit stops. Not
 * saved: it unlocks, says which pages, and offers to close anyway, losing them (a save that can never work must not
 * trap the window).
 */
import { useEffect, useRef, useState } from "react";
import type { Windows } from "@thoth/platform";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { useDesktopStrings } from "../strings/index.ts";
import type { CloseFlush } from "./context.ts";

const lock = (locked: boolean) => (locked ? document.body.setAttribute("inert", "") : document.body.removeAttribute("inert"));

/** Listens for close requests; `unsaved` names the pages a failed save left (empty: unknown), null when none failed. */
export function useCloseRequests(windows: Windows | undefined, flush: () => Promise<CloseFlush>) {
  const [unsaved, setUnsaved] = useState<string[] | null>(null);
  const write = useRef(flush);
  write.current = flush;
  useEffect(() => {
    if (!windows) return;
    let live = true;
    const stops: (() => void)[] = [];
    const keep = (remove: () => void) => (live ? stops.push(remove) : remove());
    void windows
      .onCloseRequested((request) => {
        setUnsaved(null);
        lock(true);
        void write
          .current()
          .catch((): CloseFlush => ({ saved: false, pages: [] }))
          .then(async (result) => {
            if (result.saved) {
              if (!(await windows.closeThis({ evenIfLast: true, request }))) lock(false);
              return;
            }
            lock(false);
            if (live) setUnsaved(result.pages);
            await windows.keepOpen?.(request);
          })
          .catch(() => lock(false));
      })
      .then(keep, () => undefined);
    void windows
      .onCloseCancelled?.(() => lock(false))
      .then(keep, () => undefined);
    return () => {
      live = false;
      for (const stop of stops) stop();
      lock(false);
    };
  }, [windows]);
  return { unsaved, dismiss: () => setUnsaved(null) };
}

/** Said when the close button or Quit found edits that could not be written: the window stayed open. */
export function CloseUnsaved({ pages, windows, onDismiss }: { pages: string[]; windows: Windows | undefined; onDismiss(): void }) {
  const t = useDesktopStrings();
  return (
    <p role="alert" className="alert alert-danger close-unsaved">
      {t.shell.closeUnsaved(pages)}{" "}
      <Button variant="quiet" small onClick={onDismiss}>
        {t.transfer.dismiss}
      </Button>
      {windows && (
        <Button variant="danger" small onClick={() => void windows.closeThis({ discard: true }).catch(() => undefined)}>
          {t.shell.discardAndClose}
        </Button>
      )}
    </p>
  );
}
