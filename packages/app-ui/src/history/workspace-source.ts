/**
 * A workspace page's History (ADR-0059, spec §3): the server's revisions, 50 at a time, named by member; one revision's
 * Markdown; and Restore as an ordinary `PUT` with `If-Match` through the page session, so a newer revision is a 412.
 */
import { pageKindOf } from "@thoth/workspace-protocol";
import type { WorkspaceClient } from "@thoth/workspace-client";
import type { PageSession } from "../editor/page-session.ts";
import type { Strings } from "../strings/en.ts";
import type { HistoryEntry, HistorySource } from "./model.ts";

/** Revisions per request; "Show older" asks for the next. */
const PAGE_SIZE = 50;

export interface WorkspaceHistoryDeps {
  client: WorkspaceClient;
  workspace: string;
  page: string;
  session: PageSession;
  /** A member's name from what the client already holds (`directory.memberName`). */
  nameOf(id: string): string | null;
  /** The signed-in account: its revisions say "You". */
  me: string | undefined;
  /** `limits.revisionRetentionDays` of the server, if it has one. */
  retentionDays?: number;
  strings: Strings["history"];
}

export function workspaceHistorySource(deps: WorkspaceHistoryDeps): HistorySource {
  const { client, workspace, page, strings: t } = deps;
  let members: Promise<Map<string, string>> | null = null;
  const name = async (id: string): Promise<string> => {
    if (id === deps.me) return t.by.you;
    const known = deps.nameOf(id);
    if (known) return known;
    members ??= client.listMembers(workspace).then(
      (list) => new Map(list.map((m) => [m.userId, m.displayName])),
      () => new Map(),
    );
    return (await members).get(id) ?? t.by.formerMember;
  };
  return {
    async list(cursor) {
      const list = await client.listPageRevisions(workspace, page, { limit: PAGE_SIZE, ...(cursor === undefined ? {} : { cursor }) });
      const entries: HistoryEntry[] = await Promise.all(
        list.items.map(async (r, i) => ({ id: r.id, at: Date.parse(r.createdAt), label: r.authorId === null ? t.by.formerMember : await name(r.authorId), size: r.size, hash: r.contentHash, current: cursor === undefined && i === 0 })),
      );
      return { entries, next: list.nextCursor, ...(deps.retentionDays === undefined ? {} : { retentionDays: deps.retentionDays }) };
    },
    read: async (id) => (await client.getPage(workspace, page, { revision: id })).markdown,
    async restore(entry, text) {
      // The server derives the kind from the text: a version of the other kind would turn a page into a folder.
      const was = pageKindOf(text);
      const now = pageKindOf(deps.session.known() ?? "");
      if (was && now && was !== now) return { refused: was === "folder" ? t.wasFolder : t.wasPage };
      return deps.session.restore(text, { kind: "restore", from: 0, at: entry.at });
    },
  };
}
