import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { basename, stripExtension } from "@thoth/domain";
import { REPEAT_MS } from "@thoth/app-ui/notifications/core.ts";
import { useSession } from "../../app/context.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { answered, countLines, declineLater, undoChanges, useWaitingSource, type WaitingItem } from "../shell/waiting.ts";
import { tellsSystem } from "./alerts.ts";
import { applyProposal, currentPage } from "./apply.ts";
import type { AppliedEdit } from "./undo.ts";
import { folderName } from "./names.ts";
import { load, ProposalsReview, type Item } from "./ProposalsReview.tsx";

/**
 * Proposed changes from connected apps (ADR-0048), for this window's Private Space: those that wait (pending or
 * conflicted), kept up to date by the host's `mcp.proposals` event, and the review. Each app's proposals are one waiting
 * item (spec 5.8), on the card and under the bell: Review changes opens the review, Apply all applies each pending
 * one with compare-and-swap (a page that changed stays, conflicted, for the review), Decline declines them all. Each
 * answer's toast has Undo: after Apply all it takes the added lines back by text, after Decline the card comes back.
 * New ones get a system notification, once a minute at most while the app's earlier ones still wait.
 */
export function useProposalsEntry(): ReactNode {
  const { platform, connection, vault, flushAll, refresh: refreshViews, notifications, windowId } = useSession();
  const apps = platform.connectedApps;
  const tw = useDesktopStrings().waiting;
  const [open, setOpen] = useState<Item[]>([]);
  const [reviewing, setReviewing] = useState(false);
  /** The proposals this window has seen; null until it first looked. */
  const seen = useRef<Set<string> | null>(null);
  /** When each app's proposals were last told outside the window. */
  const told = useRef(new Map<string, number>());

  const refresh = useCallback(async () => (apps ? load(apps, connection.root, (path) => currentPage(vault, path)) : []), [apps, connection.root, vault]);

  useEffect(() => {
    if (!apps) return;
    let live = true;
    let stop: (() => void) | undefined;
    const tell = async (fresh: Item[], waiting: Item[]) => {
      if (!(await tellsSystem(apps, windowId, connection.root))) return;
      for (const app of new Set(fresh.map((i) => i.proposal.app))) {
        const of = (items: Item[]) => items.filter((i) => i.proposal.app === app);
        const earlier = of(waiting).length > of(fresh).length;
        if (earlier && Date.now() - (told.current.get(app) ?? 0) <= REPEAT_MS) continue;
        if (notifications.alert({ kind: "appProposes", app, pages: of(fresh).map((i) => stripExtension(basename(i.proposal.path))) })) told.current.set(app, Date.now());
      }
    };
    const show = () =>
      void refresh().then((items) => {
        if (!live) return;
        setOpen(items);
        const fresh = seen.current ? items.filter((i) => !seen.current!.has(i.proposal.id)) : [];
        seen.current = new Set([...(seen.current ?? []), ...items.map((i) => i.proposal.id)]);
        if (fresh.length > 0) void tell(fresh, items).catch(() => undefined);
      }, () => undefined);
    show();
    void apps.onProposals(show).then((remove) => (live ? (stop = remove) : remove()));
    return () => {
      live = false;
      stop?.();
    };
  }, [apps, refresh, connection.root, windowId, notifications]);

  const cards = useMemo((): readonly WaitingItem[] => {
    if (!apps) return [];
    // Not Map.groupBy: older WebKit views (Linux) lack it.
    const byApp = new Map<string, Item[]>();
    for (const item of open) byApp.set(item.proposal.app, [...(byApp.get(item.proposal.app) ?? []), item]);
    return [...byApp].map(([app, group]): WaitingItem => {
      const pending = group.filter((i) => i.proposal.status === "pending");
      return {
        kind: "changes",
        id: `proposals:${app}`,
        who: { app },
        title: tw.proposes(app),
        files: group.map((i) => ({ path: i.proposal.path, ...countLines(i.proposal.before, i.proposal.after) })),
        space: { key: connection.root, name: folderName(connection.root) },
        review: () => setReviewing(true),
        applyAll:
          pending.length > 0
            ? async () => {
                const edits: AppliedEdit[] = [];
                let conflicted = 0;
                // One by one, each checked on its own: a page that changed becomes conflicted and the rest go on.
                for (const item of pending) {
                  const outcome = await applyProposal(vault, apps, item.proposal);
                  if (outcome.status === "applied") edits.push(outcome.edit);
                  else conflicted++;
                }
                // This window's own write is an echo the watcher keeps quiet about: an open page is told here.
                if (edits.length > 0) await refreshViews(edits.map((e) => e.path)).catch(() => undefined);
                const said = conflicted > 0 ? `${tw.applied(edits.length)} ${tw.conflicted(conflicted)}` : tw.applied(edits.length);
                answered(`proposals:${app}`, said, tw, edits.length > 0 ? undoChanges({ vault, flushAll, refresh: refreshViews }, edits, tw) : undefined);
              }
            : undefined,
        // Each Decline is confirmed by the host; one it refused stays, and the card with it.
        decline: () =>
          declineLater(`proposals:${app}`, tw.declined(app), tw, async () => {
            for (const item of group) await apps.settle(item.proposal.id, "declined");
          }),
      };
    });
  }, [apps, open, connection.root, vault, tw, flushAll, refreshViews]);
  useWaitingSource("proposals", cards);

  return apps && reviewing ? <ProposalsReview connectedApps={apps} onClose={() => setReviewing(false)} /> : null;
}
