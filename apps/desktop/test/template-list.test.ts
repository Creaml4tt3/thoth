// @vitest-environment jsdom
// The template list (spec 2026-12-03 §1 rule 1, §3 rules 1 and 5): pages in Templates/ and the starters nobody has
// yet, under either language's name; nothing else in the folder, nothing outside it.
import { afterEach, describe, expect, it } from "vitest";
import { templateItems } from "../src/features/templates/list.ts";
import { setStartersHidden, startersHidden } from "../src/features/templates/hidden.ts";

const pages = (...paths: string[]) => paths.map((path) => ({ path }));
const names = (items: ReturnType<typeof templateItems>) => items.map((i) => (i.kind === "page" ? `page:${i.name}${i.folder ? `·${i.folder}` : ""}` : `starter:${i.starter.id}`));
const ALL = ["starter:meeting", "starter:daily", "starter:project", "starter:weekly", "starter:person", "starter:reading", "starter:todo"];

describe("templateItems", () => {
  it("lists the starters in order when the folder is empty", () => {
    expect(names(templateItems([], "en", false))).toEqual(ALL);
    expect(templateItems([], "th", false)[0]).toMatchObject({ name: "บันทึกการประชุม", description: "วาระ บันทึก ข้อสรุป และงานที่ต้องทำ" });
  });

  it("lists own pages first, by name, with their subfolder; leaves out other files and folders", () => {
    const list = templateItems(pages("Templates/Work/Retro.md", "Templates/Brief.md", "TemplatesX/a.md", "Templates/b.canvas", "Templates/c.png", "Notes/Templates/d.md"), "en", false);
    expect(names(list)).toEqual(["page:Brief", "page:Retro·Work", ...ALL]);
  });

  it("a page with a starter's English or Thai name hides that starter, in any case or Unicode form, in both languages", () => {
    for (const lang of ["en", "th"] as const) {
      expect(names(templateItems(pages("templates/meeting notes.md"), lang, false))).toEqual(["page:meeting notes", ...ALL.filter((n) => n !== "starter:meeting")]);
      expect(names(templateItems(pages("Templates/บันทึกการประชุม.md"), lang, false)).filter((n) => n.startsWith("starter"))).toEqual(ALL.filter((n) => n !== "starter:meeting"));
      expect(names(templateItems(pages("TEMPLATES/MEETING NOTES.md"), lang, false))).not.toContain("starter:meeting");
      expect(names(templateItems(pages("Templates/Daily.md"), lang, false))).not.toContain("starter:daily");
    }
    // A page of that name in a subfolder is the person's own, not the starter's file.
    expect(names(templateItems(pages("Templates/Work/Person.md"), "en", false))).toContain("starter:person");
  });

  it("hidden starters leave only the pages", () => {
    expect(names(templateItems(pages("Templates/A.md"), "en", true))).toEqual(["page:A"]);
    expect(templateItems([], "en", true)).toEqual([]);
  });
});

describe("hidden starters", () => {
  afterEach(() => localStorage.clear());
  it("are remembered per Private Space", () => {
    expect(startersHidden("/a")).toBe(false);
    setStartersHidden("/a", true);
    expect([startersHidden("/a"), startersHidden("/b")]).toEqual([true, false]);
    setStartersHidden("/a", false);
    expect(startersHidden("/a")).toBe(false);
  });
});
