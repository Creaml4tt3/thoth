import { parseOne, type ParseInput, type ParseOutput, type ParsePool } from "@thoth/local-store";

/** No reply in this long: the worker is stuck, and the main thread parses its pages. */
const REPLY_MS = 30_000;
/**
 * This many worker failures with no fully answered chunk between them: workers do not work here (they never load, or
 * one hangs), so the pool stays in thread.
 */
const GIVE_UP_AFTER = 3;

/**
 * Hashes and parses the pages a reconcile reads in up to four module Web Workers, a `READ_MANY` chunk split evenly
 * across them. A worker that fails, sends what cannot be read, or does not answer in 30 s is replaced, and its pages are
 * parsed on the main thread: indexing never stops because of a worker. Without `Worker` (tests) it parses in thread.
 */
export function workerParsePool(): ParsePool {
  const size = Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));
  const workers: (Worker | undefined)[] = [];
  let seq = 0;
  let closed = false;
  let failures = 0;
  let warned = false;

  /** One sub-chunk on the main thread, after a worker failed; said once per pool, so a broken worker is noticed. */
  const fallback = (inputs: ParseInput[], why: unknown) => {
    if (!warned) {
      warned = true;
      console.warn("Thoth: a page parse worker failed; parsing on the main thread instead.", why);
    }
    failures++;
    return inputs.map(parseOne);
  };

  // The bytes are copied (structured clone), not transferred: the fallback needs them, and a transferred buffer is empty.
  const run = (slot: number, inputs: ParseInput[]) =>
    new Promise<ParseOutput[]>((resolve) => {
      let worker: Worker;
      try {
        worker = workers[slot] ??= new Worker(new URL("./parse.worker.ts", import.meta.url), { type: "module" });
      } catch (error) {
        resolve(fallback(inputs, error));
        return;
      }
      const id = ++seq;
      const settle = (outputs: ParseOutput[]) => {
        clearTimeout(timer);
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", fail);
        worker.removeEventListener("messageerror", fail);
        resolve(outputs);
      };
      const fail = (why: unknown) => {
        if (workers[slot] === worker) {
          worker.terminate();
          workers[slot] = undefined;
        }
        settle(fallback(inputs, why));
      };
      const onMessage = (event: MessageEvent<{ id: number; outputs: ParseOutput[] }>) => {
        if (event.data?.id !== id) return;
        if (!Array.isArray(event.data.outputs) || event.data.outputs.length !== inputs.length) return fail("a reply of the wrong length");
        settle(event.data.outputs);
      };
      const timer = setTimeout(() => fail(`no reply in ${REPLY_MS / 1000} s`), REPLY_MS);
      worker.addEventListener("message", onMessage);
      worker.addEventListener("error", fail);
      worker.addEventListener("messageerror", fail);
      try {
        worker.postMessage({ id, inputs });
      } catch (error) {
        fail(error);
      }
    });

  return {
    async parse(inputs) {
      if (closed || failures >= GIVE_UP_AFTER || inputs.length === 0 || typeof Worker === "undefined") return inputs.map(parseOne);
      const per = Math.ceil(inputs.length / size);
      const parts: Promise<ParseOutput[]>[] = [];
      const before = failures;
      for (let i = 0; i < inputs.length; i += per) parts.push(run(parts.length, inputs.slice(i, i + per)));
      const outputs = (await Promise.all(parts)).flat();
      // Only a chunk every worker answered starts the count again: a healthy worker must not hide a silent one (30 s a chunk).
      if (failures === before) failures = 0;
      return outputs;
    },
    close() {
      closed = true;
      for (const worker of workers) worker?.terminate();
      workers.length = 0;
    },
  };
}
