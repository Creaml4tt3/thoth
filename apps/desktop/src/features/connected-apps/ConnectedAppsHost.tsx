import { useEffect, useMemo, useRef, useState } from "react";
import type { ConnectedApps } from "@thoth/platform";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { Modal } from "@thoth/app-ui/ui/Modal.tsx";
import { basename, stripExtension } from "@thoth/domain";
import { checkMemoryFolder, listSkills } from "@thoth/local-store";
import { REPEAT_MS } from "@thoth/app-ui/notifications/core.ts";
import { useSession } from "../../app/context.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { tellsSystem } from "./alerts.ts";
import { answerRequest } from "./answer.ts";
import { applyProposal } from "./apply.ts";
import { TEAM_MEMORY_CHANGED } from "./TeamMemory.tsx";
import { folderName } from "./names.ts";
import { offerSkills } from "./skills-offered.ts";
import { answered, useWaitingSource, type WaitingItem } from "../shell/waiting.ts";
import { setMemoryFolderOf } from "./memory-folder.ts";

/** How long after the last memory change the background fill of meaning search starts. */
const FILL_DELAY_MS = 2000;

/**
 * Connected apps in one window (ADR-0021): answers the requests the host sends this window, from its open Vault, and
 * asks Allow or Don't allow when an app connects for the first time, and "May propose changes" when an allowed app
 * first proposes one (ADR-0048), on waiting cards at the bottom of the page (spec 5.8). When an app first uses memory
 * in this Private Space and its `Memory` folder holds pages of the user's own, it asks which folder agents should use
 * (ADR-0052 rule 1). Every window shows the question; the first answer closes it everywhere (the host tells them). The
 * bell says what agents saved, and what they changed where the user approves an app's changes (ADR-0071), without
 * review. A question also gets a system notification: it is asked while the user is in the agent's app.
 */
