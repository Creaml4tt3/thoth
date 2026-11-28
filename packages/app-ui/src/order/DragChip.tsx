import type { Ref } from "react";
import { currentPlatform } from "../keyboard/shortcuts.ts";
import { useStrings } from "../strings/index.ts";
import { Icon, type IconName } from "../ui/Icon.tsx";
import type { DragHintKind } from "./space-drag.ts";

const ICON: Record<DragHintKind, IconName> = { move: "move-in", copy: "copy", window: "open-tab", split: "sidebar", refused: "blocked" };

/**
 * What letting go does, by the pointer (0.12.4): an icon, a colour and a few words per kind. Colour is never the only
 * signal; screen readers hear the words through the live region of whoever draws the chip. `copyKey` shows the Alt/Option
 * hint on a Move chip, only where holding it really copies (a drag across Spaces).
 */
export function DragChip({ kind, text, at, copyKey = false, ref }: { kind: DragHintKind; text: string; at?: { x: number; y: number }; copyKey?: boolean; ref?: Ref<HTMLDivElement> }) {
  const t = useStrings().tree.across;
  return (
    <div ref={ref} className="drag-chip" data-kind={kind} style={at ? { transform: chipTransform(at.x, at.y) } : undefined} aria-hidden="true">
      <span className="drag-chip-icon">
        <Icon name={ICON[kind]} size={12} />
      </span>
      <span className="drag-chip-text">{text}</span>
      {kind === "move" && copyKey && <kbd className="drag-chip-key">{t.copyKey(currentPlatform() === "mac")}</kbd>}
    </div>
  );
}

/** Where the chip sits for the pointer at (x, y): below and to the right of it, moved on the GPU (no layout). */
export const chipTransform = (x: number, y: number): string => `translate3d(${x + 14}px, ${y + 22}px, 0)`;
