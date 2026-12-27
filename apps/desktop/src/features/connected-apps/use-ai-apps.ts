import { useCallback, useEffect, useRef, useState } from "react";
import type { ConnectedApps, ConnectedAppsSettings } from "@thoth/platform";
import { useSession } from "../../app/context.ts";
import type { AppStatus } from "./app-rows.ts";
import { offerSkills } from "./skills-offered.ts";

type Read = { at: number; settings: ConnectedAppsSettings | null; status: AppStatus | null };
/** The last answers of each host, so Home (drawn again in every new tab) does not ask it each time. */
const last = new WeakMap<ConnectedApps, Read>();

export interface AiApps {
  settings: ConnectedAppsSettings | null;
  status: AppStatus | null;
  /** The last read failed: what is shown may be old, or nothing. */
  unread: boolean;
  /** Reads both again; resolves with the status, or null when it could not be read. */
  reload(): Promise<AppStatus | null>;
  /** The settings a call just answered with, newer than any read still on its way. */
  setSettings(next: ConnectedAppsSettings): void;
}

/**
 * Connected apps' settings and what each AI app has, read when it is first shown, when an app asks or is answered, and
 * when the person comes back to the window (from the app they just opened). `maxAgeMs`: how old the last answers may be
 * for showing them, or coming back, to need no new read.
 */
export function useAiApps(connectedApps: ConnectedApps, { maxAgeMs = 0 }: { maxAgeMs?: number } = {}): AiApps {
  const kept = maxAgeMs > 0 ? last.get(connectedApps) : undefined;
  const [settings, showSettings] = useState<ConnectedAppsSettings | null>(kept?.settings ?? null);
  const [status, setStatus] = useState<AppStatus | null>(kept?.status ?? null);
  const [unread, setUnread] = useState(false);
  const reads = useRef(0);
  const answers = useRef(0);

  const keep = useCallback((part: Partial<Read>) => last.set(connectedApps, { at: 0, settings: null, status: null, ...last.get(connectedApps), ...part }), [connectedApps]);
  const setSettings = useCallback(
    (next: ConnectedAppsSettings) => {
      answers.current++;
      keep({ settings: next });
      showSettings(next);
    },
    [keep],
  );
  const reload = useCallback(async () => {
    const read = ++reads.current;
    const answer = ++answers.current;
    keep({ at: Date.now() });
    const [nextSettings, nextStatus] = await Promise.all([
      connectedApps.settings().then(
        (s) => {
          if (answer === answers.current) setSettings(s);
          return s;
        },
        () => null,
      ),
      connectedApps.setupStatus().then(
        (s) => {
          if (read === reads.current) {
            keep({ status: s });
            setStatus(s);
          }
          return s;
        },
        () => null,
      ),
    ]);
    if (read === reads.current) setUnread(nextSettings === null || nextStatus === null);
    return nextStatus;
  }, [connectedApps, keep, setSettings]);

  useEffect(() => {
    const ifOld = () => {
      if (Date.now() - (last.get(connectedApps)?.at ?? 0) >= maxAgeMs) void reload();
    };
    ifOld();
    window.addEventListener("focus", ifOld);
    let live = true;
    let stop: (() => void) | undefined;
    void connectedApps.onPending(() => void reload()).then((remove) => (live ? (stop = remove) : remove()));
    return () => {
      live = false;
      stop?.();
      window.removeEventListener("focus", ifOld);
    };
  }, [connectedApps, maxAgeMs, reload]);

  return { settings, status, unread, reload, setSettings };
}

/**
 * Writes Thoth's skills into this window's Private Space, just shared from here (another Space's window does it when it
 * opens). A help: it never fails what the person did. Shared is asked again, as another window may have changed it.
 */
export function useOfferSkills(connectedApps: ConnectedApps): () => Promise<void> {
  const { vault, connection, refresh } = useSession();
  const root = connection.root;
  return () =>
    offerSkills(vault, root, undefined, { shared: () => connectedApps.settings().then((s) => s.spaces.includes(root), () => false) })
      .then((written) => (written.length > 0 ? refresh(written) : undefined))
      .catch(() => undefined);
}
