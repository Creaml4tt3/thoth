import { DragChip } from "./DragChip.tsx";
import { useSpaceHover } from "./space-drag.ts";

/**
 * The chip by the pointer while pages are dragged in the sidebar: "Copy to Studio…", "Move into Projects", or why the
 * drop is refused. The browser's drag picture is fixed when the drag starts, so this chip, drawn under it, is what
 * changes. A live region says the same for screen readers.
 */
export function SpaceDragBadge() {
  const hover = useSpaceHover();
  return (
    <>
      {hover && <DragChip kind={hover.kind} text={hover.text} x={hover.x} y={hover.y} copyKey={hover.to !== null} />}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {hover?.text ?? ""}
      </div>
    </>
  );
}
