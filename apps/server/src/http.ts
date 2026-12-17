import { Transform } from "node:stream";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Principal } from "./auth.ts";
import { isLoopbackHost, type ServerConfig } from "./config.ts";
import type { Deps } from "./deps.ts";
import { ApiError, type Reply } from "./errors.ts";
import { runMutation, type MutationInfo } from "./idempotency.ts";
import type { Tx } from "./db.ts";

declare module "fastify" {
  interface FastifyRequest {
    principal: Principal | null;
  }
}

export function principalOf(request: FastifyRequest): Principal {
  if (!request.principal) throw new ApiError("unauthenticated", "a valid bearer credential is required");
  return request.principal;
}

export function headerOf(request: FastifyRequest, name: string): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? value.join(", ") : value;
}

/**
 * A server page's form POST came from this origin (ADR-0065): `Origin` names this server, or (a browser that sends
 * `Origin: null`) its own Fetch Metadata says same-origin. A page on another site can set neither.
 */
/**
 * ADR-0065 rule 5, for the admin page and its setup link: the browser used https (an https PUBLIC_URL, or a TLS proxy
 * that says so in `x-forwarded-proto`, trusted only with TRUST_PROXY: the last value is the one our proxy set).
 */
export function httpsRequest(request: FastifyRequest, config: Pick<ServerConfig, "signIn" | "publicUrl" | "trustProxy">): boolean {
  if ((config.signIn?.publicUrl ?? config.publicUrl)?.startsWith("https:")) return true;
  return config.trustProxy && headerOf(request, "x-forwarded-proto")?.split(",").at(-1)?.trim().toLowerCase() === "https";
}

/**
 * ADR-0065 rule 5: https, or plain http to a loopback Host (this machine). Anything else gets "needs HTTPS". An https
 * PUBLIC_URL alone is not proof: the request must be addressed to its host (the TLS proxy passes it on), so the same
 * server reached directly at http://<lan-ip>:8080 is refused. TRUST_PROXY with `x-forwarded-proto: https` also counts.
 */
export function adminTransportAllowed(request: FastifyRequest, config: Pick<ServerConfig, "signIn" | "publicUrl" | "trustProxy">): boolean {
  if (config.trustProxy && headerOf(request, "x-forwarded-proto")?.split(",").at(-1)?.trim().toLowerCase() === "https") return true;
  const host = headerOf(request, "host");
  if (host === undefined || !URL.canParse(`http://${host}`)) return false;
  const publicUrl = config.signIn?.publicUrl ?? config.publicUrl;
  if (publicUrl?.startsWith("https:") && new URL(`https://${host}`).host === new URL(publicUrl).host) return true;
  return isLoopbackHost(new URL(`http://${host}`).hostname);
}

export function sameOrigin(request: FastifyRequest, config: Pick<ServerConfig, "signIn" | "publicUrl">): boolean {
  const origin = headerOf(request, "origin");
  if (origin === undefined || origin === "null") return headerOf(request, "sec-fetch-site") === "same-origin";
  const own = config.signIn?.publicUrl ?? config.publicUrl;
  if (own !== undefined) return origin === own;
  // No PUBLIC_URL: this server is whatever host the browser reached.
  return URL.canParse(origin) && new URL(origin).host === headerOf(request, "host");
}

export function bodyOf(request: FastifyRequest): Buffer {
  return Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
}

export function parseJsonBody(request: FastifyRequest, options: { optional?: boolean } = {}): unknown {
  const body = bodyOf(request);
  if (body.length === 0 && options.optional) return {};
  try {
    return JSON.parse(body.toString("utf8"));
  } catch {
    throw new ApiError("validation_failed", "request body is not valid JSON");
  }
}

export function send(reply: FastifyReply, result: Reply): FastifyReply {
  reply.code(result.status);
  for (const [name, value] of Object.entries(result.headers)) reply.header(name, value);
  return result.body === undefined ? reply.send() : reply.send(result.body);
}

/**
 * ADR-0065 rule 11: a body limit that follows the current setting. Fastify's `bodyLimit` is the fixed outer bound (the
 * largest the variable allows); the hook refuses a too-large Content-Length before reading and stops the body with 413
 * as soon as it passes `limit()`, so memory stays bounded by the current limit.
 */
export function liveBodyLimit(outer: number, limit: () => number) {
  const tooLarge = () => new ApiError("payload_too_large", "the request body exceeds the limit advertised in /capabilities");
  return {
    bodyLimit: outer,
    preParsing: async (request: FastifyRequest, _reply: FastifyReply, payload: NodeJS.ReadableStream) => {
      const max = limit();
      if (Number(request.headers["content-length"]) > max) throw tooLarge();
      let seen = 0;
      const counter = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          seen += chunk.length;
          done(seen > max ? tooLarge() : null, chunk);
        },
      });
      payload.on("error", (error) => counter.destroy(error));
      return payload.pipe(counter);
    },
  };
}

/** Runs a mutating handler through the transaction + idempotency machinery and sends its reply. */
export async function mutate(deps: Deps, request: FastifyRequest, reply: FastifyReply, run: (tx: Tx, info: MutationInfo, now: Date) => Promise<Reply>, options: { retryDeadlock?: boolean } = {}): Promise<FastifyReply> {
  const principal = principalOf(request);
  const result = await runMutation(
    deps.db,
    {
      method: request.method,
      target: request.url,
      idempotencyKey: headerOf(request, "idempotency-key"),
      ifMatch: headerOf(request, "if-match"),
      ifNoneMatch: headerOf(request, "if-none-match"),
      body: bodyOf(request),
      principalId: principal.id,
      requestId: request.id,
    },
    (tx, info) => run(tx, info, new Date()),
    options,
  );
  return send(reply, result);
}

/** Records an ADR-0009 audit event. Never content or secrets. */
export async function audit(q: { query(text: string, values?: unknown[]): Promise<unknown> }, event: { actorId: string | null; workspaceId?: string | null; action: string; detail?: Record<string, unknown> }): Promise<void> {
  await q.query("INSERT INTO audit_events (actor_id, workspace_id, action, detail) VALUES ($1, $2, $3, $4)", [event.actorId, event.workspaceId ?? null, event.action, JSON.stringify(event.detail ?? {})]);
}
