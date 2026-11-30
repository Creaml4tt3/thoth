/**
 * The Board's live memory queue (spec 2026-11-25 §3): what an agent saves or forgets while the Overview is open. An
 * event waits until the index has the memory's new version (path and hash: an update is not "there" until its new text
 * is), events within 300 ms come as one batch with one event per path, and a forget cancels a create still waiting. An
 * event the index never catches up with is dropped after 10 s.
 */

/** As the host's `mcp.memories` event gives it (`MemoryWritten`). */
export interface MemoryEvent {
  app: string;
  action: "created" | "updated" | "forgot";
  root: string;
  path: string;
  title: string;
  /** The version after the write; null for a forget. Absent from an older host: then the path alone is waited for. */
  afterHash?: string | null;
}

const BATCH_MS = 300;
const GIVE_UP_MS = 10_000;

export function memoryEventQueue(options: {
  root: string;
  /** The memory's version in the index now, or null when it is not there. */
  hashOf(path: string): string | null;
  apply(batch: MemoryEvent[]): void;
}): { push(e: MemoryEvent): void; indexed(): void; dispose(): void } {
  const waiting = new Map<string, { event: MemoryEvent; since: number }>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let alive = true;

  const ready = (e: MemoryEvent) => {
    if (e.action === "forgot") return true;
    const hash = options.hashOf(e.path);
    return hash !== null && (e.afterHash == null || hash === e.afterHash);
  };
  const flush = () => {
    timer = undefined;
    if (!alive) return;
    const now = Date.now();
    const batch: MemoryEvent[] = [];
    for (const [path, w] of waiting) {
      if (ready(w.event)) {
        batch.push(w.event);
        waiting.delete(path);
      } else if (now - w.since >= GIVE_UP_MS) waiting.delete(path);
    }
    if (batch.length) options.apply(batch);
    // What still waits is looked at again when the index changes (`indexed`), or given up on later.
    if (waiting.size && !timer) timer = setTimeout(flush, GIVE_UP_MS);
  };
  const soon = () => {
    if (!alive) return;
    clearTimeout(timer);
    timer = setTimeout(flush, BATCH_MS);
  };

  return {
    push(e) {
      if (!alive || e.root !== options.root) return;
      const earlier = waiting.get(e.path);
      // Saved and forgotten before it was ever shown: nothing to show, nothing to say.
      if (e.action === "forgot" && earlier?.event.action === "created") return void waiting.delete(e.path);
      // A create that is then updated is still new to this Board.
      const event = earlier?.event.action === "created" && e.action === "updated" ? { ...e, action: "created" as const } : e;
      waiting.set(e.path, { event, since: earlier?.since ?? Date.now() });
      soon();
    },
    indexed() {
      if (waiting.size) soon();
    },
    dispose() {
      alive = false;
      clearTimeout(timer);
      waiting.clear();
    },
  };
}
