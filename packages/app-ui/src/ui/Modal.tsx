import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { useStrings } from "../strings/index.ts";
import { armAfter, focusGuarded } from "./guards.ts";
import { IconButton } from "./IconButton.tsx";
import { leaveAsGhost } from "./presence.ts";

interface ModalProps {
  title: string;
  /** Omit to make the dialog impossible to dismiss without choosing an action. */
  onClose?: () => void;
  theme?: "night" | "paper";
  wide?: boolean;
  /** A command palette: placed near the top, no visible title or close button (Esc and a click outside still close it). */
  palette?: boolean;
  /** Another dialog is open on top of this one: nothing in it can be reached meanwhile. */
  covered?: boolean;
  children: ReactNode;
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Accessible modal: labelled, focus moves in and is restored, Tab is trapped. When it may be dismissed it
 * has a visible Close button, and Escape or a click on the backdrop closes it too.
 *
 * A confirm button marked `data-guard` (ui/guards.ts) ignores a pointer click for 500ms after the dialog opened, and then
 * until the pointer has left the spot where the opener was pressed. If focus starts on it, a second Enter within 500ms
 * is ignored too.
 *
 * Motion (ui.css): the backdrop fades and the dialog rises in; on the way out both leave a step faster. The parent
 * still removes the modal at once, however it was closed: focus is back where it was in that same moment, and the exit
 * plays on an inert copy (`leaveAsGhost`), so a dialog never holds focus or the keyboard while it fades.
 */
export function Modal({ title, onClose, theme = "paper", wide, palette, covered, children }: ModalProps) {
  const titleId = useId();
  const t = useStrings().modal;
  const box = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const armed = useRef<ReturnType<typeof armAfter>>(null);

  useLayoutEffect(() => {
    const node = scrim.current;
    return () => {
      if (node) leaveAsGhost(node, ".modal");
    };
  }, []);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const first = box.current?.querySelector<HTMLElement>("[data-autofocus]") ?? box.current?.querySelector<HTMLElement>(FOCUSABLE);
    const target = first ?? box.current;
    const guard = (armed.current = armAfter());
    let stopEnter: (() => void) | undefined;
    if (target?.hasAttribute("data-guard")) stopEnter = focusGuarded(target);
    else target?.focus();
    return () => {
      guard.stop();
      stopEnter?.();
      previous?.focus();
    };
  }, []);

  // The focused control left with the last change (an applied row's button): the keyboard stays in the dialog, so Escape works.
  useEffect(() => {
    if (!covered && document.activeElement === document.body) box.current?.focus({ preventScroll: true });
  });

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape" && close.current) {
      event.stopPropagation();
      close.current();
      return;
    }
    if (event.key !== "Tab" || !box.current) return;
    const items = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (items.length === 0) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      ref={scrim}
      inert={covered}
      className={`modal-scrim${palette ? " modal-scrim-palette" : ""}`}
      data-theme={theme === "night" ? "night" : undefined}
      // Only a press that starts on the backdrop itself closes: a text selection dragged out of the dialog does not, nor
      // the second press of the double click that opened the dialog.
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && event.detail <= 1) close.current?.();
      }}
    >
      <div
        ref={box}
        className={`modal${wide ? " modal-wide" : ""}${palette ? " modal-palette" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        onClickCapture={(event) => {
          if ((event.target as Element).closest("[data-guard]") && !armed.current?.accepts(event.nativeEvent)) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        <div className={`modal-head${palette ? " sr-only" : ""}`}>
          <h2 id={titleId} className="modal-title">
            {title}
          </h2>
          {onClose && !palette && (
            <IconButton icon="close" label={t.close} shortcut="dialog.close" className="modal-close" onClick={() => close.current?.()} />
          )}
        </div>
        {children}
      </div>
    </div>
  );
}
