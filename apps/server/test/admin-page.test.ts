import { describe, expect, it } from "vitest";
import { ADMIN_CSP, SECTIONS, limitsPage, usersPage } from "../src/admin-page/html.ts";
import { LIMITS, limitRows, readableBytes } from "../src/admin-page/limits.ts";
import { STORED_SETTINGS, type StoredSetting } from "../src/config.ts";
import { adminCsrfFor } from "../src/routes/admin-pages.ts";

const signed = { name: "Ada <Admin>", csrf: "a".repeat(64), userId: "usr_me" };
const none = new Map<StoredSetting, string>();

describe("admin page limits (ADR-0065 rules 9 and 10)", () => {
  it("covers every stored setting exactly once", () => {
    expect(Object.keys(LIMITS).sort()).toEqual([...STORED_SETTINGS].sort());
    expect(limitRows({ storedEnv: {}, profile: "default" }, none).map((r) => r.key)).toHaveLength(STORED_SETTINGS.length);
  });

  it("names the source: saved over env over trial over none", () => {
    const row = (rows: ReturnType<typeof limitRows>, key: StoredSetting) => rows.find((r) => r.key === key)!;
    const plain = limitRows({ storedEnv: {}, profile: "default" }, none);
    expect(row(plain, "MAX_PAGES_PER_WORKSPACE")).toMatchObject({ value: "unlimited", source: "none", group: "Quotas" });
    expect(row(plain, "MAX_MARKDOWN_BYTES")).toMatchObject({ value: "1048576", source: "none", bytes: true });
    expect(row(plain, "FEEDBACK")).toMatchObject({ value: "on", source: "none", isSwitch: true });

    const trial = limitRows({ storedEnv: {}, profile: "trial" }, none);
    expect(row(trial, "MAX_PAGES_PER_WORKSPACE")).toMatchObject({ value: "200", source: "trial" });
    expect(row(trial, "RATE_LIMIT_WINDOW_SECONDS")).toMatchObject({ value: "60", source: "none" });

    const env = limitRows({ storedEnv: { MAX_PAGES_PER_WORKSPACE: "50", FEEDBACK: "off" }, profile: "trial" }, none);
    expect(row(env, "MAX_PAGES_PER_WORKSPACE")).toMatchObject({ value: "50", source: "env" });
    expect(row(env, "FEEDBACK")).toMatchObject({ value: "off", source: "env" });

    const saved = limitRows({ storedEnv: { MAX_PAGES_PER_WORKSPACE: "50" }, profile: "trial" }, new Map([["MAX_PAGES_PER_WORKSPACE", "unlimited"]]));
    expect(row(saved, "MAX_PAGES_PER_WORKSPACE")).toMatchObject({ value: "unlimited", source: "saved" });
  });

  it("readable sizes", () => {
    expect(readableBytes(512)).toBe("512 bytes");
    expect(readableBytes(1_048_576)).toBe("1 MiB");
    expect(readableBytes(26_214_400)).toBe("25 MiB");
    expect(readableBytes(1536)).toBe("1.5 KiB");
  });
});

describe("admin page HTML", () => {
  it("escapes every value and ties errors to their field", () => {
    const html = usersPage(signed, { message: "Created <x>" }, { users: [{ id: "usr_1", name: '<img src=x onerror="1">', username: null, tokens: 0, email: "a@b.c", createdAt: new Date(0), admin: false, disabled: false }], page: 1, hasNext: false, errors: { "delete-usr_1": "Nope <b>" } });
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x onerror=&quot;1&quot;&gt;");
    expect(html).toContain("Created &lt;x&gt;");
    expect(html).toContain("Ada &lt;Admin&gt;");
    expect(html).toContain('aria-describedby="delete-usr_1-error"');
    expect(html).toContain("<details class=\"admin-danger\" open>");
    expect(html).toContain('<th scope="col">Name</th>');
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
  });

  it("a limit's error sits under its field", () => {
    const rows = limitRows({ storedEnv: {}, profile: "default" }, none);
    const html = limitsPage(signed, null, { rows, errors: { "limit-MAX_ACCOUNTS": "MAX_ACCOUNTS must be <ok>" }, values: { MAX_ACCOUNTS: "x" } });
    expect(html).toContain('id="limit-MAX_ACCOUNTS" name="value" type="text" value="x"');
    expect(html).toContain('aria-describedby="limit-MAX_ACCOUNTS-error" aria-invalid="true"');
    expect(html).toContain("MAX_ACCOUNTS must be &lt;ok&gt;");
  });

  it("the CSP allows only same-origin resources and forms, no framing", () => {
    expect(ADMIN_CSP).toContain("default-src 'none'");
    expect(ADMIN_CSP).toContain("frame-ancestors 'none'");
    expect(ADMIN_CSP).not.toContain("unsafe");
    expect(SECTIONS.map((s) => s.path)).toEqual(["/admin", "/admin/users", "/admin/workspaces", "/admin/tokens", "/admin/limits", "/admin/feedback", "/admin/maintenance", "/admin/backup"]);
  });

  it("the CSRF value is derived from the session secret, not equal to it", () => {
    expect(adminCsrfFor("s1")).toMatch(/^[0-9a-f]{64}$/);
    expect(adminCsrfFor("s1")).not.toBe(adminCsrfFor("s2"));
    expect(adminCsrfFor("s1")).not.toContain("s1");
  });
});
