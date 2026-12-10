import { useEffect, useId, useState, useSyncExternalStore, type FormEvent } from "react";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { Modal } from "@thoth/app-ui/ui/Modal.tsx";
import type { ServerDirectory } from "@thoth/app-ui/workspace/directory.ts";
import { isStarter, type StarterServer } from "@thoth/app-ui/workspace/starter.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { ServerCard, addError, localStarter } from "./ServersSettings.tsx";

/**
 * Connect to a server from Where to next? (0.15.0), with Settings › Servers' own steps: the address (or the starter
 * server, until it is added) goes to `directory.add`, then a signed-out server gets its sign-in card (`ServerCard`,
 * browser or token). It closes once the server is signed in. `server` starts on the sign-in of a server already added.
 */
export function ConnectServer({ directory, starter: given, server: start = null, onClose }: { directory: ServerDirectory; starter: StarterServer | null; server?: string | null; onClose(): void }) {
  const d = useDesktopStrings();
  const t = d.servers;
  const w = d.onboarding.whereNext;
  const state = useSyncExternalStore(directory.subscribe, directory.getState);
  const [server, setServer] = useState<string | null>(start);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const starter = localStarter(given, t);
  const suggest = starter !== null && !state.servers.some((s) => isStarter(starter, s.info.url));
  const entry = server === null ? undefined : state.servers.find((s) => s.info.id === server);
  const signedIn = entry !== undefined && entry.info.auth !== "signed-out";

  useEffect(() => {
    if (signedIn) onClose();
  }, [signedIn, onClose]);

  const add = async (url: string) => {
    if (adding) return;
    setAdding(true);
    setError(null);
    try {
      const info = await directory.add(url);
      if (info.auth === "signed-out") setServer(info.id);
      else onClose();
    } catch (e) {
      setError(addError(e, t));
    } finally {
      setAdding(false);
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const address = new FormData(event.currentTarget).get("address")?.toString().trim() ?? "";
    if (address === "") return setError(t.enterAddress);
    void add(address);
  };

  return (
    <Modal title={d.shell.switcher.connect} onClose={onClose}>
      {entry ? (
        <div className="connect-server">
          <ServerCard info={entry.info} error={entry.error} directory={directory} starter={given} signInOnly />
        </div>
      ) : (
        <form className="connect-server" onSubmit={submit} noValidate>
          <p>{w.connectLede}</p>
          <label className="field">
            <span>{t.address}</span>
            <input className="input" name="address" type="text" inputMode="url" autoComplete="url" spellCheck={false} placeholder="https://thoth.example.com" data-autofocus aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined} onChange={() => setError(null)} />
          </label>
          {error && (
            <p role="alert" id={errorId} className="alert alert-danger">
              {error}
            </p>
          )}
          <div className="modal-actions connect-server-actions">
            {suggest && (
              <Button variant="ghost" data-guard disabled={adding} onClick={() => void add(starter.url)}>
                {d.shell.switcher.demo}
              </Button>
            )}
            <Button variant="primary" type="submit" data-guard disabled={adding}>
              {adding ? t.connecting : w.connectButton}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
