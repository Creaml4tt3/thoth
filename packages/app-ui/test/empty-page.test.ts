// An empty page (ADR-0060 rule 4): frontmatter with nothing but thoth_id, and a body that is nothing or one H1.
import { expect, it } from "vitest";
import { isEmptyPage } from "../src/templates/empty-page.ts";

it("is empty with no text, one level-1 heading, and only a thoth_id in the frontmatter", () => {
  for (const text of ["", "\n", "# A\n", "# A", "#   Untitled 2  \n\n", "---\nthoth_id: 01ABC\n---\n# A\n\n", "---\n---\n# A\n", "\uFEFF# A\n", "# A\r\n"]) expect(isEmptyPage(text), JSON.stringify(text)).toBe(true);
});

it("is not empty with properties of the person's own, more text, or another heading", () => {
  for (const text of ["---\nx: 1\n---\n# A\n", "---\nthoth_id: 1\ntags: [a]\n---\n", "# A\nb", "## A", " x", "x", "# A\n![](p.png)", "# A\n# B", "# A\n\n- ", "---\nbroken: [\n---\n# A\n", "    # important\n", "# A\n\n    # important\n", "---\n# a note of mine\n---\n# A\n", "---\nthoth_id: 1 # mine\n---\n", "Title\n===\n"])
    expect(isEmptyPage(text), JSON.stringify(text)).toBe(false);
});
