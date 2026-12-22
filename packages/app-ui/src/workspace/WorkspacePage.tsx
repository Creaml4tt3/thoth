import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Role } from "@thoth/workspace-protocol";
import { PageFrame, type PageFrameProps } from "../editor/PageFrame.tsx";
import { useStrings } from "../strings/index.ts";
import { Notice } from "../ui/Notice.tsx";
import { workspaceCanDownload } from "../download/DownloadButton.tsx";
import { presenceKey, workspaceKey, type ServerDirectory, type WorkspacePageRef } from "./directory.ts";
import { workspacePageStore } from "./workspace-store.ts";
import { workspacePageMedia } from "./workspace-media.ts";
import { NO_TITLES, linkTitles, titledBy, workspaceLinkLookup, workspaceLinkSuggester, type LinkTitles } from "./workspace-links.ts";
import { requestRevealWorkspacePage } from "./WorkspaceTree.tsx";
import { workspaceConnectionsSource } from "./workspace-connections.ts";
import { Connections } from "../connections/Connections.tsx";
import { usePageHost } from "../editor/host.ts";
import type { OpenOptions } from "../tabs/model.ts";
import { workspaceHistorySource } from "../history/workspace-source.ts";
import type { PageSession } from "../editor/page-session.ts";

export interface WorkspacePageProps {
  directory: ServerDirectory;
  target: WorkspacePageRef;
  /** Remembers the editor mode per server: usually the server's address. */
  modeSpace: string;
  openPage(ref: WorkspacePageRef, options?: OpenOptions): void;
  /** Shown instead of the page when the server is signed out before the page ever loaded. */
  signedOutNotice: ReactNode;
  /** Shown under a save error while signed out (for example a Sign in button). */
  signedOutAction?: ReactNode;
  /** Shown when the server is not known at all (removed). */
  goneNotice: ReactNode;
  onConflict?: PageFrameProps["onConflict"];
  onSaved?: PageFrameProps["onSaved"];
  /** Once per page, when it loads. */
  onOpened?(): void;
  /** Extra controls in the breadcrumb bar. */
  actions?: ReactNode;
}

/**
 * A page of a workspace on a server, in the same Blocks/Plain editor as a
 * Private Space page. Links name pages and folders by ID (`[[thoth:page/<id>|Title]]`, no title for a page that may be
 * limited to teams, ADR-0049) and resolve against
 * the workspace's tree; `[[` and `@` offer its pages and folders, and `@` its members. Path and title links do not
 * resolve here. Under the page, Connections (ADR-0050) lists its links, backlinks and unlinked mentions.
 */
