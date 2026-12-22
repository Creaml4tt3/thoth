import { useRef, useState } from "react";
import { IconButton } from "../ui/IconButton.tsx";
import { useStrings } from "../strings/index.ts";
import { useShortcutHint } from "../keyboard/hints.ts";
import { ContextMenu } from "../order/ContextMenu.tsx";

/** The clock in a page's header that opens its History (ADR-0059). */
export function HistoryButton({ onClick }: { onClick(): void }) {
  return <IconButton icon="clock" className="history-ctl" label={useStrings().history.button} onClick={onClick} />;
}

/**
 * The "…" in a page's header. Its menu always holds the export items (where the host exports); it holds History too
 * when `onOpen` is given, which is when the header has no room for the clock. The History shortcut is global
 * (Alt+Shift+V), so it works the same with the clock or this menu.
 */
export function HistoryMenuButton({ onOpen, onExport }: { onOpen?: (() => void) | undefined; onExport?: ((kind: "pdf" | "image") => void) | undefined }) {
  const t = useStrings().history;
  const te = useStrings().export;
  const keys = useShortcutHint("page.history");
  const button = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <IconButton
        ref={button}
        icon="more"
        className="history-ctl"
        label={t.more}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        onClick={() => {
          const r = button.current!.getBoundingClientRect();
          setAt({ x: r.left, y: r.bottom + 4 });
        }}
      />
      {at && (
        <ContextMenu
          label={t.more}
          at={at}
          items={[
            ...(onOpen ? [{ id: "history", label: t.button, ...(keys ? { hint: keys.keys } : {}), onSelect: onOpen }] : []),
            ...(onExport
              ? [
                  { id: "export-pdf", label: te.pdf, onSelect: () => onExport("pdf") },
                  { id: "export-image", label: te.image, onSelect: () => onExport("image") },
                ]
              : []),
          ]}
          onClose={(restore) => {
            setAt(null);
            if (restore) button.current?.focus();
          }}
        />
      )}
    </>
  );
}
