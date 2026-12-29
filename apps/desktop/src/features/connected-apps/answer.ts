/**
 * A window's answer to a connected app's request (ADR-0021): the app's tool call, run on this window's open Vault.
 * The host checked the arguments and chose this window; only pages in the index are found (never `.thoth/`, an
 * attachment or a path outside the Private Space), and attachments are named, never read.
 *
 * Memory tools (ADR-0052) read and change only the memory folder the host names (`@thoth/local-store`'s memory module
 * checks it and the path again): a change is worked out first and written only when the host asks with `memory_commit`.
 */
import {
  MemoryError,
  ageDays,
  checkMemoryFolder,
  memoryFolderUse,
  commitForget,
  commitMemory,
  isStale,
  listMemories,
  planForget,
  planRemember,
  planUpdate,
  recallMemories,
  listSkills,
  readSkill,
  type MeaningOptions,
  type Memory,
  type Recalled,
  type Vault,
  type Writer,
} from "@thoth/local-store";
import type { ConnectedAppProposal, McpAnswer, McpAnswerCode, McpRequest, MeaningSearch } from "@thoth/platform";
import type { PageSummary } from "@thoth/domain";
import { ProblemError } from "@thoth/workspace-client";
import { TEMPLATES_FOLDER } from "@thoth/app-ui/templates/folder.ts";
import { localDay } from "@thoth/app-ui/timeline/timeline.ts";
import { planToday } from "../shell/today.ts";
import { teamList, teamRecall, teamRemember, type TeamClient } from "./team.ts";

class NotFound extends Error {}

/**
 * The host waits 15 s for a window's answer; meaning search may take longer (a model that starts, a busy computer).
 * Recall waits for it twice, so twice this leaves time for the words' answer.
 */
const MEANING_WAIT_MS = 6_000;

/** Meaning search's answer, or null when it takes too long: the app then gets the words' answer, not a timeout. */
function soon<T>(answer: Promise<T | null>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([answer, new Promise<null>((done) => (timer = setTimeout(() => done(null), MEANING_WAIT_MS)))]).finally(() => clearTimeout(timer));
}

export interface AnswerOptions {
  /** Moves a file to the system Trash (`forget`); absent where there is none. */
  trash?: (path: string, options?: { by?: Writer }) => Promise<void>;
  /** The workspace client of a server the user is signed in to, for Team memory (ADR-0052 rule 8). */
  team?: (server: string) => TeamClient;
  /** The host's meaning search (Phase 2), merged into recall when the module is installed. */
  meaning?: MeaningSearch;
  /** Applies a kept proposal and settles it (ADR-0071). */
  apply?: (id: string) => Promise<{ status: ConnectedAppProposal["status"] }>;
  now?: () => Date;
}

export async function answerRequest(vault: Vault, request: McpRequest, options: AnswerOptions = {}): Promise<McpAnswer> {
  try {
    return { result: await run(vault, request, options.now?.() ?? new Date(), options) };
  } catch (error) {
    if (error instanceof NotFound) return { error: { code: "NOT_FOUND", message: error.message } };
    if (error instanceof MemoryError) return { error: { code: error.code, message: error.message } };
    // A workspace server's refusal (Team memory), in the codes apps already know.
    if (error instanceof ProblemError) {
      const code = ({ forbidden: "DENIED", not_found: "NOT_FOUND", revision_conflict: "CONFLICT", payload_too_large: "TOO_LARGE", quota_exceeded: "TOO_MANY", unauthenticated: "DENIED" } as Record<string, McpAnswerCode>)[error.code];
      const message = error.code === "unauthenticated" ? "The user is signed out of this workspace's server in Thoth: ask them to sign in again" : error.message;
      return { error: { code: code ?? "INTERNAL", message } };
    }
    return { error: { code: "INTERNAL", message: error instanceof Error ? error.message : String(error) } };
  }
}

