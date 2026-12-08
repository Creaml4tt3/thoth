import { useEffect, useMemo, useRef, useState } from "react";
import type { Platform } from "@thoth/platform";
import { Mark } from "@thoth/app-ui/ui/Mark.tsx";
import { Icon } from "@thoth/app-ui/ui/Icon.tsx";
import { tipIfClipped } from "@thoth/app-ui/ui/Tooltip.tsx";
import { useDesktopStrings } from "../../../strings/index.ts";
import { displayPath } from "../../settings/path.ts";
import ibis from "../art/ibis.webp";
import { MoonDisc, moonPhase } from "./moon.tsx";
import { useProtoFolderPicker } from "./useProtoFolderPicker.tsx";
import "./proto.css";

interface Props {
  platform: Platform;
  busy: boolean;
  error: string | null;
  left?: string | null;
  onOpen(root: string): void;
}

const leaf = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/**
 * Mock-up (`pnpm proto` only) of the first screen in the 0.15.0 frame: one rounded page floating on the tinted,
 * grained sidebar ground. The same parts as `Onboarding.tsx` (headline, the two ways in with their notes, the
 * promise, the error, Recent with the space just left first, the folder note), in the new type and spacing. Orange is
 * kept for the one main action; the ibis stands under tonight's real moon.
 */
export function ProtoOnboarding({ platform, busy, error, left = null, onOpen }: Props) {
  const t = useDesktopStrings().onboarding;
  const [recent, setRecent] = useState<string[]>([]);
  const choose = useRef<HTMLButtonElement>(null);
  const opening = useRef(false);
  const phase = useMemo(() => moonPhase(), []);
  useEffect(() => {
    if (left !== null) choose.current?.focus();
  }, [left]);
  // A failed open comes back with busy off: the next press may try again.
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

  // One open at a time: a double click on a Recent row opens it once.
  const open = (root: string) => {
    if (opening.current) return;
    opening.current = true;
    onOpen(root);
  };
  const picker = useProtoFolderPicker(platform, open);
  const shown = error ?? picker.error;
  const listed = left === null ? recent : [left, ...recent.filter((root) => root !== left)];

  return (
    <main className="pfr-ground">
      <div className="pfr-panel pfr-first">
        <div className="pfr-copy">
          <p className="pfr-brand">
            <Mark size={20} /> Thoth
          </p>
          <h1 className="pfr-title">
            <span>{t.headline[0]}</span> <span>{t.headline[1]}</span>
          </h1>
          <p className="pfr-lede">{t.lede}</p>
          <div className="pfr-choices" aria-busy={busy || undefined}>
            <button ref={choose} type="button" className="pfr-choice pfr-choice-main" onClick={() => void picker.pick()} disabled={busy} data-autofocus aria-labelledby="pfr-new-title" aria-describedby="pfr-new-note">
              <span className="pfr-choice-icon" aria-hidden="true">
                <Icon name="folder-plus" size={18} />
              </span>
              <span className="pfr-choice-text">
                <span className="pfr-choice-title" id="pfr-new-title">{busy ? t.opening : t.startNew}</span>
                <span className="pfr-choice-note" id="pfr-new-note">
                  {t.startNewNote}
                </span>
              </span>
            </button>
            <button type="button" className="pfr-choice" onClick={() => void picker.pick()} disabled={busy} aria-labelledby="pfr-open-title" aria-describedby="pfr-open-note">
              <span className="pfr-choice-icon" aria-hidden="true">
                <Icon name="folder" size={18} />
              </span>
              <span className="pfr-choice-text">
                <span className="pfr-choice-title" id="pfr-open-title">{t.openExisting}</span>
                <span className="pfr-choice-note" id="pfr-open-note">
                  {t.openExistingNote}
                </span>
              </span>
            </button>
          </div>
          {shown && (
            <p role="alert" className="alert alert-danger pfr-alert">
              {shown}
            </p>
          )}
          {listed.length > 0 && (
            <section aria-labelledby="pfr-recent-heading" className="pfr-recent">
              <h2 id="pfr-recent-heading" className="pfr-label">
                {t.recent}
              </h2>
              <ul>
                {listed.map((root) => (
                  <li key={root}>
                    <button type="button" className="pfr-row" disabled={busy} onClick={() => open(root)} title={root} {...tipIfClipped(root)}>
                      <Icon name="folder" size={16} />
                      <span className="pfr-row-text">
                        <b>{leaf(root)}</b>
                        <span>{displayPath(root, 64)}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <ul className="pfr-promise">
            {t.promise.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
        <div className="pfr-stage" aria-hidden="true">
          <MoonDisc className="pfr-stage-moon" phase={phase} size={320} />
          <img className="pfr-ibis" src={ibis} alt="" width={414} height={720} />
        </div>
      </div>
      {picker.dialog}
    </main>
  );
}
