import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "@thoth/app-ui/ui/toast.ts";
import { useSession } from "../../app/context.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { countLines, useWaitingSource, type WaitingItem } from "../shell/waiting.ts";
import { applyProposal, currentPage } from "./apply.ts";
import { folderName } from "./names.ts";
import { load, ProposalsReview, type Item } from "./ProposalsReview.tsx";

/**
 * The bell's entry for proposed changes from connected apps (ADR-0048), for this window's Private Space: how many wait
 * (pending or conflicted), kept up to date by the host's `mcp.proposals` event, and the review it opens. Each app's
 * proposals are also one waiting card (spec 5.8): Review changes opens the same review, Apply all applies each pending
 * one with compare-and-swap (a page that changed stays, conflicted, for the review), Decline declines them all.
 */
export function useProposalsEntry(): { pinned: { count: number; title: string; body: string; onOpen(): void } | null; dialog: ReactNode } {
  const { platform, connection, vault } = useSession();
  const apps = platform.connectedApps;
  const t = useDesktopStrings().connectedApps.proposals;
  const tw = useDesktopStrings().waiting;
  const [open, setOpen] = useState<Item[]>([]);
  const [reviewing, setReviewing] = useState(false);

  const refresh = useCallback(async () => (apps ? load(apps, connection.root, (path) => currentPage(vault, path)) : []), [apps, connection.root, vault]);

  useEffect(() => {
    if (!apps) return;
    let live = true;
    let stop: (() => void) | undefined;
    const show = () => void refresh().then((items) => live && setOpen(items), () => undefined);
    show();
    void apps.onProposals(show).then((remove) => (live ? (stop = remove) : remove()));
    return () => {
      live = false;
      stop?.();
    };
  }, [apps, refresh]);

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
                let applied = 0;
                let conflicted = 0;
                // One by one, each checked on its own: a page that changed becomes conflicted and the rest go on.
                for (const item of pending) {
                  const outcome = await applyProposal(vault, apps, item.proposal);
                  if (outcome.status === "applied") applied++;
                  else conflicted++;
                }
                const said = conflicted > 0 ? `${tw.applied(applied)} ${tw.conflicted(conflicted)}` : tw.applied(applied);
                toast(said, { kind: "success", id: `waiting:proposals:${app}` });
              }
            : undefined,
        // Each Decline is confirmed by the host; one it refused stays, and the card with it.
        decline: async () => {
          for (const item of group) await apps.settle(item.proposal.id, "declined");
          toast(tw.declined(app), { kind: "success", id: `waiting:proposals:${app}` });
        },
      };
    });
  }, [apps, open, connection.root, vault, tw]);
  useWaitingSource("proposals", cards);

  if (!apps) return { pinned: null, dialog: null };
  const count = open.length;
  return {
    pinned: count > 0 ? { count, title: t.entry(count), body: t.entryBody, onOpen: () => setReviewing(true) } : null,
    dialog: reviewing ? <ProposalsReview connectedApps={apps} onClose={() => setReviewing(false)} /> : null,
  };
}
