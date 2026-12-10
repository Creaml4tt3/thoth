import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { Platform } from "@thoth/platform";
import { Mark } from "@thoth/app-ui/ui/Mark.tsx";
import { Icon } from "@thoth/app-ui/ui/Icon.tsx";
import { tipIfClipped } from "@thoth/app-ui/ui/Tooltip.tsx";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { Modal } from "@thoth/app-ui/ui/Modal.tsx";
import { toast } from "@thoth/app-ui/ui/toast.ts";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { FAKE_SERVERS } from "../../templates/proto/fake-spaces.ts";
import { useDesktopStrings } from "../../../strings/index.ts";
import { displayPath } from "../../settings/path.ts";
import ibis from "../art/ibis.webp";
import ibisWalk from "../art/ibis-walk.webp";
import { MoonDisc, moonPhase } from "./moon.tsx";
import { pickerStrings } from "./strings.ts";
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
  const d = useDesktopStrings();
  const t = d.onboarding;
  const k = pickerStrings(useStrings().lang);
  const [connectingOpen, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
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

  // Back from a space, or anyone with spaces already: a picker of places. A first run keeps the welcome.
  const returning = listed.length > 0;
  const choices = (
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
      <button type="button" className="pfr-choice pfr-choice-quiet" onClick={() => setConnecting(true)} disabled={busy} aria-labelledby="pfr-connect-title" aria-describedby="pfr-connect-note">
        <span className="pfr-choice-icon" aria-hidden="true">
          <Icon name="server" size={18} />
        </span>
        <span className="pfr-choice-text">
          <span className="pfr-choice-title" id="pfr-connect-title">{k.connect}</span>
          <span className="pfr-choice-note" id="pfr-connect-note">
            {k.connectNote}
          </span>
        </span>
      </button>
    </div>
  );

  const places = (
    <div className="pfr-places">
      <section aria-labelledby="pfr-recent-heading" className="pfr-recent">
        <h2 id="pfr-recent-heading" className="pfr-label">
          {k.thisComputer}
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
                {root === left && <span className="pfr-badge">{k.justLeft}</span>}
              </button>
            </li>
          ))}
        </ul>
      </section>
      {FAKE_SERVERS.map((server) => (
        <section key={server.name} aria-label={`${server.name}, ${k.connected}`} className="pfr-recent">
          <h2 className="pfr-label pfr-server">
            <span>{server.name}</span>
            <span className="pfr-state">
              <span className="pfr-dot" aria-hidden="true" />
              {k.connected}
            </span>
          </h2>
          <ul>
            {server.workspaces.map((w) => (
              <li key={w.id}>
                <button type="button" className="pfr-row" disabled={busy} onClick={() => toast(k.wouldOpen(w.name, server.name), { id: "pfr-would" })}>
                  <Icon name="people" size={16} />
                  <span className="pfr-row-text">
                    <b>{w.name}</b>
                    <span>{w.detail}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <div className="pfr-actions" aria-busy={busy || undefined}>
        <Button variant="primary" ref={choose} onClick={() => void picker.pick()} disabled={busy}>
          <Icon name="folder-plus" size={16} />
          {busy ? t.opening : k.newSpace}
        </Button>
        <Button variant="quiet" onClick={() => void picker.pick()} disabled={busy}>
          <Icon name="folder" size={16} />
          {k.openFolder}
        </Button>
        <Button variant="quiet" onClick={() => setConnecting(true)} disabled={busy}>
          <Icon name="server" size={16} />
          {k.connect}
        </Button>
      </div>
    </div>
  );

  const connect = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const address = new FormData(event.currentTarget).get("address")?.toString().trim() ?? "";
    if (address === "") return setConnectError(d.servers.enterAddress);
    setConnecting(false);
    toast(k.wouldConnect(address), { id: "pfr-would" });
  };

  return (
    <main className="pfr-ground">
      <div className={returning ? "pfr-panel pfr-first pfr-back" : "pfr-panel pfr-first"}>
        <div className="pfr-copy">
          <p className="pfr-brand">
            <Mark size={20} /> Thoth
          </p>
          {returning ? (
            <>
              <h1 className="pfr-title pfr-title-back">{k.backTitle}</h1>
              <p className="pfr-lede">{k.backLede}</p>
            </>
          ) : (
            <>
              <h1 className="pfr-title">
                <span>{t.headline[0]}</span> <span>{t.headline[1]}</span>
              </h1>
              <p className="pfr-lede">{t.lede}</p>
            </>
          )}
          {shown && (
            <p role="alert" className="alert alert-danger pfr-alert">
              {shown}
            </p>
          )}
          {returning ? places : choices}
          {!returning && (
            <ul className="pfr-promise">
              {t.promise.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          )}
        </div>
        <div className="pfr-stage" aria-hidden="true">
          <MoonDisc className="pfr-stage-moon" phase={phase} size={320} />
          {/* First run: the ibis waits with a notepad. Coming back: it walks toward the list with a page, on to the next place. */}
          {returning ? <img className="pfr-ibis pfr-ibis-walk" src={ibisWalk} alt="" width={533} height={720} /> : <img className="pfr-ibis" src={ibis} alt="" width={414} height={720} />}
        </div>
      </div>
      {picker.dialog}
      {connectingOpen && (
        <Modal title={k.connectTitle} onClose={() => setConnecting(false)}>
          <form className="pfr-connect" onSubmit={connect} noValidate>
            <p>{k.connectLede}</p>
            <label className="field">
              <span>{d.servers.address}</span>
              <input className="input" name="address" type="url" inputMode="url" autoComplete="url" spellCheck={false} placeholder="https://thoth.example.com" data-autofocus aria-invalid={connectError ? true : undefined} aria-describedby={connectError ? "pfr-connect-error" : undefined} onChange={() => setConnectError(null)} />
            </label>
            {connectError && (
              <p role="alert" id="pfr-connect-error" className="alert alert-danger pfr-alert">
                {connectError}
              </p>
            )}
            <div className="modal-actions pfr-connect-actions">
              <Button
                variant="ghost"
                onClick={() => {
                  setConnecting(false);
                  toast(k.wouldDemo, { id: "pfr-would" });
                }}
              >
                {k.tryDemo}
              </Button>
              <Button variant="primary" type="submit">
                {k.connectButton}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </main>
  );
}
