import { parseOne, type ParseInput } from "@thoth/local-store";

/** Hashes and parses the pages the reconcile read, off the main thread (worker-parse-pool.ts). */
self.addEventListener("message", (event: MessageEvent<{ id: number; inputs: ParseInput[] }>) => {
  self.postMessage({ id: event.data.id, outputs: event.data.inputs.map(parseOne) });
});