export function ConnectedAppsHost({ connectedApps }: { connectedApps: ConnectedApps }) {
  const { vault, connection, windowId, notifications, notificationPrefs, revision, changedPaths, servers, refresh, flushAll } = useSession();
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const flushRef = useRef(flushAll);
  flushRef.current = flushAll;
  const trash = connection.trash?.bind(connection);
  const [pending, setPending] = useState<string[]>([]);
  const [proposers, setProposers] = useState<string[]>([]);
  const [shared, setShared] = useState<string[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [linksOn, setLinksOn] = useState(false);
  /** This Private Space's memory folder, once one is recorded (ADR-0052 rule 1). */
  const [memoryFolder, setMemoryFolder] = useState<string | null>(null);
  const fillTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** The skills the links were last brought up to date with (ADR-0052 rule 7). */
  const linkedSkills = useRef<string | null>(null);
  /** Thoth's skills were offered to this window's Space, opened while it was already shared (plan Task 9). */
  const skillsOffered = useRef(false);
  /** The questions on screen in this window. */
  const asked = useRef(new Set<string>());

  useEffect(() => {
    let live = true;
    let stop: (() => void) | undefined;
    const changed = new Map<string, { pages: string[]; at: number }>();
    // The user approves this app's changes without review (ADR-0071). Their own edits are saved first, so a page they
    // are writing in counts as changed: the change then waits for review, as does one this window could not save for.
    const apply = async (id: string) => {
      if (!(await flushRef.current())) throw new Error("The user has text that is not saved yet");
      // Read after the save, which can take long: the host says whether this may still be written without review.
      const proposal = await connectedApps.proposal(id);
      if (!proposal.withoutReview) throw new Error("This change waits for the user's review now");
      const { status } = await applyProposal(vault, connectedApps, proposal);
      if (status === "conflicted") return { status };
      const { app, path } = proposal;
      await refreshRef.current([path]).catch(() => undefined);
      const at = Date.now();
      const last = changed.get(app);
      const title = stripExtension(basename(path));
      const pages = [title, ...(last && at - last.at <= REPEAT_MS ? last.pages.filter((p) => p !== title) : [])];
      changed.set(app, { pages, at });
      notifications.push({ kind: "appChanged", app, pages, open: { kind: "page", path } });
      return { status };
    };
    void connectedApps
      .onRequest((request) => {
        // Every window hears every request: answer only the ones for this window and its Private Space, or for a
        // workspace's Team memory (its root names the workspace), which this window reaches through its servers.
        const team = request.tool.startsWith("team_");
        if (request.owner !== windowId || (!team && request.root !== connection.root)) return;
        void answerRequest(vault, request, { ...(trash ? { trash } : {}), ...(connection.meaning ? { meaning: connection.meaning } : {}), team: (server) => servers.client(server), apply })
          .then((answer) => {
            // The bell counts team memories waiting for review: one more may wait now.
            if (request.tool === "team_remember") window.dispatchEvent(new Event(TEAM_MEMORY_CHANGED));
            // This window wrote the memory: the watcher's event for it is an echo and bumps nothing, so views are told here.
            if (request.tool === "memory_commit") void refreshRef.current([request.args.path]).catch(() => undefined);
            return connectedApps.answer(request.id, answer);
          })
          .catch(() => undefined);
      })
      .then((remove) => (live ? (stop = remove) : remove()));
    return () => {
      live = false;
      stop?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `trash` is bound anew each render; the connection's root names it
  }, [connectedApps, vault, connection.root, windowId, servers, notifications]);

  // ADR-0052 rule 5: "Claude Code saved 3 memories", one entry per app; its next memories within a minute join it.
  useEffect(() => {
    let live = true;
    let stop: (() => void) | undefined;
    const runs = new Map<string, { saved: number; forgot: number; pages: string[]; at: number }>();
    void connectedApps
      .onMemories((written) => {
        if (written.root !== connection.root || !notificationPrefs.get().kinds.memories) return;
        const at = Date.now();
        const last = runs.get(written.app);
        const run = last && at - last.at <= REPEAT_MS ? last : { saved: 0, forgot: 0, pages: [], at };
        if (written.action === "forgot") run.forgot++;
        else run.saved++;
        run.pages = [written.title, ...run.pages.filter((p) => p !== written.title)];
        run.at = at;
        runs.set(written.app, run);
        notifications.push({ kind: "memories", app: written.app, saved: run.saved, forgot: run.forgot, pages: run.pages });
      })
      .then((remove) => (live ? (stop = remove) : remove()));
    return () => {
      live = false;
      stop?.();
    };
  }, [connectedApps, connection.root, notifications, notificationPrefs]);

  useEffect(() => {
    let live = true;
    let stop: (() => void) | undefined;
    const shown = (s: { pending: string[]; proposers?: string[]; spaces: string[]; folders?: string[]; skillLinks?: string[]; memoryFolders?: Record<string, string> }) => {
      if (!live) return;
      setPending(s.pending);
      setMemoryFolder(s.memoryFolders?.[connection.root] ?? null);
      setMemoryFolderOf(connection.root, s.memoryFolders?.[connection.root] ?? null);
      setProposers(s.proposers ?? []);
      setShared(s.spaces);
      setFolders(s.folders ?? []);
      const questions = [
        ...s.pending.map((name) => ({ what: "read" as const, name })),
        ...(s.proposers ?? []).map((name) => ({ what: "propose" as const, name })),
        ...(s.folders ?? []).filter((root) => root === connection.root).map((root) => ({ what: "folder" as const, name: folderName(root) })),
      ];
      const before = asked.current;
      asked.current = new Set(questions.map((q) => `${q.what}:${q.name}`));
      for (const q of questions) {
        if (before.has(`${q.what}:${q.name}`)) continue;
        void tellsSystem(connectedApps, windowId, q.what === "folder" ? connection.root : undefined).then((mine) => mine && notifications.alert({ kind: "appAsks", ...q }), () => undefined);
      }
      setLinksOn((s.skillLinks ?? []).includes(connection.root));
      // Once per window: sharing does not tell the windows, so a Space shared earlier, or from another window, gets its
      // skills when its window opens; Settings writes them right after a share from here.
      if (!skillsOffered.current && s.spaces.includes(connection.root)) {
        skillsOffered.current = true;
        void offerSkills(vault, connection.root, undefined, { shared: () => connectedApps.settings().then((x) => x.spaces.includes(connection.root), () => false) })
          .then((written) => (written.length > 0 ? refreshRef.current(written) : undefined))
          .catch(() => undefined);
      }
    };
    // Who waits for which question is in the settings.
    // Unreadable settings record no folder (Tasks then leaves out only Templates), never a wait.
    const show = () => void connectedApps.settings().then(shown, () => live && setMemoryFolderOf(connection.root, null));
    void connectedApps.onPending(show).then((remove) => (live ? (stop = remove) : remove()));
    // An app may have asked before this window opened.
    show();
    return () => {
      live = false;
      stop?.();
    };
  }, [connectedApps, connection.root, vault, windowId, notifications]);

  // Meaning search (Phase 2): the memories without a vector get one in the background, when the window opens and a
  // little after a memory changes, so a recall seldom has to embed any itself. Other changes leave a waiting fill alone.
  useEffect(() => {
    const meaning = connection.meaning;
    if (!meaning || memoryFolder === null) return;
    if (changedPaths && !changedPaths.some((p) => p.startsWith(`${memoryFolder}/`))) return;
    clearTimeout(fillTimer.current);
    fillTimer.current = setTimeout(() => void meaning.status().then((on) => (on ? meaning.fill(memoryFolder) : undefined)).catch(() => undefined), FILL_DELAY_MS);
  }, [connection.meaning, memoryFolder, revision, changedPaths]);
  useEffect(() => () => clearTimeout(fillTimer.current), []);

  // With the skills linked, a skill added, renamed or removed here is linked or unlinked too.
  useEffect(() => {
    if (!linksOn) {
      linkedSkills.current = null;
      return;
    }
    let live = true;
    void listSkills(vault)
      .then((skills) => {
        const key = skills.map((s) => s.path).join("\n");
        if (!live || key === linkedSkills.current) return;
        linkedSkills.current = key;
        return connectedApps.skillLinks(connection.root).then(() => undefined);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [connectedApps, connection.root, vault, linksOn, revision]);

  // Allow or Don't allow, and "May propose changes": waiting cards (spec 5.8). The app's request waits at the host until
  // one is answered, here or in another window (the host then drops it from `pending` or `proposers` everywhere). Undo
  // after Allow takes the permission back, as Settings › Connected apps does.
  const t = useDesktopStrings().connectedApps;
  const tw = useDesktopStrings().waiting;
  async function decide(app: string, allow: boolean) {
    const s = await connectedApps.decide(app, allow);
    setPending(s.pending);
    if (!allow) return answered(`read:${app}`, tw.mayNotRead(app), tw);
    answered(`read:${app}`, tw.mayRead(app), tw, async () => {
      await connectedApps.decide(app, false);
      return { message: tw.mayNotRead(app) };
    });
  }
  async function propose(app: string, allow: boolean) {
    const s = await connectedApps.mayPropose(app, allow);
    setProposers(s.proposers);
    if (!allow) return answered(`propose:${app}`, tw.mayNotPropose(app), tw);
    answered(`propose:${app}`, tw.mayPropose(app), tw, async () => {
      await connectedApps.mayPropose(app, false);
      return { message: tw.mayNotPropose(app) };
    });
  }

  const cards = useMemo(
    (): readonly WaitingItem[] => [
      ...pending.map(
        (app): WaitingItem => ({
          kind: "permission",
          id: `read:${app}`,
          who: { app },
          title: t.prompt.title(app),
          body: [shared.length > 0 ? t.prompt.body(shared.map(folderName).join(", ")) : t.prompt.nothingShared, t.prompt.caution(app)],
          allow: () => decide(app, true),
          deny: () => decide(app, false),
        }),
      ),
      ...proposers.map(
        (app): WaitingItem => ({
          kind: "permission",
          id: `propose:${app}`,
          who: { app },
          title: t.proposePrompt.title(app),
          body: [t.proposePrompt.body, t.prompt.caution(app)],
          allow: () => propose(app, true),
          deny: () => propose(app, false),
        }),
      ),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `decide` and `propose` read only `connectedApps` and the strings
    [pending, proposers, shared, t, connectedApps],
  );
  useWaitingSource("connected-apps", cards);

  // The memory folder is typed in, so it stays a dialog, asked once nothing else waits.
  if (pending.length > 0 || proposers.length > 0 || !folders.includes(connection.root)) return null;
  return (
    <FolderPrompt
      key={connection.root}
      space={folderName(connection.root)}
      onAnswer={(folder) => connectedApps.memoryFolder(connection.root, folder).then((s) => setFolders(s.folders ?? []))}
    />
  );
}

/**
 * Asked once per Private Space, when an app first uses memory there and `Memory/` holds pages Thoth did not set up
 * (ADR-0052 rule 1). Focus starts on the other folder: agents change pages in their folder without asking.
 */
function FolderPrompt({ space, onAnswer }: { space: string; onAnswer: (folder: string) => Promise<unknown> }) {
  const t = useDesktopStrings().connectedApps.folderPrompt;
  const [folder, setFolder] = useState("Agent memory");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const answer = async (chosen: string) => {
    setFailure(null);
    let checked: string;
    try {
      checked = checkMemoryFolder(chosen);
    } catch (error) {
      setFailure(t.failed(error instanceof Error ? error.message : String(error)));
      return;
    }
    setBusy(true);
    try {
      await onAnswer(checked);
    } catch (error) {
      setFailure(t.failed(error instanceof Error ? error.message : String(error)));
      setBusy(false);
    }
  };
  return (
    <Modal title={t.title}>
      <form
        className="mcp-prompt"
        data-testid="mcp-folder-prompt"
        onSubmit={(e) => {
          e.preventDefault();
          void answer(folder);
        }}
      >
        <p>{t.body(space)}</p>
        <label htmlFor="mcp-memory-folder">{t.other}</label>
        <input id="mcp-memory-folder" className="input" value={folder} disabled={busy} data-autofocus aria-describedby="mcp-memory-folder-hint" onChange={(e) => setFolder(e.target.value)} />
        <p id="mcp-memory-folder-hint" className="muted small">
          {t.otherHint}
        </p>
        {failure && (
          <p role="alert" className="alert alert-danger">
            {failure}
          </p>
        )}
        <p className="muted small">{t.later}</p>
        <div className="modal-actions">
          <Button type="button" variant="quiet" disabled={busy} onClick={() => void answer("Memory")}>
            {t.useMemory}
          </Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {t.useOther}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
