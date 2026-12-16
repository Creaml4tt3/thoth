/**
 * ADR-0067 rules 5 and 19 in what operators copy: the published compose files pass the password variables through, and
 * the self-host guides' nginx sample terminates TLS, redirects HTTP to PUBLIC_URL's authority and keeps the port in Host.
 * (Text checks; compose.test.ts from #165 parses the files as YAML for the published ports.)
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

/** The `server` service's `environment:` block of a compose file, as its lines. */
function serverEnvironment(compose: string): string[] {
  const server = compose.slice(compose.indexOf("\n  server:\n"));
  const start = server.indexOf("\n    environment:\n");
  expect(start, "server environment").toBeGreaterThan(0);
  const lines: string[] = [];
  for (const line of server.slice(start + "\n    environment:\n".length).split("\n")) {
    if (!line.startsWith("      ")) break;
    lines.push(line.trim());
  }
  return lines;
}

describe("deploying password sign-in (ADR-0067)", () => {
  it("both published compose files pass the password variables through", () => {
    for (const file of ["compose.yaml", "compose.pglite.yaml"]) {
      const env = serverEnvironment(read(file));
      for (const line of ["PASSWORD_SIGNIN: ${THOTH_PASSWORD_SIGNIN:-}", "ADMIN_USERNAME: ${THOTH_ADMIN_USERNAME:-}", "ADMIN_PASSWORD: ${THOTH_ADMIN_PASSWORD:-}"]) {
        expect(env.filter((l) => l === line), `${file}: ${line}`).toHaveLength(1);
      }
    }
    // compose.external.yaml passes all of server.env; its example names them, commented out.
    const example = read("server.env.example");
    for (const name of ["PASSWORD_SIGNIN", "ADMIN_USERNAME", "ADMIN_PASSWORD"]) expect(example).toMatch(new RegExp(`^# ?${name}=`, "m"));
  });

  it("the nginx sample redirects to the PUBLIC_URL authority", () => {
    for (const guide of ["docs/deploy/self-host.md", "docs/deploy/self-host.th.md"]) {
      const blocks = [...read(guide).matchAll(/```nginx\n([\s\S]*?)```/g)].map((m) => m[1]!);
      expect(blocks, guide).toHaveLength(1);
      const nginx = blocks[0]!;
      // Never `$host`: it drops a non-default port.
      expect(nginx, guide).not.toMatch(/\$host\b/);
      const plain = /server \{\n\tlisten 80;\n\tlisten \[::\]:80;\n\tserver_name ([^;\n]+);\n\treturn 301 (https:\/\/[^$\s]+)\$request_uri;\n\}/.exec(nginx);
      expect(plain, `${guide}: a port-80 server that only redirects`).not.toBeNull();
      // PUBLIC_URL's authority written out (the guide says to replace it with yours, port included), never a variable.
      expect(plain![2]).toBe("https://thoth.example.org");
      expect(nginx).toContain("listen 443 ssl;");
      expect(nginx).toContain("proxy_set_header Host $http_host;");
      expect(nginx).toContain("proxy_set_header X-Forwarded-Proto https;");
      // Overwritten with the peer: clientIp() takes X-Real-IP as is once TRUST_PROXY is on.
      expect(nginx).toContain("proxy_set_header X-Real-IP $remote_addr;");
    }
  });
});
