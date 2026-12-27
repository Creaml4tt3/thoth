import { useEffect, useMemo, useRef, useState } from "react";
import type { Platform } from "@thoth/platform";
import { Mark } from "@thoth/app-ui/ui/Mark.tsx";
import { Icon } from "@thoth/app-ui/ui/Icon.tsx";
import type { StarterServer } from "@thoth/app-ui/workspace/starter.ts";
import { moonAge } from "@thoth/app-ui/home/moon.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { useFolderPicker } from "./FolderNote.tsx";
import { MoonDisc } from "./MoonDisc.tsx";
import { WhereNext, type WorkspaceChoice } from "./WhereNext.tsx";
import ibis from "./art/ibis.webp";
import { dragRegion } from "../../platform/window-glass.ts";

interface Props {
  platform: Platform;
  busy: boolean;
  error: string | null;
  /** The Private Space this window just closed: first on Where to next?, and focus starts on it. */
  left?: string | null;
  /** AppOptions.starterServer: offered by Connect to a server until it is added. */
  starter?: StarterServer | null;
  /**
   * Opens a Private Space; with `workspace`, shows that workspace in its sidebar once it is open. `first`: it was picked
   * on the first screen, so Thoth knew of none before.
   */
  onOpen(root: string, workspace?: WorkspaceChoice, first?: boolean): void;
}

/**
 * The screen a window shows with no Private Space open. A first run (no recent Private Space, none just left) gets the
 * first screen: one rounded page floating on the grained sidebar ground (0.15.0), the headline, the two ways in as wide
 * rows (ADR-0051 rule 3: the same in-place picker behind both; the words say what each person is doing), Moon only on
 * the main one, the error, the promise; beside it the ibis under tonight's moon. Anyone with a Private Space gets
 * Where to next? (WhereNext.tsx).
 *
 * One open at a time: a double click on a row opens it once. A failed open comes back with busy off, and the next
 * press may try again.
 */
export function Onboarding({ platform, busy, error, left = null, starter = null, onOpen }: Props) {
  const t = useDesktopStrings().onboarding;
  /** Null until the host has said: neither screen is drawn before it is known which one it is. */
  const [recent, setRecent] = useState<string[] | null>(null);
  const opening = useRef(false);
  const age = useMemo(() => moonAge(new Date()), []);
  useEffect(() => {
    if (!busy) opening.current = false;
  }, [busy]);

  useEffect(() => {
    let live = true;
    platform
      .recentVaults()
      .then((list) => live && setRecent(list))
      .catch(() => live && setRecent([]));
    return () => {
      live = false;
    };
  }, [platform]);

  const listed = left === null ? (recent ?? []) : [left, ...(recent ?? []).filter((root) => root !== left)];
  const open = (root: string, workspace?: WorkspaceChoice) => {
    if (opening.current) return;
    opening.current = true;
    onOpen(root, workspace, listed.length === 0);
  };
  const picker = useFolderPicker(platform, open);
  const shown = error ?? picker.error;

  if (recent === null && left === null) return <main className="onboarding" {...dragRegion()} />;
  if (listed.length > 0)
    return (
      <>
        <WhereNext platform={platform} busy={busy} shown={shown} listed={listed} left={left} starter={starter} onOpen={open} onPick={() => void picker.pick()} />
        {picker.dialog}
      </>
    );

  return (
    <main className="onboarding onboarding-first" {...dragRegion()}>
      <div className="onboarding-panel first-panel">
        <div className="first-copy">
          <p className="first-brand">
            <Mark size={20} /> Thoth
          </p>
          <h1 className="first-title">
            <span>{t.headline[0]}</span> <span>{t.headline[1]}</span>
          </h1>
          <p className="first-lede">{t.lede}</p>
          {/* Each way in is a wide row. Its button holds the icon and the title (its name) and covers the whole row;
              the line under it is its description, outside the button so the name is the words on the button. */}
          <div className="first-choices" aria-busy={busy || undefined}>
            <div className="first-choice first-choice-main" data-busy={busy || undefined}>
              <button type="button" className="first-choice-button" onClick={() => void picker.pick()} disabled={busy} data-autofocus aria-describedby="first-new-note">
                <span className="first-choice-icon" aria-hidden="true">
                  <Icon name="folder-plus" size={18} />
                </span>
                {busy ? t.opening : t.startNew}
              </button>
              <span className="first-choice-note" id="first-new-note">
                {t.startNewNote}
              </span>
            </div>
            <div className="first-choice" data-busy={busy || undefined}>
              <button type="button" className="first-choice-button" onClick={() => void picker.pick()} disabled={busy} aria-describedby="first-open-note">
                <span className="first-choice-icon" aria-hidden="true">
                  <Icon name="folder" size={18} />
                </span>
                {t.openExisting}
              </button>
              <span className="first-choice-note" id="first-open-note">
                {t.openExistingNote}
              </span>
            </div>
          </div>
          {shown && (
            <p role="alert" className="alert alert-danger first-alert">
              {shown}
            </p>
          )}
          <ul className="first-promise">
            {t.promise.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
        <div className="first-stage" aria-hidden="true">
          <MoonDisc className="first-moon" age={age} />
          <img className="first-ibis" src={ibis} alt="" width={414} height={720} />
        </div>
      </div>
      {picker.dialog}
    </main>
  );
}