export function WorkspacePage({ directory, target, modeSpace, openPage, signedOutNotice, signedOutAction, goneNotice, onConflict, onSaved, onOpened, actions }: WorkspacePageProps) {
  const strings = useStrings();
  const t = strings.workspace;
  const state = useSyncExternalStore(directory.subscribe, directory.getState);
  const entry = state.servers.find((s) => s.info.id === target.server);
  const workspace = entry?.workspaces?.find((w) => w.id === target.workspace);
  const key = workspaceKey(target.server, target.workspace);
  const tree = state.trees[key];
  const node = tree?.nodes.find((n) => n.id === target.page);
  const signedOut = entry?.info.auth === "signed-out";

  // Poll this workspace's change feed while its page is open, even if the sidebar collapsed it.
  useEffect(() => {
    if (!signedOut) directory.expand(target.server, target.workspace);
  }, [directory, target.server, target.workspace, signedOut]);

  // ADR-0041: while the page is shown, the server hears that it is open (presence) and its changes stream in where possible.
  useEffect(() => directory.openPage({ server: target.server, workspace: target.workspace, page: target.page }), [directory, target.server, target.workspace, target.page]);
  const here = state.presence[presenceKey(target)] ?? [];
  const me = entry?.info.account?.id;
  // "Edited … by …" (the line under the title): a member's name; the list is read again as members change.
  const nameOf = useCallback((id: string) => directory.memberName(target.server, target.workspace, id), [directory, target.server, target.workspace, workspace?.members]);
  const changeNotice = useMemo(
    // A change by this account (another window, a rename from the sidebar) is not news: no notice.
    () => ({ text: (by: string | null) => (by !== null && by === me ? null : t.changedBy(by === null ? null : directory.memberName(target.server, target.workspace, by))), dismiss: t.dismissChange }),
    [t, directory, target.server, target.workspace, me],
  );

  // Kept once known: a sign-out mid-edit must not unmount the editor and lose what is on screen.
  const known = useRef<{ role: Role; name: string } | null>(null);
  if (workspace) known.current = { role: workspace.role, name: workspace.name };
  const role = known.current?.role;
  const store = useMemo(
    () => (role ? workspacePageStore({ client: directory.client(target.server), workspace: target.workspace, page: target.page, role, onSaved: (page) => directory.notePageSaved(target.server, page) }) : null),
    [directory, target.server, target.workspace, target.page, role],
  );
  // Images (ADR-0028): attachments through the authorised download; editors upload new ones.
  const media = useMemo(() => workspacePageMedia(directory.client(target.server), target.workspace, { canWrite: role !== undefined && role !== "viewer" }), [directory, target.server, target.workspace, role]);
  const onWritten = useCallback(() => undefined, []);
  // Links resolve against the tree this client already holds; the editor re-reads them whenever the tree changes.
  const nodes = tree?.nodes;
  const kinds = tree?.kinds;
  const members = workspace?.members ?? null;
  // Which links may carry the target's title (ADR-0049): none until known. Read again whenever the tree changes,
  // since a change to who sees what makes the client read the tree again. An answer holds only for the tree it was
  // asked for: an older one could title a page limited just now, so no titles until the new answer arrives.
  const teamsCap = state.capabilities[target.server]?.includes("teams");
  const [titles, setTitles] = useState<{ for: string; nodes: typeof nodes; titles: LinkTitles }>({ for: "", nodes: undefined, titles: NO_TITLES });
  const titlesFor = `${key}\n${role ?? ""}\n${me ?? ""}\n${teamsCap ?? ""}`;
  useEffect(() => {
    if (!role) return;
    let live = true;
    void linkTitles({ client: directory.client(target.server), workspace: target.workspace, role, me, teams: teamsCap }).then((t) => live && setTitles({ for: titlesFor, nodes, titles: t }));
    return () => void (live = false);
  }, [directory, target.server, target.workspace, role, me, teamsCap, titlesFor, nodes]);
  const linkTitlesNow = titles.for === titlesFor && titles.nodes === nodes ? titles.titles : NO_TITLES;
  const loadLinks = useCallback(async () => {
    const all = nodes ?? [];
    const source = { nodes: all, isFolder: (id: string) => kinds?.[id]?.folder === true, page: target.page, members, titled: titledBy(linkTitlesNow, all) };
    return { lookup: workspaceLinkLookup(source), suggester: workspaceLinkSuggester(source) };
  }, [nodes, kinds, members, target.page, linkTitlesNow]);
  const openLink = useCallback((page: string, options?: OpenOptions) => openPage({ ...target, page }, options), [openPage, target]);
  const openFolder = useCallback((page: string) => requestRevealWorkspacePage({ ...target, page }), [target]);
  const openCopy = useCallback((page: string) => openPage({ ...target, page }), [openPage, target]);

  const host = usePageHost();
  const searchCap = state.capabilities[target.server]?.includes("search") === true;
  const connections = useMemo(
    () =>
      workspaceConnectionsSource({
        client: directory.client(target.server),
        workspace: target.workspace,
        page: target.page,
        title: node?.title || t.pageFallback,
        nodes: nodes ?? [],
        canSearch: searchCap,
        canWrite: role !== undefined && role !== "viewer",
        tick: nodes,
        open: (page, options) => openPage({ ...target, page }, options),
        ...(host.flushAll ? { flushAll: host.flushAll } : {}),
      }),
    [directory, target, node?.title, t.pageFallback, nodes, searchCap, role, openPage, host.flushAll],
  );

  // History (ADR-0059): the server's revisions; viewers read them, writers restore one as a new revision.
  const retentionDays = state.limits[target.server]?.["revisionRetentionDays"];
  const history = useMemo(
    () =>
      role
        ? {
            source: (session: PageSession) =>
              workspaceHistorySource({
                client: directory.client(target.server),
                workspace: target.workspace,
                page: target.page,
                session,
                nameOf: (id) => directory.memberName(target.server, target.workspace, id),
                me,
                ...(retentionDays === undefined ? {} : { retentionDays }),
                strings: strings.history,
              }),
            title: node?.title ?? t.pageFallback,
            canRestore: role !== "viewer",
          }
        : undefined,
    [role, directory, target.server, target.workspace, target.page, me, retentionDays, strings.history, node?.title, t.pageFallback],
  );

  const opened = useRef(onOpened);
  opened.current = onOpened;
  const ready = store !== null;
  useEffect(() => {
    if (ready) opened.current?.();
  }, [ready, target.page]);

  if (!entry) return <>{goneNotice}</>;
  if (signedOut && !store) return <>{signedOutNotice}</>;
  // ADR-0024: signed in, the list loaded, and this workspace is not in it: the user left or was removed.
  if (!signedOut && entry.workspaces !== null && !workspace) return <Notice title={t.noAccessTitle} detail={t.noAccessDetail} />;
  if (!store || !known.current) {
    return entry.error ? <Notice title={t.couldNotLoad} detail={entry.error} /> : <Notice title={t.loading} detail="" />;
  }
  const name = known.current.name;
  const title = node?.title ?? t.pageFallback;
  return (
    <PageFrame
      key={`${key}\n${target.page}`}
      label={title}
      store={store}
      media={media}
      {...(workspaceCanDownload(state, target) ? { exportTarget: { kind: "workspace" as const, server: target.server, workspace: target.workspace, page: target.page } } : {})}
      modeKey={{ space: `${modeSpace}\n${target.workspace}`, page: target.page }}
      crumbs={{ badge: <span className="badge badge-workspace">{t.badge(name)}</span>, parts: [title] }}
      checkTick={tree?.ticks[target.page] ?? 0}
      onWritten={onWritten}
      loadLinks={loadLinks}
      linkTick={0}
      openLink={openLink}
      openFolder={openFolder}
      openCopy={openCopy}
      readOnlyNote={t.readOnly(name)}
      missing={{ title: t.missingTitle, detail: t.missingDetail }}
      footer={<Connections source={connections} />}
      errorAction={signedOut ? signedOutAction : undefined}
      actions={
        <>
          {here.length > 0 && (
            <span className="presence" role="status" aria-label={t.presenceLabel}>
              <span className="presence-faces" aria-hidden="true">
                {here.slice(0, 3).map((p) => (
                  <span key={p.userId} className="presence-face" title={p.displayName}>
                    {[...p.displayName.trim()][0]?.toUpperCase() ?? "?"}
                  </span>
                ))}
              </span>
              <span className="presence-text">{t.presence(here.map((p) => p.displayName))}</span>
            </span>
          )}
          {actions}
        </>
      }
      {...(history ? { history } : {})}
      changeNotice={changeNotice}
      nameOf={nameOf}
      {...(onConflict ? { onConflict } : {})}
      {...(onSaved ? { onSaved } : {})}
    />
  );
}
