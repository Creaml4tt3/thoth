/**
 * ADR-0067 rule 15: how long one password hash takes on this machine, and the process's peak memory, with the
 * parameters the server writes. Run it where the server will run, e.g. in the image limited like a small VPS:
 *   podman run --rm --cpus=1 --memory=1g -v "$PWD/apps/server/scripts:/app/apps/server/scripts:ro" <image> node scripts/bench-scrypt.ts
 * If one hash takes over 1 second, the ADR's fallback is N = 2^15, r = 8, p = 3.
 */
import { HashQueue, SCRYPT_PARAMS, hashPassword } from "../src/password.ts";

const queue = new HashQueue(2, 16);
let peak = 0;
const sample = setInterval(() => (peak = Math.max(peak, process.memoryUsage().rss)), 5);
const pw = "a benchmark password of reasonable length";

const serial: number[] = [];
for (let i = 0; i < 10; i++) {
  const t = performance.now();
  await hashPassword(pw, queue);
  serial.push(performance.now() - t);
}
const t = performance.now();
await Promise.all([hashPassword(pw, queue), hashPassword(pw, queue)]);
const pair = performance.now() - t;
clearInterval(sample);
peak = Math.max(peak, process.memoryUsage().rss);

serial.sort((a, b) => a - b);
const mib = (b: number) => (b / 2 ** 20).toFixed(0);
console.log(JSON.stringify({ params: SCRYPT_PARAMS, cpus: (await import("node:os")).availableParallelism(), oneHashMs: { min: Math.round(serial[0]!), median: Math.round(serial[5]!), max: Math.round(serial[9]!) }, twoAtOnceMs: Math.round(pair), peakRssMiB: Number(mib(peak)) }));
