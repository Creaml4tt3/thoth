/**
 * Meaning search's state for one window (Phase 2): the host keeps one download for the whole app and sends its status
 * to every window (`module.meaning.progress`); the memory fill's progress comes as `meaning.fill.progress`. This mirrors
 * both for Settings → Modules, and keeps the code of the last refused call so the card can say why.
 */
import type { MeaningModule, MeaningModuleStatus } from "@thoth/platform";

export interface MeaningCardState {
  /** null until the host answered. */
  status: MeaningModuleStatus | null;
  /** The host's code for the last refused call (`MODULE_BUSY`, …); cleared by the next call that works. */
  error: string | null;
  /** Memories made ready so far; null when no fill is running. */
  fill: { done: number; total: number } | null;
}

export interface MeaningCardService {
  subscribe(listener: () => void): () => void;
  getState(): MeaningCardState;
  refresh(): Promise<void>;
  install(): Promise<void>;
  cancel(): Promise<void>;
  remove(): Promise<void>;
  setAutoUpdate(on: boolean): Promise<void>;
}

/** A fill that sends nothing for this long has stopped (the host gives up at its first failure and says nothing). */
const FILL_STALE_MS = 15_000;

/** The host's codes for a module that does not work; each has its text in `modules.errors`. */
export const MODULE_FAILURES: ReadonlySet<string> = new Set(["MEANING_FAILED", "MEANING_CHANGED", "MEANING_NOT_INSTALLED"]);

const codeOf = (error: unknown): string => (typeof (error as { code?: unknown })?.code === "string" ? (error as { code: string }).code : "MEANING_FAILED");

export function createMeaningCardService(host: MeaningModule): MeaningCardService {
  let state: MeaningCardState = { status: null, error: null, fill: null };
  const listeners = new Set<() => void>();
  const set = (next: Partial<MeaningCardState>) => {
    state = { ...state, ...next };
    for (const l of listeners) l();
  };
  const run = async (call: Promise<MeaningModuleStatus>) => {
    try {
      set({ status: await call, error: null });
    } catch (error) {
      // A refused call keeps the last status: the next event or refresh brings the host's.
      set({ error: codeOf(error) });
    }
  };
  let stale: ReturnType<typeof setTimeout> | undefined;
  const stops: (() => void)[] = [];
  const start = () => {
    void host.onProgress((status) => set({ status, ...(status.installed === null ? { fill: null } : {}) })).then((off) => (listeners.size ? stops.push(off) : off()));
    void host
      .onFillProgress(({ done, total, failed }) => {
        clearTimeout(stale);
        // The host's last word on a fill that stopped on an error: the line goes now; a module failure is said as the card says a refused call.
        if (failed) return set({ fill: null, ...(MODULE_FAILURES.has(failed) ? { error: failed } : {}) });
        if (done >= total) return set({ fill: null });
        stale = setTimeout(() => set({ fill: null }), FILL_STALE_MS);
        set({ fill: { done, total } });
      })
      .then((off) => (listeners.size ? stops.push(off) : off()));
  };
  return {
    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1) start();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          clearTimeout(stale);
          for (const off of stops.splice(0)) off();
        }
      };
    },
    getState: () => state,
    refresh: () => run(host.status()),
    install: () => run(host.install()),
    cancel: () => run(host.cancel()),
    remove: () => run(host.remove()),
    setAutoUpdate: (on) => run(host.setAutoUpdate(on)),
  };
}
