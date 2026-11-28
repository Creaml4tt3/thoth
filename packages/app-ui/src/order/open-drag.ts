/**
 * A page dragged from the sidebar can be dropped on a pane to open it (0.12.4): on the tab bar in a new tab, on the page
 * area in place of what is shown there. The tree sets what its row would open at dragstart; the panes read it during
 * dragover (the browser hides drag data until the drop). Any drop or dragend in the window clears it, after the
 * target's own handler.
 */
import type { TabTarget } from "../tabs/model.ts";
import { clearSpaceHover, currentSpaceHover } from "./space-drag.ts";

/** The owner prefix of the chip a pane shows for such a drag. */
export const OPEN_OWNER = "open:";

let opening: TabTarget | null = null;
const end = () =>
  setTimeout(() => {
    opening = null;
    if (currentSpaceHover()?.owner.startsWith(OPEN_OWNER)) clearSpaceHover();
  }, 0);

export function beginOpenDrag(target: TabTarget): void {
  opening = target;
  window.addEventListener("drop", end, { capture: true, once: true });
  window.addEventListener("dragend", end, { capture: true, once: true });
}

export const currentOpenDrag = (): TabTarget | null => opening;
