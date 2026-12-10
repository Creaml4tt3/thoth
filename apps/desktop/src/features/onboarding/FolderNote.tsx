import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Platform } from "@thoth/platform";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { Modal } from "@thoth/app-ui/ui/Modal.tsx";
import { armAfter } from "@thoth/app-ui/ui/guards.ts";
import { useDesktopStrings } from "../../strings/index.ts";

/**
 * The folder picker behind "Start a new Private Space" and "Open a folder you already use" (ADR-0051 rules 3 and 4).
 * Both open the folder where it is. A folder that already holds Markdown, and that Thoth has not opened before (no
 * `.thoth/`), gets a short note first, right after the pick: Open, Choose another folder, or Escape back.
 *
 * Mistake-proofing (0.15.0): a second press while a pick is under way does nothing, and Open ignores a pointer click
 * for its first 500 ms and until the pointer has left where the choice was pressed (`armAfter`), so a double click on
 * a choice never opens the folder unseen. Keys work at once.
 */
export function useFolderPicker(platform: Platform, onOpen: (root: string) => void) {
  const t = useDesktopStrings().onboarding.folderNote;
  const [note, setNote] = useState<{ root: string; obsidian: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const picking = useRef(false);
  const armed = useRef<ReturnType<typeof armAfter> | null>(null);
  useEffect(() => () => armed.current?.stop(), []);

  const show = (next: { root: string; obsidian: boolean } | null) => {
    armed.current?.stop();
    armed.current = next ? armAfter() : null;
    setNote(next);
  };

  const pick = async () => {
    if (picking.current) return;
    picking.current = true;
    setError(null);
    try {
      const root = await platform.pickVaultFolder();
      if (!root) return;
      // Only a note: if the host cannot tell what the folder holds, the folder opens as before.
      const held = await platform.inspectFolder?.(root).catch(() => null);
      if (held?.markdown && !held.thoth) show({ root, obsidian: held.obsidian });
      else onOpen(root);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      picking.current = false;
    }
  };

  const dialog: ReactNode = note && (
    <Modal title={t.title} onClose={() => show(null)}>
      <div className="folder-note">
        <p>{t.body}</p>
        {note.obsidian && <p>{t.obsidian}</p>}
      </div>
      <div className="modal-actions">
        <Button
          variant="quiet"
          onClick={() => {
            show(null);
            void pick();
          }}
        >
          {t.another}
        </Button>
        <Button
          variant="primary"
          data-autofocus
          onClick={(event) => {
            if (armed.current && !armed.current.accepts(event)) return;
            show(null);
            onOpen(note.root);
          }}
        >
          {t.open}
        </Button>
      </div>
    </Modal>
  );

  return { pick, error, dialog };
}
