import type { Logger } from "./changes.ts";
import { ConfigError, DEFAULT_CAPABILITIES, limitsFrom, STORED_SETTINGS, SWITCHES, type ServerConfig, type StoredSetting } from "./config.ts";
import type { Database } from "./db.ts";
import { audit } from "./http.ts";

/** ADR-0065 rule 11: each instance re-reads `server_settings` at most this often, and at once after its own save. */
export const SETTINGS_REFRESH_MS = 30_000;

const isStored = (key: string): key is StoredSetting => (STORED_SETTINGS as readonly string[]).includes(key);

/**
 * The stored settings (ADR-0065 rules 8 to 11). A saved value is its environment variable's text and wins over the
 * environment, which wins over the profile default. The store applies them to `config` in place, so every reader of
 * `deps.config` sees the current values. With no row saved, `config` is never touched: the server behaves exactly as
 * its environment says.
 */
export class Settings {
  readonly #config: ServerConfig;
  readonly #db: Database;
  readonly #log: Logger;
  readonly #now: () => number;
  /** The capabilities before any row was applied; a switch without a row keeps its entry from here. */
  readonly #baseCapabilities: readonly string[];
  #loadedAt = Number.NEGATIVE_INFINITY;
  #loading: Promise<void> | null = null;
  #applied = false;
  #saved: ReadonlyMap<StoredSetting, string> = new Map();

  constructor(config: ServerConfig, db: Database, log: Logger, options: { now?: () => number } = {}) {
    this.#config = config;
    this.#db = db;
    this.#log = log;
    this.#now = options.now ?? Date.now;
    this.#baseCapabilities = [...config.capabilities];
  }

  /** The saved values in effect (a saved value that no longer parses is not one), as of the last read. */
  get saved(): ReadonlyMap<StoredSetting, string> {
    return this.#saved;
  }

  /** Re-reads the table when the last read is older than SETTINGS_REFRESH_MS. Never throws: a failed read keeps the values. */
  async fresh(): Promise<void> {
    if (this.#now() - this.#loadedAt < SETTINGS_REFRESH_MS) return;
    this.#loading ??= this.load().finally(() => (this.#loading = null));
    await this.#loading;
  }

  /** Reads and applies the saved rows now. */
  async load(): Promise<void> {
    try {
      this.#apply(await this.#rows());
    } catch (error) {
      this.#log.warn({ err: { message: (error as Error).message } }, "stored settings could not be read; the previous values stay");
    }
    this.#loadedAt = this.#now();
  }

  /**
   * Saves `value` for `key` after checking it with the variable's own parser, together with the other saved values. A
   * bad value throws ConfigError with the variable's rule and stores nothing.
   */
  async save(key: string, value: string, actorId: string | null = null): Promise<void> {
    if (!isStored(key)) throw new ConfigError(`${key} is not a stored setting`);
    const rows = await this.#rows();
    rows.set(key, value);
    limitsFrom({ ...this.#config.storedEnv, ...Object.fromEntries(rows) }, this.#config.profile);
    // The change and its audit event commit together (ADR-0065 rule 7). Limits and switches are not secret.
    await this.#db.tx(async (tx) => {
      await tx.query(
        `INSERT INTO server_settings (key, value, updated_by) VALUES ($1, to_jsonb($2::text), $3)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by`,
        [key, value, actorId],
      );
      await audit(tx, { actorId, action: "setting.saved", detail: { key, value } });
    });
    await this.load();
  }

  /** Deletes the saved value, so the environment or profile default applies again. */
  async reset(key: string, actorId: string | null = null): Promise<void> {
    if (!isStored(key)) throw new ConfigError(`${key} is not a stored setting`);
    await this.#db.tx(async (tx) => {
      await tx.query("DELETE FROM server_settings WHERE key = $1", [key]);
      await audit(tx, { actorId, action: "setting.reset", detail: { key } });
    });
    await this.load();
  }

  async #rows(): Promise<Map<StoredSetting, string>> {
    try {
      const { rows } = await this.#db.query<{ key: string; value: string }>("SELECT key, value #>> '{}' AS value FROM server_settings ORDER BY key");
      return new Map(rows.flatMap((r) => (isStored(r.key) && typeof r.value === "string" ? [[r.key, r.value] as const] : [])));
    } catch (error) {
      // Before migration 021 (a server deployed ahead of its migration): no saved settings.
      if ((error as { code?: string }).code === "42P01") return new Map();
      throw error;
    }
  }

  #apply(rows: Map<StoredSetting, string>): void {
    if (rows.size === 0 && !this.#applied) return;
    const { profile, storedEnv } = this.#config;
    const env: Partial<Record<string, string>> = { ...storedEnv };
    const used = new Set<StoredSetting>();
    // Saved together, so checked together first: a pair like a Markdown limit and the transfer limit above it holds
    // only as a pair, whatever order the keys come in.
    try {
      limitsFrom({ ...env, ...Object.fromEntries(rows) }, profile);
      Object.assign(env, Object.fromEntries(rows));
      for (const key of rows.keys()) used.add(key);
    } catch {
      // Some value no longer parses (the environment changed under it): one at a time, the bad ones skipped.
    }
    if (used.size < rows.size) for (const [key, value] of rows) {
      // A value that no longer parses is skipped, never a stopped server.
      try {
        limitsFrom({ ...env, [key]: value }, profile);
        env[key] = value;
        used.add(key);
      } catch (error) {
        this.#log.warn({ setting: key, err: { message: (error as Error).message } }, "stored setting ignored");
      }
    }
    const { switches, signupLimitPerIp, ...limits } = limitsFrom(env, profile);
    const switchedBy = new Map(Object.entries(SWITCHES).map(([name, capability]) => [capability as string, name as StoredSetting]));
    const capabilities = DEFAULT_CAPABILITIES.filter((c) => {
      const name = switchedBy.get(c);
      return name !== undefined && used.has(name) ? switches[c] === true : this.#baseCapabilities.includes(c);
    });
    Object.assign(this.#config, limits, { capabilities });
    // The sign-in routes hold this object, so it changes in place.
    if (this.#config.signIn) this.#config.signIn.signupLimitPerIp = signupLimitPerIp;
    this.#applied = used.size > 0;
    this.#saved = new Map([...rows].filter(([key]) => used.has(key)));
  }
}
