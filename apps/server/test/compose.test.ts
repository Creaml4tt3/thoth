import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..", "..", "..");

/** Every entry of every `ports:` list in a compose file. */
function publishedPorts(text: string): string[] {
  const out: string[] = [];
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    const list = /^(\s*)ports:\s*$/.exec(line);
    if (!list) return;
    for (let j = i + 1; j < lines.length; j++) {
      const item = /^\s*-\s*"?([^"#]*?)"?\s*(#.*)?$/.exec(lines[j]!);
      if (!item || lines[j]!.search(/\S/) <= list[1]!.length) break;
      out.push(item[1]!);
    }
  });
  return out;
}

// ADR-0067 (threat model, mitigation a): the published compose files reach the server only from this machine, so a
// plain-HTTP password form on a loopback origin never crosses a network. A proxy in front terminates TLS.
describe("the published compose files", () => {
  for (const file of ["compose.yaml", "compose.pglite.yaml", "compose.external.yaml"]) {
    it(`${file} publishes the server on 127.0.0.1 only`, () => {
      expect(publishedPorts(readFileSync(join(ROOT, file), "utf8"))).toEqual(["127.0.0.1:${THOTH_PORT:-8080}:8080"]);
    });
  }

  it("the check sees a port published on every address", () => {
    expect(publishedPorts("services:\n  server:\n    ports:\n      - \"8080:8080\"\n    volumes:\n      - x:/data\n")).toEqual(["8080:8080"]);
  });
});
