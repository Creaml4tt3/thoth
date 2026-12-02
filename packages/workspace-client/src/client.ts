/**
 * Typed client for the Thoth workspace protocol (docs/protocol/README.md).
 *
 * It owns no transport: every request goes through an injected `send`, so the
 * desktop app routes it through the Rust host (which adds credentials) and the
 * web client (Phase 2c) through `fetch`. Responses are validated with the
 * protocol schemas; errors become `ProblemError` (or `RevisionConflict`,
 * `QuotaExceeded`).
 */
import type { z } from "zod";
import { newStableId } from "@thoth/domain";
import {
  type FeedbackRequest,
  API_BASE_PATH,
  AttachmentResourceSchema,
  CapabilitiesSchema,
  ChangesResponseSchema,
  MeSchema,
  PageResourceSchema,
  SearchResponseSchema,
  ShareLinkCreatedSchema,
  ShareLinkListSchema,
  InviteAcceptedSchema,
  PageVisibilitySchema,
  TeamListSchema,
  TeamPageListSchema,
  LimitedPageListSchema,
  TeamMemoryProposalListSchema,
  TeamMemoryProposalSchema,
  TeamMemoryProposalTextSchema,
  TeamMemorySettingsSchema,
  TrashListSchema,
  TrashRestoredSchema,
  TeamSchema,
  InviteLinkCreatedSchema,
  InviteLinkListSchema,
  MemberListSchema,
  MemberSchema,
  PresenceListSchema,
  RevisionListSchema,
  TransferResourceSchema,
  TreeNodeSchema,
  TreePageSchema,
  DeletedWorkspaceListSchema,
  WorkspaceListSchema,
  WorkspaceSchema,
  formatEtag,
  type AttachmentResource,
  type Capabilities,
  type ChangesResponse,
  type Me,
  type PageMove,
  type PageResource,
  type PageWrite,
  type SearchRequest,
  type SearchResponse,
  type ShareExpiry,
  type InviteAccepted,
  type PageVisibility,
  type Team,
  type TeamPageList,
  type LimitedPageList,
  type TeamMemoryPropose,
  type TeamMemoryProposal,
  type TeamMemoryProposalText,
  type TeamMemorySettings,
  type TeamMemoryStatus,
  type TrashItem,
  type InviteLink,
  type InviteLinkCreateRequest,
  type InviteLinkCreated,
  type Member,
  type PresenceEntry,
  type RevisionList,
  type Role,
  type ShareLink,
  type ShareLinkCreated,
  type TransferCommitRequest,
  type TransferCreateRequest,
  type TransferResource,
  type TreeNode,
  type DeletedWorkspace,
  type Workspace,
  type WorkspaceCreateRequest,
} from "@thoth/workspace-protocol";
import { ProtocolError, problemFromResponse } from "./errors.ts";

export interface SendRequest {
  method: "GET" | "POST" | "PUT" | "DELETE";
  /** Full path including `/api/v1`, no query string. */
  path: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: Uint8Array;
  /** The response is binary (an attachment): a successful body comes as `bytes`. */
  binary?: boolean;
}

export interface SendResponse {
  status: number;
  /** Lower-case header names. */
  headers: Record<string, string>;
  body: string;
  /** With `binary`, a successful response's body. */
  bytes?: Uint8Array;
}

export type Send = (request: SendRequest) => Promise<SendResponse>;

export interface WholeTree {
  nodes: TreeNode[];
  /** Follow `listChanges` from here to stay current. */
  changeCursor: string;
}

export interface WorkspaceClientOptions {
  /** Stable-id factory for new pages; UUIDv7 by default. */
  newPageId?: () => string;
  /** Safety stop for paginated reads that never end. */
  maxPages?: number;
}

const encoder = new TextEncoder();
const JSON_HEADERS = { "content-type": "application/json" };

const seg = (value: string): string => encodeURIComponent(value);

export class WorkspaceClient {
  private readonly send: Send;
  private readonly newPageId: () => string;
  private readonly maxPages: number;

  constructor(send: Send, options: WorkspaceClientOptions = {}) {
    this.send = send;
    this.newPageId = options.newPageId ?? (() => newStableId());
    this.maxPages = options.maxPages ?? 1000;
  }

