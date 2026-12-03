// Template placeholders (ADR-0051 rule 10): date, time and title filled with Obsidian's defaults or a pattern; unknown
// placeholders, unsupported patterns, Templater code and anything in code blocks or inline code left exactly as written.
import { describe, expect, it } from "vitest";
import { fillPlaceholders, parseFrontmatter } from "../src/index.ts";

const NOV_4 = new Date(2026, 10, 4, 9, 5); // a Wednesday

describe("fillPlaceholders", () => {
  const fill = (source: string) => fillPlaceholders(source, { now: NOV_4, title: "2026-11-04" });

  it("fills date, time and title with Obsidian's defaults, and custom patterns", () => {
    expect(fill("{{date}} {{time}} {{title}}")).toBe("2026-11-04 09:05 2026-11-04");
    expect(fill("{{date:dddd, D MMMM}} at {{time:h:mm A}}")).toBe("Wednesday, 4 November at 9:05 AM");
    expect(fill("{{ date }} {{date: YYYY }}")).toBe("2026-11-04 2026");
  });

  it("leaves unknown placeholders, unsupported patterns and Templater code exactly as written", () => {
    const text = "{{weather}} {{date:gggg}} {{title:x}} <% tp.date.now() %> {{date+1d}} {{{date}}";
    expect(fill(text)).toBe("{{weather}} {{date:gggg}} {{title:x}} <% tp.date.now() %> {{date+1d}} {2026-11-04");
  });

  it("leaves placeholders in fenced and inline code alone, and fills frontmatter", () => {
    const text = "---\ncreated: {{date}}\n---\n# {{title}}\n\n```\n{{date}}\n```\n\nUse `{{time}}` here: {{time}}.\n\n    {{date}}\n";
    expect(fill(text)).toBe("---\ncreated: 2026-11-04\n---\n# 2026-11-04\n\n```\n{{date}}\n```\n\nUse `{{time}}` here: 09:05.\n\n    {{date}}\n");
  });
});

describe("fillPlaceholders, more code", () => {
  const fill = (source: string) => fillPlaceholders(source, { now: NOV_4, title: "T" });
  it("leaves tilde fences, fences in lists and double-backtick spans alone", () => {
    const text = "~~~md\n{{title}}\n~~~\n\n- item\n\n  ```\n  {{date}}\n  ```\n\n``{{time}}`` {{title}}\n";
    expect(fill(text)).toBe("~~~md\n{{title}}\n~~~\n\n- item\n\n  ```\n  {{date}}\n  ```\n\n``{{time}}`` T\n");
  });
  it("changes nothing without placeholders", () => {
    const text = "# Plain\n\n{ { date } } and {date}\n";
    expect(fill(text)).toBe(text);
  });
});

describe("fillPlaceholders, a title in the frontmatter", () => {
  const title = `Bob's: "plan" \\ #1`;
  const fill = (source: string) => fillPlaceholders(source, { now: NOV_4, title });
  it.each([
    ["plain", "title: {{title}}"],
    ["plain, with more text", "title: Notes {{title}}"],
    ["double-quoted", 'title: "{{title}}"'],
    ["single-quoted", "title: '{{title}}'"],
    ["in a list", 'aliases: ["{{title}}"]'],
  ])("keeps the YAML valid when %s", (_, line) => {
    const out = fill(`---\n${line}\ndate: "{{date}}"\n---\n# {{title}}\n`);
    const parsed = parseFrontmatter(out);
    expect(parsed.error).toBeUndefined();
    const value = parsed.data["title"] ?? (parsed.data["aliases"] as string[])[0];
    expect(value).toBe(line.includes("Notes") ? `Notes ${title}` : title);
    expect(parsed.data["date"]).toBe("2026-11-04");
    expect(out.endsWith(`---\n# ${title}\n`)).toBe(true);
  });

  it("leaves a title that needs no quoting as it is", () => {
    expect(fillPlaceholders("---\ntitle: {{title}}\n---\n", { now: NOV_4, title: "Design sync" })).toBe("---\ntitle: Design sync\n---\n");
  });

  it("never fills placeholders that come in with the title", () => {
    expect(fillPlaceholders("---\ntitle: \"{{title}}\"\n---\n{{title}}", { now: NOV_4, title: "{{date}}" })).toBe('---\ntitle: "{{date}}"\n---\n{{date}}');
  });
});

describe("fillPlaceholders, titles YAML cannot hold as written (review of PR #98)", () => {
  const read = (source: string, title: string, key = "t") => {
    const parsed = parseFrontmatter(fillPlaceholders(source, { now: NOV_4, title }));
    expect(parsed.error).toBeUndefined();
    return parsed.data[key];
  };
  it.each([
    ["single-quoted", "t: '{{title}}'\n"],
    ["plain", "t: {{title}}\n"],
    ["plain, with more text", "t: x {{title}}\n"],
    ["a block", "t: |\n  {{title}}\nnext: 1\n"],
  ])("keeps a line break in the title when %s", (name, line) => {
    const value = read(`---\n${line}---\n`, "Line one\nLine two");
    const expected = name.includes("more") ? "x Line one\nLine two" : name === "a block" ? "Line one\nLine two\n" : "Line one\nLine two";
    expect(value).toBe(expected);
  });

  it("fills each placeholder once: a title holding {{title}} stays as it is", () => {
    for (const line of ["t: {{title}}\n", "t: '{{title}}'\n", 't: "{{title}}"\n', "t: |\n  {{title}}\n"]) {
      expect(String(read(`---\n${line}---\n`, "{{title}} 2")).trimEnd()).toBe("{{title}} 2");
    }
    expect(fillPlaceholders("---\nt: {{title}}\n---\n# {{title}}\n", { now: NOV_4, title: "{{title}}" })).toContain("# {{title}}\n");
  });
});
