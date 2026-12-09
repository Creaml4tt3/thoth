/**
 * The assistant's run that finished with changes becomes a waiting card (spec 5.8): Review opens its session tab,
 * where the ticks are kept (the service's `approved`); Apply all applies every change that can be; Decline discards
 * them. Thoth's own request, so the card shows Thoth's face. Undo on the toast takes the applied pages back by text, or
 * brings the card back after Decline (the run is discarded only once Undo can no longer run).
 */
import { useMemo, useSyncExternalStore } from "react";
import type { ProposedChange } from "@thoth/agent-core";
import { useSession } from "../../app/context.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { folderName } from "../connected-apps/names.ts";
import type { AppliedEdit } from "../connected-apps/undo.ts";
import { answered, countLines, declineLater, undoChanges, useWaitingSource, type WaitingFile, type WaitingItem } from "../shell/waiting.ts";

const NONE: readonly WaitingItem[] = [];
const noSubscribe = () => () => undefined;

const fileOf = (change: ProposedChange): WaitingFile => ({ path: change.path, ...(change.page ? countLines(change.before, change.after) : {}) });

/** What an applied change did to a page, for Undo; null for a file that is not a page (its bytes are not kept). */
const editOf = (change: ProposedChange): AppliedEdit | null =>
  change.page ? { path: change.path, before: change.change === "added" ? null : (change.before ?? null), after: change.change === "deleted" ? null : (change.after ?? null) } : null;

export function useRunWaiting(): void {
  const { agents, connection, openAgentRun, vault, flushAll, refresh } = useSession();
  const t = useDesktopStrings().waiting;
  const tn = useDesktopStrings().notifications.kind;
  const state = useSyncExternalStore(agents?.subscribe ?? noSubscribe, () => agents?.getState() ?? null);
  const record = state?.record ?? null;
  const changes = state?.phase === "review" ? state.changes : null;
  const items = useMemo((): readonly WaitingItem[] => {
    if (!agents || !record || !changes || changes.length === 0) return NONE;
    const applicable = changes.filter((c) => c.problem === undefined).map((c) => c.path);
    return [
      {
        kind: "changes",
        id: `run:${record.id}`,
        runId: record.id,
        who: { thoth: true },
        // Not the task: the person's own words show only in the sidebar's Assistant section (notifications.test.tsx).
        title: tn.agentReview,
        meta: record.provider.name,
        files: changes.map(fileOf),
        space: { key: connection.root, name: folderName(connection.root) },
        review: () => openAgentRun(record.id),
        applyAll:
          applicable.length > 0
            ? async () => {
                agents.setApproved(applicable);
                await agents.apply();
                const after = agents.getState();
                if (after.error) throw new Error(after.error);
                const applied = new Set((after.results ?? []).filter((r) => r.result === "applied").map((r) => r.path));
                const done = changes.filter((c) => applied.has(c.path));
                const edits = done.map(editOf).filter((e): e is AppliedEdit => e !== null);
                const undo = edits.length > 0 ? undoChanges({ vault, flushAll, refresh }, edits, t, done.length - edits.length) : undefined;
                answered(`run:${record.id}`, t.applied(applied.size), t, undo);
              }
            : undefined,
        decline: () =>
          declineLater(`run:${record.id}`, t.declined(record.provider.name), t, async () => {
            // Answered meanwhile in its session tab: nothing left to discard.
            const now = agents.getState();
            if (now.phase !== "review" || now.record?.id !== record.id) return;
            await agents.discard();
            const after = agents.getState();
            if (after.phase === "review" && after.error) throw new Error(after.error);
          }),
      },
    ];
  }, [agents, record, changes, connection.root, openAgentRun, t, tn, vault, flushAll, refresh]);
  useWaitingSource("agents", items);
}
