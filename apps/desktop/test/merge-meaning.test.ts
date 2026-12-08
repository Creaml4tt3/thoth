import { describe, expect, it } from "vitest";
import type { SearchHit } from "@thoth/local-store";
import { mergeMeaning } from "../src/features/shell/merge-meaning.ts";

const hit = (path: string, more: Partial<SearchHit> = {}): SearchHit => ({ id: path, path, title: path, snippet: "", ...more });
const [a, b, c] = [hit("a.md"), hit("b.md"), hit("c.md")];
const m = hit("m.md", { meaningOnly: true });

describe("mergeMeaning", () => {
  it("not moved: takes the fused order and the highlight follows its path", () => {
    expect(mergeMeaning([a, b], [b, m, a], { moved: false, highlighted: "a.md" })).toEqual({ hits: [b, m, a], active: 2 });
  });
  it("moved: keeps the shown order, appends the new hits, keeps the highlight", () => {
    expect(mergeMeaning([a, b], [b, m, a], { moved: true, highlighted: "b.md" })).toEqual({ hits: [a, b, m], active: 1 });
  });
  it("not moved but the highlighted page is not in the fused answer: nothing is reordered", () => {
    expect(mergeMeaning([a, b], [b, m], { moved: false, highlighted: "a.md" })).toEqual({ hits: [a, b, m], active: 0 });
  });
  it("nothing highlighted: the first row", () => {
    expect(mergeMeaning([], [m], { moved: false })).toEqual({ hits: [m], active: 0 });
  });
  it("an answer with nothing new changes nothing", () => {
    expect(mergeMeaning([a, b, c], [a, b], { moved: true, highlighted: "c.md" })).toEqual({ hits: [a, b, c], active: 2 });
  });
});
