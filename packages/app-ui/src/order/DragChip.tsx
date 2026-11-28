import { currentPlatform } from "../keyboard/shortcuts.ts";
import { useStrings } from "../strings/index.ts";
import { Icon, type IconName } from "../ui/Icon.tsx";
import type { DragHintKind } from "./space-drag.ts";

const ICON: Record<DragHintKind, IconName> = { move: "move-in", copy: "copy", window: "open-tab", split: "sidebar", refused: "blocked" };

/**
 * What letting go does, by the pointer (0.12.4): an icon, a colour and a few words per kind. Colour is never the only
 * signal; screen readers hear the words through the live region of whoever draws the chip.
 */
export function DragChip({ kind, text, x, y }: { kind: DragHintKind; text: string; x: number; y: number }) {
  const t = useStrings().tree.across;
  return (
    <div className="drag-chip" data-kind={kind} style={{ left: x + 14, top: y + 22 }} aria-hidden="true">
      <span className="drag-chip-icon">
        <Icon name={ICON[kind]} size={12} />
      </span>
      <span className="drag-chip-text">{text}</span>
      {kind === "move" && <kbd className="drag-chip-key">{t.copyKey(currentPlatform() === "mac")}</kbd>}
    </div>
  );
}
