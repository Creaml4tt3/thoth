/**
 * Runs `mentionMatcher` for the Board's Memory layer: in a worker above 300 pages, so a big Space never matches on the
 * UI thread; on this thread for small ones. A worker that fails gives no mentions (the layer shows real links only),
 * and never falls back to matching here. Results older than the last request are dropped (null).
 */
import { mentionMatcher, type MentionRequest, type MentionResult } from "./memory-model.ts";

const WORKER_ABOVE = 300;

export interface MentionRunner {
  run(request: Omit<MentionRequest, "id">): Promise<MentionResult["byPath"] | null>;
  close(): void;
}

export function mentionRunner(pages: number): MentionRunner {
  let last = 0;
  const fresh = (id: number, byPath: MentionResult["byPath"]) => (id === last ? byPath : null);
  if (pages <= WORKER_ABOVE || typeof Worker === "undefined") {
    const match = mentionMatcher();
    return { run: async (request) => fresh(++last, match({ ...request, id: last }).byPath), close: () => undefined };
  }
  let worker: Worker | null = null;
  try {
    worker = new Worker(new URL("./mention.worker.ts", import.meta.url), { type: "module" });
  } catch {
    worker = null;
  }
  const waiting = new Map<number, (byPath: MentionResult["byPath"]) => void>();
  const failAll = () => {
    worker?.terminate();
    worker = null;
    for (const done of waiting.values()) done(new Map());
    waiting.clear();
  };
  if (worker) {
    worker.onmessage = (e: MessageEvent<MentionResult>) => {
      waiting.get(e.data.id)?.(e.data.byPath);
      waiting.delete(e.data.id);
    };
    worker.onerror = failAll;
    worker.onmessageerror = failAll;
  }
  return {
    run: (request) => {
      const id = ++last;
      if (!worker) return Promise.resolve(fresh(id, new Map()));
      return new Promise((resolve) => {
        waiting.set(id, (byPath) => resolve(fresh(id, byPath)));
        try {
          worker!.postMessage({ ...request, id });
        } catch {
          failAll();
        }
      });
    },
    close: () => {
      worker?.terminate();
      worker = null;
      waiting.clear();
    },
  };
}
