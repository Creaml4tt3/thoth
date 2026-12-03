/**
 * Answering the shell's close request (ADR-0019, amendment of 2026-12-03). The window locks itself (`inert`: no typing,
 * no clicks, no tab switch) before its edits are read, so nothing typed after can be left out of the save. Saved: it
 * answers the request by its number and stays locked while the shell closes it (or, in a Quit, waits for the others).
 * Only that request's outcome unlocks it: the shell refusing the answer, the shell giving the request up
 * (`thoth:close-cancelled` with its number: Keep open, a Quit that stopped), or no close for `safetyMs` (it then takes its answer back). Not
 * saved: it unlocks, says which pages, and offers to close anyway, losing them (a save that can never work must not
 * trap the window).
 */
import { useEffect, useRef, useState } from "react";
import type { Windows } from "@thoth/platform";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { useDesktopStrings } from "../strings/index.ts";
import type { CloseFlush } from "./context.ts";

/** The close request the window is locked for: only that request's outcome unlocks it. */
let lockedFor: number | null = null;
const lock = (request: number) => {
  lockedFor = request;
  document.body.setAttribute("inert", "");
};
const unlock = (request: number | null) => {
  if (request !== lockedFor) return;
  lockedFor = null;
  document.body.removeAttribute("inert");
};

/**
 * Listens for close requests; `unsaved` names the pages a failed save left (empty: unknown), null when none failed.
 * `safetyMs`: a saved answer that no close follows within this long unlocks the window anyway (the shell's word that it
 * gave up the request may never come).
 */
export function useCloseRequests(windows: Windows | undefined, flush: () => Promise<CloseFlush>, safetyMs = 30_000) {
  const [unsaved, setUnsaved] = useState<string[] | null>(null);
  const write = useRef(flush);
  write.current = flush;
  useEffect(() => {
    if (!windows) return;
    let live = true;
    const stops: (() => void)[] = [];
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const keep = (remove: () => void) => (live ? stops.push(remove) : remove());
    void windows
      .onCloseRequested((request) => {
        setUnsaved(null);
        lock(request);
        void write
          .current()
          .catch((): CloseFlush => ({ saved: false, pages: [] }))
          .then(async (result) => {
            if (result.saved) {
              if (!(await windows.closeThis({ evenIfLast: true, request }))) return unlock(request);
              const timer = setTimeout(() => {
                timers.delete(timer);
                if (lockedFor !== request) return;
                unlock(request);
                // Unlocked, it may be typed in: it takes its answer back, so a Quit still waiting stops and never closes it.
                void windows.keepOpen?.(request)?.catch(() => undefined);
              }, safetyMs);
              timers.add(timer);
              return;
            }
            unlock(request);
            if (live) setUnsaved(result.pages);
            await windows.keepOpen?.(request);
          })
          .catch(() => unlock(request));
      })
      .then(keep, () => undefined);
    void windows
      .onCloseCancelled?.((request) => unlock(request))
      .then(keep, () => undefined);
    return () => {
      live = false;
      for (const stop of stops) stop();
      for (const timer of timers) clearTimeout(timer);
      unlock(lockedFor);
    };
  }, [windows, safetyMs]);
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
