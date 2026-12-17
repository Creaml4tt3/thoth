import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const LOOPBACK = "127.0.0.1:${THOTH_PORT:-8080}:8080";

/** Every published port of every service, as `<service> <mapping>`; the long syntax is written back in short form. */
function publishedPorts(text: string): string[] {
  const services = (parse(text) as { services?: Record<string, { ports?: unknown[] } | null> }).services ?? {};
  return Object.entries(services).flatMap(([name, service]) =>
    (service?.ports ?? []).map((port) => {
      if (typeof port === "string" || typeof port === "number") return `${name} ${port}`;
      const p = port as { host_ip?: string; published?: string | number; target?: string | number };
      return `${name} ${p.host_ip ?? ""}:${p.published ?? ""}:${p.target ?? ""}`;
    }),
  );
}

// ADR-0067 (threat model, mitigation a): the published compose files reach the server only from this machine, so a
// plain-HTTP password form on a loopback origin never crosses a network. A proxy in front terminates TLS.
describe("the published compose files", () => {
  for (const file of ["compose.yaml", "compose.pglite.yaml", "compose.external.yaml"]) {
    it(`${file} publishes one port, the server's, on 127.0.0.1 only`, () => {
      expect(publishedPorts(readFileSync(join(ROOT, file), "utf8"))).toEqual([`server ${LOOPBACK}`]);
    });
  }

  it("the check sees a second mapping after a comment", () => {
    expect(publishedPorts(`services:\n  server:\n    ports:\n      - "${LOOPBACK}"\n      # the admin port\n      - "9090:9090"\n`)).toEqual([`server ${LOOPBACK}`, "server 9090:9090"]);
  });

  it("the check sees a port published on every address, and the long syntax without host_ip", () => {
    expect(publishedPorts('services:\n  server:\n    ports:\n      - "8080:8080"\n    volumes:\n      - x:/data\n')).toEqual(["server 8080:8080"]);
    expect(publishedPorts("services:\n  db:\n    ports:\n      - target: 5432\n        published: 5432\n")).toEqual(["db :5432:5432"]);
  });
});
