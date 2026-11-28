import { useEffect, useRef } from "react";
import { DragChip, chipTransform } from "./DragChip.tsx";
import { currentSpaceHover, useSpaceHover } from "./space-drag.ts";

/**
 * The chip by the pointer while pages are dragged in the sidebar: "Copy to Studio…", "Move into Projects", or why the
 * drop is refused. The browser's drag picture is fixed when the drag starts, so this chip, drawn under it, is what
 * changes. A live region says the same for screen readers.
 *
 * React renders only when what the chip says changes; the pointer's moves go straight to its `transform`, once a
 * frame, from every dragover in the window.
 */
export function SpaceDragBadge() {
  const hover = useSpaceHover();
  const chip = useRef<HTMLDivElement>(null);
  const shown = hover !== null;
  useEffect(() => {
    if (!shown) return;
    let frame: number | null = null;
    let x = 0;
    let y = 0;
    const paint = () => {
      frame = null;
      if (chip.current) chip.current.style.transform = chipTransform(x, y);
    };
    const onOver = (event: DragEvent) => {
      x = event.clientX;
      y = event.clientY;
      frame ??= requestAnimationFrame(paint);
    };
    window.addEventListener("dragover", onOver, { capture: true, passive: true });
    return () => {
      window.removeEventListener("dragover", onOver, { capture: true });
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [shown]);
  // Where the pointer is now (the stored hover keeps the latest), for the render that shows or changes the chip.
  const at = currentSpaceHover() ?? hover;
  return (
    <>
      {hover && at && <DragChip ref={chip} kind={hover.kind} text={hover.text} at={{ x: at.x, y: at.y }} copyKey={hover.to !== null} />}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {hover?.text ?? ""}
      </div>
    </>
  );
}
