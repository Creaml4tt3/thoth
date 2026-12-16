import type { FastifyRequest } from "fastify";
import { NO_ADMIN } from "../admin.ts";
import type { ServerConfig } from "../config.ts";
import type { Queryable } from "../db.ts";
import type { Deps } from "../deps.ts";
import { headerOf } from "../http.ts";

/**
 * ADR-0067 rules 2-4: whether the broker serves a request, at which origin, and with which providers.
 */

export const PASSWORD_PROVIDER = { id: "password", name: "Username and password" } as const;

const LOOPBACK = new Set(["127.0.0.1", "[::1]", "localhost"]);

/**
 * `new URL("http://" + host).origin` when `host` is an authority (no userinfo or path) whose host is exactly
 * `127.0.0.1`, `[::1]` or `localhost`; otherwise undefined. The WHATWG serialization is the desktop's `server_origin`,
 * so `iss` matches what the app saved byte for byte.
 */
export function loopbackOrigin(host: string | undefined): string | undefined {
  if (host === undefined || host === "" || /[/@?#\\\s]/.test(host)) return undefined;
  let url: URL;
  try {
    url = new URL(`http://${host}`);
  } catch {
    return undefined;
  }
  return LOOPBACK.has(url.hostname) ? url.origin : undefined;
}

/**
 * The one origin rule (rule 3): PUBLIC_URL's origin for every request when it is set; without it, the canonical
 * loopback origin of the `Host` when TRUST_PROXY is off; otherwise no broker.
 */
export function brokerOrigin(request: FastifyRequest, config: Pick<ServerConfig, "signIn" | "trustProxy">): string | undefined {
  if (config.signIn === undefined) return undefined;
  if (config.signIn.publicUrl !== undefined) return config.signIn.publicUrl;
  if (config.trustProxy) return undefined;
  return loopbackOrigin(headerOf(request, "host"));
}

/**
 * The `Origin` header equals `origin` byte for byte (rule 4). A missing or `null` Origin fails closed, and Fetch Metadata
 * is never read: it is not evidence of loopback or of TLS. Separate from `sameOrigin()`, the pages' CSRF check.
 */
export function exactOrigin(request: FastifyRequest, origin: string): boolean {
  return headerOf(request, "origin") === origin;
}

/** What a flow's row stores for `origin`: NULL for PUBLIC_URL's origin (as every row before migration 024), else itself. */
export function storedOrigin(origin: string, config: Pick<ServerConfig, "signIn">): string | null {
  return origin === config.signIn?.publicUrl ? null : origin;
}

/** A stored origin matches the request's broker origin. NULL resolves only to the PUBLIC_URL configured now. */
export function originMatches(stored: string | null, origin: string, config: Pick<ServerConfig, "signIn">): boolean {
  return stored === null ? config.signIn?.publicUrl !== undefined && origin === config.signIn.publicUrl : stored === origin;
}

const LISTING_TTL_MS = 60_000;
const listing = new WeakMap<Queryable, { until: number; listed: Promise<boolean> }>();

/**
 * Rule 2: with password sign-in on, `password` is listed only while a password account exists or no admin exists yet, so
 * an upgraded server shows no button nobody can use. Cached 60 seconds per database handle.
 */
export function passwordListed(db: Queryable, config: Pick<ServerConfig, "passwordSignIn">): Promise<boolean> {
  if (!config.passwordSignIn) return Promise.resolve(false);
  const cached = listing.get(db);
  if (cached !== undefined && cached.until > Date.now()) return cached.listed;
  const listed = db
    .query<{ listed: boolean }>(`SELECT EXISTS (SELECT 1 FROM password_credentials) OR ${NO_ADMIN} AS listed`)
    .then((r) => r.rows[0]!.listed);
  listed.catch(() => listing.delete(db));
  listing.set(db, { until: Date.now() + LISTING_TTL_MS, listed });
  return listed;
}

/** Drops the cached listing, after a change that may flip it (the first password account, the first admin). */
export function forgetPasswordListing(db: Queryable): void {
  listing.delete(db);
}

export interface ServedSignIn {
  origin: string;
  /** Upstream providers (only where the origin is PUBLIC_URL's), then `password` when listed. */
  providers: { id: string; name: string }[];
  password: boolean;
}

/** What the broker serves for this request, or undefined when it serves nothing here (no signIn, `/auth/*` is 404). */
export async function servedSignIn(request: FastifyRequest, deps: Pick<Deps, "config" | "db">): Promise<ServedSignIn | undefined> {
  const { config } = deps;
  const origin = brokerOrigin(request, config);
  if (origin === undefined || config.signIn === undefined) return undefined;
  const upstream = origin === config.signIn.publicUrl ? config.signIn.providers.map((p) => ({ id: p.id, name: p.name })) : [];
  const password = await passwordListed(deps.db, config);
  const providers = password ? [...upstream, { ...PASSWORD_PROVIDER }] : upstream;
  return providers.length === 0 ? undefined : { origin, providers, password };
}

/**
 * Rule 4: password pages and POSTs only where the password cannot cross a network in plain text. Proxied HTTPS
 * (TRUST_PROXY and the last X-Forwarded-Proto `https`), or the same machine (TRUST_PROXY off and a loopback `Host`);
 * on a POST, also an `Origin` equal to the flow's origin. The socket's peer address is not checked (a host browser behind
 * a Docker or Podman bridge arrives from a bridge address).
 */
export function passwordTransportOk(request: FastifyRequest, config: Pick<ServerConfig, "trustProxy">, origin: string, post: boolean): boolean {
  const viaTls = config.trustProxy && headerOf(request, "x-forwarded-proto")?.split(",").at(-1)?.trim().toLowerCase() === "https";
  if (!viaTls && (config.trustProxy || loopbackOrigin(headerOf(request, "host")) === undefined)) return false;
  return !post || exactOrigin(request, origin);
}

/**
 * Rule 4 for a page that holds credential fields without being a password flow (the setup page: the code, a token, and
 * the password form; review I3): the origin its forms post to, or undefined where the transport does not allow such a
 * page. The broker's origin when there is one, else PUBLIC_URL's, else (TRUST_PROXY off) the loopback origin of the Host;
 * then the same transport rule as password pages, and without TRUST_PROXY an origin equal to the Host's. Its POSTs must
 * carry exactly this `Origin` (`exactOrigin`).
 */
export function credentialPageOrigin(request: FastifyRequest, config: Pick<ServerConfig, "signIn" | "publicUrl" | "trustProxy">): string | undefined {
  const origin = brokerOrigin(request, config) ?? config.signIn?.publicUrl ?? config.publicUrl ?? (config.trustProxy ? undefined : loopbackOrigin(headerOf(request, "host")));
  if (origin === undefined || !passwordTransportOk(request, config, origin, false)) return undefined;
  // Without TRUST_PROXY the page is served only on loopback, where the browser posts from the Host's own origin: a page
  // whose forms must post from another origin (an https PUBLIC_URL) could never succeed, so it is not shown (review I3).
  return config.trustProxy || origin === loopbackOrigin(headerOf(request, "host")) ? origin : undefined;
}