  private async request<S extends z.ZodType>(schema: S | null, init: SendRequest & { ok?: readonly number[] }): Promise<{ data: z.infer<S>; response: SendResponse }> {
    const { ok = [200], ...request } = init;
    const response = await this.send({ ...request, path: `${API_BASE_PATH}${request.path}` });
    if (!ok.includes(response.status)) throw problemFromResponse(response.status, response.body);
    if (schema === null) return { data: undefined as z.infer<S>, response };
    let json: unknown;
    try {
      json = JSON.parse(response.body);
    } catch {
      throw new ProtocolError(`The server sent a response that is not JSON (HTTP ${response.status}).`, response.status);
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new ProtocolError(`The server sent a response this app does not understand (${init.method} ${init.path}).`, response.status);
    return { data: parsed.data as z.infer<S>, response };
  }

  async getCapabilities(): Promise<Capabilities> {
    return (await this.request(CapabilitiesSchema, { method: "GET", path: "/capabilities" })).data;
  }

  /** ADR-0033: a problem, an idea or a question for the server's operator. No sign-in needed; 204 when received. */
  async sendFeedback(input: FeedbackRequest): Promise<void> {
    await this.request(null, { method: "POST", path: "/feedback", headers: JSON_HEADERS, body: encoder.encode(JSON.stringify(input)), ok: [204] });
  }

  async getMe(): Promise<Me> {
    return (await this.request(MeSchema, { method: "GET", path: "/me" })).data;
  }

  /** Every workspace the principal belongs to (follows pagination). */
  async listWorkspaces(): Promise<Workspace[]> {
    const out: Workspace[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < this.maxPages; i++) {
      const query: Record<string, string> = cursor === null ? {} : { cursor };
      const { data } = await this.request(WorkspaceListSchema, { method: "GET", path: "/workspaces", query });
      out.push(...data.items);
      if (data.nextCursor === null) return out;
      cursor = data.nextCursor;
    }
    throw new ProtocolError("The server's workspace list never ended.", 200);
  }

  /** Every tree node of a workspace, plus the baseline change cursor of the traversal. */
  async getTree(workspaceId: string): Promise<WholeTree> {
    const nodes: TreeNode[] = [];
    let cursor: string | null = null;
    let changeCursor: string | undefined;
    for (let i = 0; i < this.maxPages; i++) {
      const query: Record<string, string> = cursor === null ? {} : { cursor };
      const { data } = await this.request(TreePageSchema, { method: "GET", path: `/workspaces/${seg(workspaceId)}/tree`, query });
      nodes.push(...data.items);
      changeCursor ??= data.changeCursor;
      if (data.nextCursor === null) return { nodes, changeCursor };
      cursor = data.nextCursor;
    }
    throw new ProtocolError("The server's page tree never ended.", 200);
  }

  async getPage(workspaceId: string, pageId: string, options: { revision?: string } = {}): Promise<PageResource> {
    const query: Record<string, string> = options.revision === undefined ? {} : { revision: options.revision };
    return (await this.request(PageResourceSchema, { method: "GET", path: `/workspaces/${seg(workspaceId)}/pages/${seg(pageId)}`, query })).data;
  }

  /**
   * Conditional write. `expected` is the revision id the edit was based on (`If-Match`), or `null` to create
   * (`If-None-Match: *`). A stale write throws `RevisionConflict` and writes nothing.
   */
  async putPage(workspaceId: string, pageId: string, write: PageWrite, expected: string | null, options: { idempotencyKey?: string } = {}): Promise<PageResource> {
    const headers: Record<string, string> = { ...JSON_HEADERS, ...(expected === null ? { "if-none-match": "*" } : { "if-match": formatEtag(expected) }) };
    if (options.idempotencyKey !== undefined) headers["idempotency-key"] = options.idempotencyKey;
    const { data } = await this.request(PageResourceSchema, {
      method: "PUT",
      path: `/workspaces/${seg(workspaceId)}/pages/${seg(pageId)}`,
      headers,
      body: encoder.encode(JSON.stringify(write)),
      ok: expected === null ? [201, 200] : [200],
    });
    return data;
  }

  /** Creates a page with a fresh UUIDv7 id. */
  createPage(workspaceId: string, write: PageWrite, options: { idempotencyKey?: string } = {}): Promise<PageResource> {
    return this.putPage(workspaceId, this.newPageId(), write, null, options);
  }

  /**
   * Moves or reorders a page without a new revision (capability `page-order`). `expected` is the page's current
   * revision id (`If-Match`); a stale one throws `RevisionConflict`. Returns the page's tree node after the move.
   */
  async movePage(workspaceId: string, pageId: string, move: PageMove, expected: string, options: { idempotencyKey?: string } = {}): Promise<TreeNode> {
    const headers: Record<string, string> = { ...JSON_HEADERS, "if-match": formatEtag(expected) };
    if (options.idempotencyKey !== undefined) headers["idempotency-key"] = options.idempotencyKey;
    const { data } = await this.request(TreeNodeSchema, {
      method: "POST",
      path: `/workspaces/${seg(workspaceId)}/pages/${seg(pageId)}/move`,
      headers,
      body: encoder.encode(JSON.stringify(move)),
    });
    return data;
  }

  async deletePage(workspaceId: string, pageId: string, expected: string): Promise<void> {
    await this.request(null, { method: "DELETE", path: `/workspaces/${seg(workspaceId)}/pages/${seg(pageId)}`, headers: { "if-match": formatEtag(expected) }, ok: [204] });
  }

  /** One page of a page's revisions, newest first (ADR-0059: the History of a workspace page). */
  async listPageRevisions(workspaceId: string, pageId: string, options: { cursor?: string; limit?: number } = {}): Promise<RevisionList> {
    const query: Record<string, string> = {};
    if (options.cursor !== undefined) query["cursor"] = options.cursor;
    if (options.limit !== undefined) query["limit"] = String(options.limit);
    return (await this.request(RevisionListSchema, { method: "GET", path: `/workspaces/${seg(workspaceId)}/pages/${seg(pageId)}/revisions`, query })).data;
  }

  /** One page of the change feed after `cursor` (from the start of retained history when omitted). */
  async listChanges(workspaceId: string, cursor?: string, options: { limit?: number } = {}): Promise<ChangesResponse> {
    const query: Record<string, string> = {};
    if (cursor !== undefined) query["cursor"] = cursor;
    if (options.limit !== undefined) query["limit"] = String(options.limit);
    return (await this.request(ChangesResponseSchema, { method: "GET", path: `/workspaces/${seg(workspaceId)}/changes`, query })).data;
  }

  /** Capability `presence` (ADR-0041): the caller has this page open; the answer is who else has. */
  async heartbeatPresence(workspaceId: string, pageId: string): Promise<PresenceEntry[]> {
    return (await this.request(PresenceListSchema, { method: "PUT", path: `/workspaces/${seg(workspaceId)}/pages/${seg(pageId)}/presence` })).data.items;
  }

  async leavePresence(workspaceId: string, pageId: string): Promise<void> {
    await this.request(null, { method: "DELETE", path: `/workspaces/${seg(workspaceId)}/pages/${seg(pageId)}/presence`, ok: [204] });
  }

  async search(workspaceId: string, request: SearchRequest): Promise<SearchResponse> {
    return (await this.request(SearchResponseSchema, { method: "POST", path: `/workspaces/${seg(workspaceId)}/search`, headers: JSON_HEADERS, body: encoder.encode(JSON.stringify(request)) })).data;
  }

  /**
   * Uploads attachment bytes (capability `attachments`). With an `idempotencyKey`, a retry after a lost
   * response replays the first upload instead of storing a second attachment.
   */
  async uploadAttachment(workspaceId: string, bytes: Uint8Array, mimeType: string, options: { fileName?: string; idempotencyKey?: string } = {}): Promise<AttachmentResource> {
    const headers: Record<string, string> = { "content-type": mimeType };
    if (options.idempotencyKey !== undefined) headers["idempotency-key"] = options.idempotencyKey;
    const query: Record<string, string> = options.fileName === undefined ? {} : { fileName: options.fileName };
    return (await this.request(AttachmentResourceSchema, { method: "POST", path: `/workspaces/${seg(workspaceId)}/attachments`, query, headers, body: bytes, ok: [201] })).data;
  }

  /**
   * An attachment's bytes and stored MIME type (capability `attachments`), through the authorised download. Images in
   * workspace pages are shown from these (ADR-0028).
   */
  async getAttachment(workspaceId: string, attachmentId: string): Promise<{ bytes: Uint8Array; mimeType: string }> {
    const response = await this.send({ method: "GET", path: `${API_BASE_PATH}/workspaces/${seg(workspaceId)}/attachments/${seg(attachmentId)}`, binary: true });
    if (response.status !== 200) throw problemFromResponse(response.status, response.body);
    if (!response.bytes) throw new ProtocolError("The server sent no attachment bytes.", response.status);
    return { bytes: response.bytes, mimeType: (response.headers["content-type"] ?? "application/octet-stream").split(";")[0]!.trim().toLowerCase() };
  }

  /**
   * Registers and stages a transfer (capability `transfers`). The `Idempotency-Key` is the plan's
   * `operationId` (ADR-0006), so re-sending the same plan after a crash returns the original transfer.
   */
  async createTransfer(workspaceId: string, plan: TransferCreateRequest): Promise<TransferResource> {
    return (
      await this.request(TransferResourceSchema, {
        method: "POST",
        path: `/workspaces/${seg(workspaceId)}/transfers`,
        headers: { ...JSON_HEADERS, "idempotency-key": plan.operationId },
        body: encoder.encode(JSON.stringify(plan)),
        ok: [201],
      })
    ).data;
  }

  async getTransfer(operationId: string): Promise<TransferResource> {
    return (await this.request(TransferResourceSchema, { method: "GET", path: `/transfers/${seg(operationId)}` })).data;
  }

  /** Commits a transfer; committing a finished one returns it unchanged. `verified` is required to finalize a from_workspace move. */
  async commitTransfer(operationId: string, body: TransferCommitRequest = {}): Promise<TransferResource> {
    return (await this.request(TransferResourceSchema, { method: "POST", path: `/transfers/${seg(operationId)}/commit`, headers: JSON_HEADERS, body: encoder.encode(JSON.stringify(body)) })).data;
  }

  /** Discards staged items. Repeating it is harmless; a committed transfer answers 409 `invalid_transfer_state`. */
  async abortTransfer(operationId: string): Promise<TransferResource> {
    return (await this.request(TransferResourceSchema, { method: "POST", path: `/transfers/${seg(operationId)}/abort` })).data;
  }

  /**
   * A public read-only link to a page and its sub-pages (capability `public-share`, ADR-0023). The token and the
   * address are in this response only: the server keeps just a hash, so they cannot be read back later.
   */
  async createShareLink(workspaceId: string, pageId: string, expiresInDays: ShareExpiry): Promise<ShareLinkCreated> {
    return (
      await this.request(ShareLinkCreatedSchema, {
        method: "POST",
        path: `/workspaces/${seg(workspaceId)}/pages/${seg(pageId)}/share-links`,
        headers: JSON_HEADERS,
        body: encoder.encode(JSON.stringify({ expiresInDays })),
        ok: [201],
      })
    ).data;
  }

  /** The page's active share links, newest first (follows pagination). */
  async listShareLinks(workspaceId: string, pageId: string): Promise<ShareLink[]> {
    const out: ShareLink[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < this.maxPages; i++) {
      const query: Record<string, string> = cursor === null ? {} : { cursor };
      const { data } = await this.request(ShareLinkListSchema, { method: "GET", path: `/workspaces/${seg(workspaceId)}/pages/${seg(pageId)}/share-links`, query });
      out.push(...data.items);
      if (data.nextCursor === null) return out;
      cursor = data.nextCursor;
    }
    throw new ProtocolError("The server's list of share links never ended.", 200);
  }

  /** Stops a share link at once. Revoking one that is already revoked or expired succeeds. */
  async revokeShareLink(workspaceId: string, linkId: string): Promise<void> {
    await this.request(null, { method: "DELETE", path: `/workspaces/${seg(workspaceId)}/share-links/${seg(linkId)}`, ok: [204] });
  }

  /** The workspace's members (capability `members`, ADR-0024): names and roles, every page of the list. */
  async listMembers(workspaceId: string): Promise<Member[]> {
    const out: Member[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < this.maxPages; i++) {
      const query: Record<string, string> = cursor === null ? {} : { cursor };
      const { data } = await this.request(MemberListSchema, { method: "GET", path: `/workspaces/${seg(workspaceId)}/members`, query });
      out.push(...data.items);
      if (data.nextCursor === null) return out;
      cursor = data.nextCursor;
    }
    throw new ProtocolError("The server's list of members never ended.", 200);
  }

  /** Owners only. Demoting the last owner is a `ProblemError` with code `last_owner`. */
  async setMemberRole(workspaceId: string, userId: string, role: Role): Promise<Member> {
    return (await this.request(MemberSchema, { method: "PUT", path: `/workspaces/${seg(workspaceId)}/members/${seg(userId)}`, headers: JSON_HEADERS, body: encoder.encode(JSON.stringify({ role })) })).data;
  }

  /** Owners remove anyone; anyone removes themself (leaves). The last owner cannot leave (`last_owner`). */
  async removeMember(workspaceId: string, userId: string): Promise<void> {
    await this.request(null, { method: "DELETE", path: `/workspaces/${seg(workspaceId)}/members/${seg(userId)}`, ok: [204] });
  }

  /** The workspace's teams (capability `teams`, ADR-0042), by name. Every member may read them. */
  async listTeams(workspaceId: string): Promise<Team[]> {
    return (await this.request(TeamListSchema, { method: "GET", path: `/workspaces/${seg(workspaceId)}/teams` })).data.items;
  }

  /** Owners and managers: a new team with no members. */
  async createTeam(workspaceId: string, name: string): Promise<Team> {
    return (await this.request(TeamSchema, { method: "POST", path: `/workspaces/${seg(workspaceId)}/teams`, headers: JSON_HEADERS, body: encoder.encode(JSON.stringify({ name })), ok: [201] })).data;
  }

  async renameTeam(workspaceId: string, teamId: string, name: string): Promise<Team> {
    return (await this.request(TeamSchema, { method: "PUT", path: `/workspaces/${seg(workspaceId)}/teams/${seg(teamId)}`, headers: JSON_HEADERS, body: encoder.encode(JSON.stringify({ name })) })).data;
  }

  async deleteTeam(workspaceId: string, teamId: string): Promise<void> {
    await this.request(null, { method: "DELETE", path: `/workspaces/${seg(workspaceId)}/teams/${seg(teamId)}`, ok: [204] });
  }

  /** Owners and managers (ADR-0043): the pages limited to a team, so deleting it can say what changes. */
  async listTeamPages(workspaceId: string, teamId: string): Promise<TeamPageList["items"]> {
    return (await this.request(TeamPageListSchema, { method: "GET", path: `/workspaces/${seg(workspaceId)}/teams/${seg(teamId)}/pages` })).data.items;
  }

  /** Owners and managers (ADR-0049): every page limited itself, also one whose teams were all deleted. */
  async listLimitedPages(workspaceId: string): Promise<LimitedPageList["items"]> {
    return (await this.request(LimitedPageListSchema, { method: "GET", path: `/workspaces/${seg(workspaceId)}/limited-pages` })).data.items;
  }

  /** The Trash (capability `trash`, ADR-0043), newest first: all of it for owners and managers, an editor's own deletions for an editor. */
  async listTrash(workspaceId: string): Promise<TrashItem[]> {
    const out: TrashItem[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < this.maxPages; i++) {
      const query: Record<string, string> = cursor === null ? {} : { cursor };
      const { data } = await this.request(TrashListSchema, { method: "GET", path: `/workspaces/${seg(workspaceId)}/trash`, query });
      out.push(...data.items);
      if (data.nextCursor === null) return out;
      cursor = data.nextCursor;
    }
    return out;
  }

  /** Brings a deleted page back with what was deleted below it. Returns the IDs of the pages that came back. */
  async restoreTrashedPage(workspaceId: string, pageId: string): Promise<string[]> {
    return (await this.request(TrashRestoredSchema, { method: "POST", path: `/workspaces/${seg(workspaceId)}/trash/${seg(pageId)}/restore` })).data.pageIds;
  }

  /** Owners and managers: deletes a page in the Trash for good, now. It cannot be undone. */
  async purgeTrashedPage(workspaceId: string, pageId: string): Promise<void> {
    await this.request(null, { method: "DELETE", path: `/workspaces/${seg(workspaceId)}/trash/${seg(pageId)}`, ok: [204] });
  }

  /** Team memory (capability `team-memory`, ADR-0052 rule 8): the setting and the folder. */
  async getTeamMemory(workspaceId: string): Promise<TeamMemorySettings> {
    return (await this.request(TeamMemorySettingsSchema, { method: "GET", path: `/workspaces/${seg(workspaceId)}/team-memory` })).data;
  }

  /** Owners and managers: "Agents' memories need review" on or off. */
  async setTeamMemoryReview(workspaceId: string, review: boolean): Promise<TeamMemorySettings> {
    return (await this.request(TeamMemorySettingsSchema, { method: "PUT", path: `/workspaces/${seg(workspaceId)}/team-memory/review`, headers: JSON_HEADERS, body: encoder.encode(JSON.stringify({ review })) })).data;
  }

  /** An agent's memory: waits for review (`pending`), or is applied at once when review is off (`applied`). */
  async proposeTeamMemory(workspaceId: string, memory: TeamMemoryPropose): Promise<TeamMemoryProposal> {
    return (await this.request(TeamMemoryProposalSchema, { method: "POST", path: `/workspaces/${seg(workspaceId)}/team-memory/proposals`, headers: JSON_HEADERS, body: encoder.encode(JSON.stringify(memory)), ok: [200, 201] })).data;
  }

  /** Agents' memories, newest first: an editor's own, everyone's for owners and managers. */
  async listTeamMemoryProposals(workspaceId: string, status?: TeamMemoryStatus): Promise<TeamMemoryProposal[]> {
    const out: TeamMemoryProposal[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < this.maxPages; i++) {
      const query: Record<string, string> = { ...(status ? { status } : {}), ...(cursor === null ? {} : { cursor }) };
      const { data } = await this.request(TeamMemoryProposalListSchema, { method: "GET", path: `/workspaces/${seg(workspaceId)}/team-memory/proposals`, query });
      out.push(...data.items);
      if (data.nextCursor === null) return out;
      cursor = data.nextCursor;
    }
    return out;
  }

  async getTeamMemoryProposal(workspaceId: string, proposalId: string): Promise<TeamMemoryProposalText> {
    return (await this.request(TeamMemoryProposalTextSchema, { method: "GET", path: `/workspaces/${seg(workspaceId)}/team-memory/proposals/${seg(proposalId)}` })).data;
  }

  /** Applies (`apply`) or declines (`decline`) an agent's memory that waits. */
  async settleTeamMemoryProposal(workspaceId: string, proposalId: string, action: "apply" | "decline"): Promise<TeamMemoryProposal> {
    return (await this.request(TeamMemoryProposalSchema, { method: "POST", path: `/workspaces/${seg(workspaceId)}/team-memory/proposals/${seg(proposalId)}/${action}` })).data;
  }

  /** Adds (`true`) or removes (`false`) a member of the workspace to or from a team. */
  async setTeamMember(workspaceId: string, teamId: string, userId: string, member: boolean): Promise<Team> {
    return (await this.request(TeamSchema, { method: member ? "PUT" : "DELETE", path: `/workspaces/${seg(workspaceId)}/teams/${seg(teamId)}/members/${seg(userId)}` })).data;
  }

  /** Owners and managers: which teams see a page (`null`: no limit on the page itself). */
  async getPageVisibility(workspaceId: string, pageId: string): Promise<PageVisibility> {
    return (await this.request(PageVisibilitySchema, { method: "GET", path: `/workspaces/${seg(workspaceId)}/pages/${seg(pageId)}/visibility` })).data;
  }

  /** Limits a page and everything below it to `teamIds`, or `null` for everyone. */
  async setPageVisibility(workspaceId: string, pageId: string, teamIds: string[] | null): Promise<PageVisibility> {
    return (await this.request(PageVisibilitySchema, { method: "PUT", path: `/workspaces/${seg(workspaceId)}/pages/${seg(pageId)}/visibility`, headers: JSON_HEADERS, body: encoder.encode(JSON.stringify({ teamIds })) })).data;
  }

  /** An invite link (capability `invite-links`). The token and the address are in this response only. */
  async createInviteLink(workspaceId: string, input: InviteLinkCreateRequest): Promise<InviteLinkCreated> {
    return (await this.request(InviteLinkCreatedSchema, { method: "POST", path: `/workspaces/${seg(workspaceId)}/invite-links`, headers: JSON_HEADERS, body: encoder.encode(JSON.stringify(input)), ok: [201] })).data;
  }

  /** The workspace's active invite links, newest first (follows pagination). Owners only. */
  async listInviteLinks(workspaceId: string): Promise<InviteLink[]> {
    const out: InviteLink[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < this.maxPages; i++) {
      const query: Record<string, string> = cursor === null ? {} : { cursor };
      const { data } = await this.request(InviteLinkListSchema, { method: "GET", path: `/workspaces/${seg(workspaceId)}/invite-links`, query });
      out.push(...data.items);
      if (data.nextCursor === null) return out;
      cursor = data.nextCursor;
    }
    throw new ProtocolError("The server's list of invite links never ended.", 200);
  }

  /** Stops an invite link at once. Revoking one that is already revoked, expired or used up succeeds. */
  async revokeInviteLink(workspaceId: string, inviteId: string): Promise<void> {
    await this.request(null, { method: "DELETE", path: `/workspaces/${seg(workspaceId)}/invite-links/${seg(inviteId)}`, ok: [204] });
  }

  /**
   * Creates a workspace owned by the caller (capability `workspace-management`, ADR-0025). Over the owned-workspace limit
   * it throws `QuotaExceeded` (`workspacesPerAccount`, with `limit` and `current`). With an `idempotencyKey`, a retry
   * after a lost response returns the workspace made the first time instead of making a second one.
   */
  async createWorkspace(input: WorkspaceCreateRequest, options: { idempotencyKey?: string } = {}): Promise<Workspace> {
    const headers: Record<string, string> = { ...JSON_HEADERS };
    if (options.idempotencyKey !== undefined) headers["idempotency-key"] = options.idempotencyKey;
    return (await this.request(WorkspaceSchema, { method: "POST", path: "/workspaces", headers, body: encoder.encode(JSON.stringify(input)), ok: [201] })).data;
  }

  /** Owners only. Returns the workspace with its new name. */
  async renameWorkspace(workspaceId: string, name: string): Promise<Workspace> {
    return (await this.request(WorkspaceSchema, { method: "PUT", path: `/workspaces/${seg(workspaceId)}/name`, headers: JSON_HEADERS, body: encoder.encode(JSON.stringify({ name })) })).data;
  }

  /** Owners only. The workspace is gone for every member at once and can be restored for 30 days. */
  async deleteWorkspace(workspaceId: string): Promise<void> {
    await this.request(null, { method: "DELETE", path: `/workspaces/${seg(workspaceId)}`, ok: [204] });
  }

  /** The caller's deleted workspaces that can still be restored, newest first (follows pagination). */
  async listDeletedWorkspaces(): Promise<DeletedWorkspace[]> {
    const out: DeletedWorkspace[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < this.maxPages; i++) {
      const query: Record<string, string> = cursor === null ? {} : { cursor };
      const { data } = await this.request(DeletedWorkspaceListSchema, { method: "GET", path: "/deleted-workspaces", query });
      out.push(...data.items);
      if (data.nextCursor === null) return out;
      cursor = data.nextCursor;
    }
    throw new ProtocolError("The server's list of deleted workspaces never ended.", 200);
  }

  /** Brings a deleted workspace back, with its pages and members (not its share or invite links). */
  async restoreWorkspace(workspaceId: string): Promise<Workspace> {
    return (await this.request(WorkspaceSchema, { method: "POST", path: `/deleted-workspaces/${seg(workspaceId)}/restore` })).data;
  }

  /** Deletes a deleted workspace for good, now. It cannot be undone. */
  async purgeWorkspace(workspaceId: string): Promise<void> {
    await this.request(null, { method: "DELETE", path: `/deleted-workspaces/${seg(workspaceId)}`, ok: [204] });
  }

  /** Joins the workspace of an invite token. Already a member: `joined` is false and the role is unchanged. */
  async acceptInvite(token: string): Promise<InviteAccepted> {
    return (await this.request(InviteAcceptedSchema, { method: "POST", path: "/invites/accept", headers: JSON_HEADERS, body: encoder.encode(JSON.stringify({ token })) })).data;
  }
}
