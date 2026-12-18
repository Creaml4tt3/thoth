import { parseOne, type ParseInput, type ParseOutput, type ParsePool } from "@thoth/local-store";

/** No reply in this long: the worker is stuck, and the main thread parses its pages. */
const REPLY_MS = 30_000;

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

  // The bytes are copied (structured clone), not transferred: the fallback needs them, and a transferred buffer is empty.
  const run = (slot: number, inputs: ParseInput[]) =>
    new Promise<ParseOutput[]>((resolve) => {
      let worker: Worker;
      try {
        worker = workers[slot] ??= new Worker(new URL("./parse.worker.ts", import.meta.url), { type: "module" });
      } catch {
        resolve(inputs.map(parseOne));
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
      const fail = () => {
        if (workers[slot] === worker) {
          worker.terminate();
          workers[slot] = undefined;
        }
        settle(inputs.map(parseOne));
      };
      const onMessage = (event: MessageEvent<{ id: number; outputs: ParseOutput[] }>) => {
        if (event.data?.id !== id) return;
        if (Array.isArray(event.data.outputs) && event.data.outputs.length === inputs.length) settle(event.data.outputs);
        else fail();
      };
      const timer = setTimeout(fail, REPLY_MS);
      worker.addEventListener("message", onMessage);
      worker.addEventListener("error", fail);
      worker.addEventListener("messageerror", fail);
      try {
        worker.postMessage({ id, inputs });
      } catch {
        fail();
      }
    });

  return {
    async parse(inputs) {
      if (closed || inputs.length === 0 || typeof Worker === "undefined") return inputs.map(parseOne);
      const per = Math.ceil(inputs.length / size);
      const parts: Promise<ParseOutput[]>[] = [];
      for (let i = 0; i < inputs.length; i += per) parts.push(run(parts.length, inputs.slice(i, i + per)));
      return (await Promise.all(parts)).flat();
    },
    close() {
      closed = true;
      for (const worker of workers) worker?.terminate();
      workers.length = 0;
    },
  };
}
