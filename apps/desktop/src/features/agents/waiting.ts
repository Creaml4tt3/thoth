/**
 * The assistant's run that finished with changes becomes a waiting card (spec 5.8): Review opens its session tab,
 * where the ticks are kept (the service's `approved`); Apply all applies every change that can be; Decline discards
 * them. Thoth's own request, so the card shows Thoth's face.
 */
import { useMemo, useSyncExternalStore } from "react";
import type { ProposedChange } from "@thoth/agent-core";
import { toast } from "@thoth/app-ui/ui/toast.ts";
import { useSession } from "../../app/context.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { folderName } from "../connected-apps/names.ts";
import { countLines, useWaitingSource, type WaitingFile, type WaitingItem } from "../shell/waiting.ts";

const NONE: readonly WaitingItem[] = [];
const noSubscribe = () => () => undefined;

const fileOf = (change: ProposedChange): WaitingFile => ({ path: change.path, ...(change.page ? countLines(change.before, change.after) : {}) });

export function useRunWaiting(): void {
  const { agents, connection, openAgentRun } = useSession();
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
                toast(t.applied((after.results ?? []).filter((r) => r.result === "applied").length), { kind: "success", id: `waiting:run:${record.id}` });
              }
            : undefined,
        decline: async () => {
          await agents.discard();
          const after = agents.getState();
          if (after.phase === "review" && after.error) throw new Error(after.error);
          toast(t.declined(record.provider.name), { kind: "success", id: `waiting:run:${record.id}` });
        },
      },
    ];
  }, [agents, record, changes, connection.root, openAgentRun, t, tn]);
  useWaitingSource("agents", items);
}
