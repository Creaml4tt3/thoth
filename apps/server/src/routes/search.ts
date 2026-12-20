import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { API_BASE_PATH, SearchRequestSchema } from "@thoth/workspace-protocol";
import { workspaceAccess } from "../access.ts";
import { decodeIntCursor, encodeCursor } from "../cursor.ts";
import type { Deps } from "../deps.ts";
import { ApiError, jsonReply, zodFailure } from "../errors.ts";
import { parseJsonBody, principalOf, send } from "../http.ts";
import { checkStorableText, limitFrom, titleKey } from "../pages.ts";
import { HIDDEN } from "../visibility.ts";

const escapeLike = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Every character JS `\s` matches (all in the BMP): what `titleKey` drops or joins, for SQL's `translate`. */
const SPACES = Array.from({ length: 0x10000 }, (_, i) => String.fromCharCode(i)).filter((c) => /\s/.test(c)).join("");

/**
 * Can `c` in a title key only have come from `c` itself in the NFC title, ASCII letters folded by SQL's `translate`?
 * True for ASCII but "i" (also from "İ") and for caseless characters but marks (U+0307, also from "İ"). Not a cased
 * letter: PostgreSQL's `lower` is not JS's (final sigma, locales). Every other character is a `%` in the prefilter.
 */
const literal = (c: string) => (/^[\x21-\x7e]$/.test(c) ? c !== "i" : !/[\s\p{M}]/u.test(c) && c.toUpperCase() === c);

interface HitRow {
  id: string;
  title: string;
  revision_id: string;
  snippet: string;
  title_hit: boolean;
  exact?: boolean;
}

/**
 * Case-insensitive substring search over the title and Markdown of current revisions, accelerated by
 * pg_trgm GIN indexes. Not PostgreSQL full-text search: that cannot segment Thai (see README). Results
 * come only from pages of this workspace that are not deleted; the workspace gate is the same one every
 * other route uses, so a non-member gets 404 and cannot probe for hits.
 */
export function registerSearchRoutes(app: FastifyInstance, deps: Deps): void {
  const { db } = deps;
  app.post<{ Params: { workspaceId: string } }>(`${API_BASE_PATH}/workspaces/:workspaceId/search`, async (request, reply) => {
    const me = principalOf(request);
    const ws = await workspaceAccess(db, request.params.workspaceId, me.id, "read");
    const parsed = SearchRequestSchema.safeParse(parseJsonBody(request));
    if (!parsed.success) throw zodFailure(parsed.error);
    const { query, withinPageId } = parsed.data;
    checkStorableText(query, "/query");
    const limit = limitFrom(parsed.data.limit === undefined ? undefined : String(parsed.data.limit));
    const scope = `${ws.id}/${createHash("sha256").update(`${query}\u0000${withinPageId ?? ""}`).digest("hex").slice(0, 24)}`;
    let offset = 0;
    if (parsed.data.cursor !== undefined) offset = decodeIntCursor("s", scope, parsed.data.cursor);
    if (offset > 10_000) throw new ApiError("cursor_invalid", "cursor is out of range");

    const pattern = `%${escapeLike(query)}%`;
    // $1 workspace, $2 the LIKE pattern, $3 the query, $4 the subtree root, $5 the account; then the query's own.
    const select = (filter: string, tail = "") =>
      `WITH RECURSIVE subtree(id) AS (
         SELECT $4::uuid WHERE $4::uuid IS NOT NULL
         UNION
         SELECT p.id FROM pages p JOIN subtree s ON p.parent_id = s.id WHERE p.workspace_id = $1 AND p.deleted_at IS NULL
       )
       SELECT p.id, r.title, r.id AS revision_id,
              substring(r.markdown FROM greatest(strpos(lower(r.markdown), lower($3)) - 60, 1) FOR 200) AS snippet,
              (r.title ILIKE $2 ESCAPE '\\') AS title_hit
         FROM pages p JOIN page_revisions r ON r.id = p.current_revision_id
        WHERE p.workspace_id = $1 AND p.deleted_at IS NULL
          AND ($4::uuid IS NULL OR p.id IN (SELECT id FROM subtree))
          AND p.id NOT IN ${HIDDEN("$1", "$5")}
          AND ${filter}
        ORDER BY (r.title ILIKE $2 ESCAPE '\\') DESC, p.updated_at DESC, p.id ${tail}`;
    const shared = [ws.id, pattern, query, withinPageId ?? null, me.id];

    // Exact titles come first and may not contain the query as typed ("Café  Notes" for "cafe\u0301 notes"). Every write
    // stores the title's key (migration 025), found through its index. A page written before that has no key yet (until
    // `backfill-title-keys`): SQL finds every such title that could have the query's key, then JS decides with the same
    // `titleKey`. A title can: its NFC form has the key's literal characters in order, and as many non-space characters
    // as the key, or one fewer per "i\u0307" (lower case makes two of "İ", one of anything else).
    const key = titleKey(query);
    const most = [...key.replace(/ /g, "")].length;
    const fewest = most - (key.match(/i\u0307/g)?.length ?? 0);
    const exact = key === ""
      ? []
      : (
          await db.query<HitRow>(
            select(
              `(p.title_key = $10 OR (p.title_key IS NULL
                 AND translate(normalize(r.title, NFC), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz') LIKE $6 ESCAPE '\\'
                 AND char_length(translate(normalize(r.title, NFC), $7, '')) BETWEEN $8 AND $9))`,
            ),
            [...shared, `%${[...key].map((c) => (literal(c) ? escapeLike(c) : "%")).join("")}%`, SPACES, fewest, most, key],
          )
        ).rows.filter((h) => titleKey(h.title) === key).map((h) => ({ ...h, exact: true }));

    // Then every other hit, after the exact ones: the offset counts both.
    const taken = exact.slice(offset, offset + limit + 1);
    const { rows: others } = await db.query<HitRow>(
      select(`(r.title ILIKE $2 ESCAPE '\\' OR r.markdown ILIKE $2 ESCAPE '\\') AND NOT (p.id = ANY($6::uuid[]))`, "OFFSET $7 LIMIT $8"),
      [...shared, exact.map((h) => h.id), Math.max(offset - exact.length, 0), limit + 1 - taken.length],
    );
    const rows = [...taken, ...others];
    const page = rows.slice(0, limit);
    return send(
      reply,
      jsonReply(200, {
        items: page.map((h) => ({ pageId: h.id, title: h.title, revisionId: h.revision_id, snippet: h.snippet.replace(/\s+/g, " ").trim(), score: h.title_hit ? 1 : 0.5, ...(h.exact ? { exact: true } : {}) })),
        nextCursor: rows.length > limit ? encodeCursor("s", scope, String(offset + limit)) : null,
      }),
    );
  });
}
