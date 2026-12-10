import { useEffect, useMemo, useRef, useState } from "react";
import type { Platform } from "@thoth/platform";
import { Mark } from "@thoth/app-ui/ui/Mark.tsx";
import { Icon } from "@thoth/app-ui/ui/Icon.tsx";
import { tipIfClipped } from "@thoth/app-ui/ui/Tooltip.tsx";
import { moonAge } from "@thoth/app-ui/home/moon.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { displayPath } from "../settings/path.ts";
import { useFolderPicker } from "./FolderNote.tsx";
import { MoonDisc } from "./MoonDisc.tsx";
import ibis from "./art/ibis.webp";
import { dragRegion } from "../../platform/window-glass.ts";

interface Props {
  platform: Platform;
  busy: boolean;
  error: string | null;
  /** The Private Space this window just closed: first in Recent, and focus starts on the main button. */
  left?: string | null;
  onOpen(root: string): void;
}

const leaf = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/**
 * First screen, and the screen a window shows after it leaves a Private Space: choose or create the folder that
 * becomes a Private Space. One rounded page floating on the grained sidebar ground (0.15.0): the headline, the two ways
 * in as wide rows (ADR-0051 rule 3: the same in-place picker behind both; the words say what each person is doing),
 * Moon only on the main one, the error, Recent with the space just left first, the promise; beside it the ibis under
 * tonight's moon.
 *
 * One open at a time: a double click on a Recent row opens it once. A failed open comes back with busy off, and the
 * next press may try again.
 */
export function Onboarding({ platform, busy, error, left = null, onOpen }: Props) {
  const t = useDesktopStrings().onboarding;
  const [recent, setRecent] = useState<string[]>([]);
  const choose = useRef<HTMLButtonElement>(null);
  const opening = useRef(false);
  const age = useMemo(() => moonAge(new Date()), []);
  // Back from a Private Space: focus was on a control that is gone.
  useEffect(() => {
    if (left !== null) choose.current?.focus();
  }, [left]);
  useEffect(() => {
    if (!busy) opening.current = false;
  }, [busy]);

  useEffect(() => {
    let live = true;
    platform
      .recentVaults()
      .then((list) => live && setRecent(list))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [platform]);

  const open = (root: string) => {
    if (opening.current) return;
    opening.current = true;
    onOpen(root);
  };
  const picker = useFolderPicker(platform, open);
  const shown = error ?? picker.error;
  const listed = left === null ? recent : [left, ...recent.filter((root) => root !== left)];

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
          {/* Each way in is one button; its name is its title only, and the line under it is its description. */}
          <div className="first-choices" aria-busy={busy || undefined}>
            <button ref={choose} type="button" className="first-choice first-choice-main" onClick={() => void picker.pick()} disabled={busy} data-autofocus aria-labelledby="first-new-title" aria-describedby="first-new-note">
              <span className="first-choice-icon" aria-hidden="true">
                <Icon name="folder-plus" size={18} />
              </span>
              <span className="first-choice-text">
                <span className="first-choice-title" id="first-new-title">
                  {busy ? t.opening : t.startNew}
                </span>
                <span className="first-choice-note" id="first-new-note">
                  {t.startNewNote}
                </span>
              </span>
            </button>
            <button type="button" className="first-choice" onClick={() => void picker.pick()} disabled={busy} aria-labelledby="first-open-title" aria-describedby="first-open-note">
              <span className="first-choice-icon" aria-hidden="true">
                <Icon name="folder" size={18} />
              </span>
              <span className="first-choice-text">
                <span className="first-choice-title" id="first-open-title">
                  {t.openExisting}
                </span>
                <span className="first-choice-note" id="first-open-note">
                  {t.openExistingNote}
                </span>
              </span>
            </button>
          </div>
          {shown && (
            <p role="alert" className="alert alert-danger first-alert">
              {shown}
            </p>
          )}
          {listed.length > 0 && (
            <section aria-labelledby="recent-heading" className="recent">
              <h2 id="recent-heading" className="label recent-label">
                {t.recent}
              </h2>
              <ul>
                {listed.map((root) => (
                  <li key={root}>
                    <button type="button" className="recent-item" disabled={busy} onClick={() => open(root)} title={root} {...tipIfClipped(root)}>
                      <Icon name="folder" size={16} />
                      <span className="recent-text">
                        <b>{leaf(root)}</b>
                        <span>{displayPath(root, 64)}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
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
