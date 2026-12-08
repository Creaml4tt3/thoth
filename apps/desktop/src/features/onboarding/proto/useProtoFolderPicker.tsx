import { useRef, useState, type ReactNode } from "react";
import type { Platform } from "@thoth/platform";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { Modal } from "@thoth/app-ui/ui/Modal.tsx";
import { useDesktopStrings } from "../../../strings/index.ts";

/** A pointer click on Open this soon after the note shows is the tail of the click that opened it, not a choice. */
export const SETTLE_MS = 500;

/**
 * Mock-up (`pnpm proto` only) of `useFolderPicker` (FolderNote.tsx): the same picker and the same note before a
 * folder that already holds Markdown, with the 0.15.0 mistake-proofing. A second press while a pick is under way
 * does nothing, and Open ignores a pointer click in its first 500 ms, so a double click on a choice never opens the
 * folder unseen. Keys work at once.
 */
export function useProtoFolderPicker(platform: Platform, onOpen: (root: string) => void) {
  const t = useDesktopStrings().onboarding.folderNote;
  const [note, setNote] = useState<{ root: string; obsidian: boolean; at: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const picking = useRef(false);

  const pick = async () => {
    if (picking.current) return;
    picking.current = true;
    setError(null);
    try {
      const root = await platform.pickVaultFolder();
      if (!root) return;
      // Only a note: if the host cannot tell what the folder holds, the folder opens as before.
      const held = await platform.inspectFolder?.(root).catch(() => null);
      if (held?.markdown && !held.thoth) setNote({ root, obsidian: held.obsidian, at: performance.now() });
      else onOpen(root);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      picking.current = false;
    }
  };

  const dialog: ReactNode = note && (
    <Modal title={t.title} onClose={() => setNote(null)}>
      <div className="folder-note">
        <p>{t.body}</p>
        {note.obsidian && <p>{t.obsidian}</p>}
      </div>
      <div className="modal-actions">
        <Button
          variant="quiet"
          onClick={() => {
            setNote(null);
            void pick();
          }}
        >
          {t.another}
        </Button>
        <Button
          variant="primary"
          data-autofocus
          onClick={(event) => {
            // detail 0 is a key (Enter or Space): always taken.
            if (event.detail > 0 && performance.now() - note.at < SETTLE_MS) return;
            setNote(null);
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
