import type { ReactNode } from "react";
import { Button } from "./Button.tsx";
import { Modal } from "./Modal.tsx";
import { useClosesOnLeave } from "./SettingsLayout.tsx";

/**
 * The question before a risky action (spec 6.1: sign out, remove a server, delete page history). Cancel has focus. The
 * confirm button is guarded (`data-guard`, ui/guards.ts): a pointer click counts only after 500 ms and once the pointer
 * has left the spot where the opener was pressed; a key counts at once. Esc closes it, and so does leaving the Settings
 * section it was asked in.
 */
export function Confirm({ title, cancel, confirm, busy, onConfirm, onClose, children }: { title: string; cancel: string; confirm: string; busy?: boolean; onConfirm(): void; onClose(): void; children: ReactNode }) {
  useClosesOnLeave(onClose);
  return (
    <Modal title={title} onClose={onClose}>
      {children}
      <div className="modal-actions">
        <Button variant="quiet" data-autofocus="" onClick={onClose}>
          {cancel}
        </Button>
        <Button variant="danger" data-guard="" disabled={busy} onClick={onConfirm}>
          {confirm}
        </Button>
      </div>
    </Modal>
  );
}