async function run(vault: Vault, request: McpRequest, now: Date, options: AnswerOptions): Promise<unknown> {
  switch (request.tool) {
    case "search": {
      // With the Space set to search all its notes by meaning, the host's pages close in meaning are merged in; for a
      // Space on memories only, the host has none and this is the words' search as before.
      const search = options.meaning;
      const hits = await vault.search(request.args.query, request.args.limit, search && { pages: (query, limit) => soon(search.pages(query, limit)) });
      return { hits: hits.map((h) => ({ id: h.id, path: h.path, title: h.title, snippet: h.snippet, ...(h.meaningOnly ? { meaningOnly: true } : {}), ...(h.weak ? { weak: true } : {}), ...(h.exact ? { exact: true } : {}) })) };
    }
    case "list_pages": {
      const prefix = request.args.folder === "" ? "" : `${request.args.folder}/`;
      const pages = (await vault.listPages()).filter((p) => p.path.startsWith(prefix));
      return { pages: pages.slice(0, request.args.limit).map(summary), total: pages.length };
    }
    case "list_tasks": {
      const { due, folder, limit, memoryFolder } = request.args;
      // The window's local day: what "today" means to the person, as in the Tasks view.
      const exclude = memoryFolder === null ? [TEMPLATES_FOLDER] : [TEMPLATES_FOLDER, memoryFolder];
      const { rows, total } = await vault.listTasks({ today: localDay(now.getTime()), due, folder, exclude, limit });
      return { tasks: rows.map((r) => ({ text: r.text, due: r.due, repeats: r.repeats, page: { id: r.pageId, path: r.path, title: r.title }, line: r.line, heading: r.heading })), total };
    }
    case "read_page": {
      let args = request.args;
      if ("today" in args) {
        const today = await planToday(vault, now);
        // Not there yet: the host proposes it as a new page, started as Today would start it.
        if (!today.existing) return { page: null, today: { path: today.path, markdown: today.text } };
        await vault.reconcile({ changed: [today.path] }).catch(() => undefined);
        args = { path: today.path };
      }
      const page = await find(vault, request, args);
      const read = await vault.readPage(page.path);
      const attachments = new Set((await vault.listAttachments()).map((a) => a.path));
      const linked = (await vault.outgoingLinks(page.path)).flatMap((l) => (l.targetPath !== null && attachments.has(l.targetPath) ? [l.targetPath] : []));
      // `hash`: the version a proposal is made from and checked against when applied (ADR-0048).
      return { page: { ...summary(page), markdown: read.source, hash: read.hash, attachments: [...new Set(linked)] } };
    }
    case "backlinks": {
      const page = await find(vault, request, request.args);
      const links = await vault.backlinks(page.path);
      return {
        page: summary(page),
        links: links.slice(0, request.args.limit).map((l) => ({ id: l.sourceId, path: l.sourcePath, title: l.sourceTitle, line: l.line })),
        total: links.length,
      };
    }
    case "recall": {
      const meaning = await meaningFor(options.meaning);
      const found = await recallMemories(vault, { ...request.args, folder: checkMemoryFolder(request.args.folder), ...(meaning ? { meaning: meaning.options } : {}) }, now);
      const notYet = meaning?.notYet() ?? 0;
      return {
        about: found.about && memoryOut(found.about, now, true),
        memories: found.memories.map((m) => memoryOut(m, now, true)),
        total: found.total,
        heldBack: found.heldBack,
        nothingMatched: found.nothingMatched,
        unknownProject: found.unknownProject,
        ...(notYet > 0 ? { notSearchable: notYet } : {}),
      };
    }
    case "list_memories": {
      const found = await listMemories(vault, { ...request.args, folder: checkMemoryFolder(request.args.folder) });
      return { memories: found.memories.map((m) => memoryOut(m, now, false)), total: found.total };
    }
    case "memory_change": {
      const args = { ...request.args, folder: checkMemoryFolder(request.args.folder) };
      if (args.op === "remember") return planRemember(vault, args, now);
      if (args.op === "update") return planUpdate(vault, args, now);
      return planForget(vault, args.page, args.folder);
    }
    case "memory_commit": {
      const args = request.args;
      const folder = checkMemoryFolder(args.folder);
      if (args.op === "write") return { hash: await commitMemory(vault, args.path, args.text, args.expected, now, folder, args.app) };
      if (!options.trash) throw new Error("This window cannot move files to the Trash");
      await commitForget(vault, options.trash, args.path, args.expected, now, folder, args.app);
      return {};
    }
    case "apply_proposal": {
      if (!options.apply) throw new Error("This window cannot apply proposed changes");
      return options.apply(request.args.id);
    }
    case "memory_folder":
      return memoryFolderUse(vault, checkMemoryFolder(request.args.folder));
    case "team_recall":
    case "team_list":
    case "team_remember": {
      if (!options.team) throw new Error("This window cannot reach workspaces");
      const client = options.team(request.args.server);
      if (request.tool === "team_remember") return teamRemember(client, request.args, now);
      if (request.tool === "team_list") {
        const found = await teamList(client, request.args);
        return { memories: found.memories.map((m) => memoryOut(m, now, false)), total: found.total };
      }
      const found = await teamRecall(client, request.args, now);
      return { about: null, memories: found.memories.map((m) => memoryOut(m, now, true)), total: found.total };
    }
    case "list_skills":
      return { skills: await listSkills(vault) };
    case "get_skill":
      return { skill: await readSkill(vault, request.args.name, request.args.file) };
  }
}

