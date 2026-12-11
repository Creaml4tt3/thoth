import type { Authenticator } from "./auth.ts";
import type { BlobStore } from "./blob.ts";
import type { ChangeHub, Logger } from "./changes.ts";
import type { ServerConfig } from "./config.ts";
import type { Database } from "./db.ts";
import type { Settings } from "./settings.ts";

/** Everything a route needs, passed explicitly so tests can substitute any part. */
export interface Deps {
  /** Changes in place when a stored setting changes (ADR-0065 rule 11): read it per request, never copy a value at start. */
  config: ServerConfig;
  /** The stored settings that update `config`. */
  settings: Settings;
  db: Database;
  authenticator: Authenticator;
  blobs: BlobStore;
  /** `null` when `EVENTS=off`: no LISTEN connection exists. */
  hub: ChangeHub | null;
  log: Logger;
}