/**
 * Recall's meaning options from the host's meaning search, when its module is installed: the host places the query and
 * the memories (embedding up to 20 without a vector) and says how many it left to words. Null: words only.
 */
async function meaningFor(search: MeaningSearch | undefined): Promise<{ options: MeaningOptions; notYet: () => number } | null> {
  const settings = search ? await soon(search.status()).catch(() => null) : null;
  if (!search || !settings) return null;
  let notYet = 0;
  const source = {
    similar: async (query: string, paths: readonly string[]) => {
      const got = await soon(search.similar(query, paths));
      if (!got) return null;
      notYet = got.notYet;
      return new Map(got.similar);
    },
  };
  return { options: { source, floor: settings.floor, sure: settings.sure, k: settings.k }, notYet: () => notYet };
}

/** A memory as the host builds answers from it; `text` only for recall, and how it was found for a recalled one. */
function memoryOut(m: Memory | Recalled, now: Date, withText: boolean) {
  const out = {
    path: m.path,
    id: m.id,
    kind: m.kind,
    title: m.title,
    source: m.source,
    created: m.created,
    updated: m.updated,
    updatedBy: m.updatedBy,
    topic: m.topic,
    tags: m.tags,
    certainty: m.certainty,
    ageDays: ageDays(m, now),
    stale: isStale(m, now),
    asks: m.asks,
    replaces: m.replaces,
    until: m.until,
  };
  const found =
    "score" in m
      ? { score: m.score, matched: m.matched, of: m.of, weak: m.weak, replacedBy: m.replacedBy, ended: m.ended, linkedFrom: m.linkedFrom, ...(m.meaningOnly ? { meaningOnly: true } : {}) }
      : {};
  return withText ? { ...out, ...found, text: m.text } : { ...out, ...found };
}

function summary(page: PageSummary): { id: string; path: string; title: string } {
  return { id: page.id, path: page.path, title: page.title };
}

/** The indexed page named by path or stable id. */
async function find(vault: Vault, request: McpRequest, args: { path: string } | { id: string }): Promise<PageSummary> {
  const named = "path" in args ? args.path : args.id;
  let page: PageSummary | undefined;
  try {
    page = "path" in args ? await vault.pageByPath(args.path) : (await vault.listPages()).find((p) => p.id === args.id);
  } catch {
    page = undefined; // not a path a page can have
  }
  if (!page) throw new NotFound(`No page ${named} in ${request.space}`);
  return page;
}
