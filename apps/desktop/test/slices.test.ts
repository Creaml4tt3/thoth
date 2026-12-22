// Share as image: where a laid-out page is cut into pictures. Cuts fall between blocks or on line tops, a tall image is
// shrunk (never below 0.6) or cut with "continued", and the slices never overlap and cover everything.
import { describe, expect, it } from "vitest";
import { MIN_SCALE, slicePage, type Block, type Slice } from "../src/features/export/slices.ts";

/** Each slice starts where the one before ended, from the first block's top to the last block's bottom. */
function expectCovers(slices: readonly Slice[], blocks: readonly Block[]) {
  expect(slices[0]!.from).toBe(blocks[0]!.top);
  for (let i = 1; i < slices.length; i++) expect(slices[i]!.from).toBe(slices[i - 1]!.to);
  for (const s of slices) expect(s.to).toBeGreaterThan(s.from);
  const last = blocks.at(-1)!;
  expect(slices.at(-1)!.to).toBe(last.top + last.height);
}

describe("slicePage", () => {
  it("cuts between blocks: three of 400 px on a 1000 px page make 2 slices, cut before the third", () => {
    const blocks: Block[] = [0, 400, 800].map((top) => ({ top, height: 400, kind: "text" }));
    const { slices, tooMany } = slicePage(blocks, 1000);
    expect(slices).toEqual([
      { from: 0, to: 800 },
      { from: 800, to: 1200 },
    ]);
    expect(tooMany).toBe(false);
  });

  it("never leaves headings alone at a picture's end: they go with the block after them", () => {
    const blocks: Block[] = [
      { top: 0, height: 700, kind: "text" },
      { top: 720, height: 40, kind: "text", heading: true },
      { top: 780, height: 40, kind: "text", heading: true },
      { top: 840, height: 400, kind: "code" },
    ];
    expect(slicePage(blocks, 1000).slices).toEqual([
      { from: 0, to: 720 },
      { from: 720, to: 1240 },
    ]);
    // Together too tall for one picture: the cut stays after the headings.
    const tall: Block[] = [blocks[0]!, blocks[1]!, { top: 780, height: 990, kind: "code" }];
    expect(slicePage(tall, 1000).slices[0]).toEqual({ from: 0, to: 780 });
  });

  it("moves only the headings that fit with the block after them, so no picture holds headings alone", () => {
    const blocks: Block[] = [
      { top: 0, height: 500, kind: "text" },
      { top: 520, height: 36, kind: "text", heading: true },
      { top: 576, height: 27, kind: "text", heading: true },
      { top: 613, height: 500, kind: "text" },
    ];
    expect(slicePage(blocks, 583).slices).toEqual([
      { from: 0, to: 576 },
      { from: 576, to: 1113 },
    ]);
  });

  it("starts a long text block on the next picture, with its heading, when not even one line of it fits", () => {
    const lines = Array.from({ length: 73 }, (_, i) => 587 + i * 27);
    const blocks: Block[] = [
      { top: 0, height: 480, kind: "text" },
      { top: 500, height: 40, kind: "text", heading: true },
      { top: 560, height: 2000, kind: "list", lines },
    ];
    const { slices } = slicePage(blocks, 583);
    expect(slices[0]).toEqual({ from: 0, to: 500 });
    for (const s of slices.slice(2)) expect(lines).toContain(s.from);
    expectCovers(slices, blocks);
  });

  it("cuts a long text block on its line tops only", () => {
    const lines = Array.from({ length: 2500 / 30 + 1 }, (_, i) => i * 30).filter((t) => t < 2500);
    const blocks: Block[] = [{ top: 0, height: 2500, kind: "text", lines }];
    const { slices } = slicePage(blocks, 1000);
    expect(slices.length).toBe(3);
    for (const s of slices.slice(1)) expect(lines).toContain(s.from);
    for (const s of slices) expect(s.to - s.from).toBeLessThanOrEqual(1000);
    expectCovers(slices, blocks);
  });

  it("fills the picture before a long text block, instead of starting the block on a new one", () => {
    const lines = Array.from({ length: 80 }, (_, i) => 70 + i * 30);
    const blocks: Block[] = [
      { top: 0, height: 50, kind: "text" },
      { top: 70, height: 2400, kind: "list", lines },
    ];
    const { slices } = slicePage(blocks, 1000);
    expect(slices[0]!.to).toBeGreaterThan(900);
    for (const s of slices.slice(1)) expect(lines).toContain(s.from);
    expectCovers(slices, blocks);
  });

  it("cuts an image too tall to shrink, marking the slices after the first as continued", () => {
    const blocks: Block[] = [
      { top: 0, height: 100, kind: "text" },
      { top: 120, height: 4000, kind: "image" },
      { top: 4140, height: 100, kind: "text" },
    ];
    const { slices } = slicePage(blocks, 1000);
    expectCovers(slices, blocks);
    // Shrunk to MIN_SCALE first, then cut: every piece the same width, 1000 / 0.6 px of the image a picture.
    const image = slices.filter((s) => s.from >= 120 && s.from < 4120);
    expect(image).toHaveLength(3);
    expect(image[0]).toMatchObject({ from: 120 });
    expect(image[0]!.continued).toBeUndefined();
    for (const s of image) {
      expect(s.scale).toBe(MIN_SCALE);
      expect((s.to - s.from) * MIN_SCALE).toBeLessThanOrEqual(1000 + 1e-9);
    }
    for (const s of image.slice(1)) expect(s.continued).toBe(true);
    // The text after it starts a picture of its own, not "continued".
    expect(slices.at(-1)).toEqual({ from: 4120, to: 4240 });
  });

  it("shrinks an image a little too tall into one slice of its own", () => {
    const { slices } = slicePage([{ top: 0, height: 1500, kind: "image" }], 1000);
    expect(slices).toEqual([{ from: 0, to: 1500, scale: 1000 / 1500 }]);
  });

  it("shrinks a table a little too tall into one slice of its own", () => {
    const blocks: Block[] = [
      { top: 0, height: 300, kind: "text" },
      { top: 320, height: 1400, kind: "table", lines: Array.from({ length: 35 }, (_, i) => 320 + i * 40) },
    ];
    const { slices } = slicePage(blocks, 1000);
    expect(slices).toEqual([
      { from: 0, to: 320 },
      { from: 320, to: 1720, scale: 1000 / 1400 },
    ]);
  });

  it("cuts a table too tall to shrink on its row tops, marking the slices after the first as continued", () => {
    // Rows of 70 px: no cut can land at from + 1000 by chance.
    const rows = Array.from({ length: 50 }, (_, i) => 100 + i * 70);
    const blocks: Block[] = [
      { top: 0, height: 80, kind: "text" },
      { top: 100, height: 3500, kind: "table", lines: rows },
      { top: 3620, height: 60, kind: "text" },
    ];
    const { slices } = slicePage(blocks, 1000);
    expectCovers(slices, blocks);
    const table = slices.filter((s) => s.from >= 100 && s.from < 3600);
    expect(table.length).toBeGreaterThan(1);
    expect(table[0]).toMatchObject({ from: 100 });
    expect(table[0]!.continued).toBeUndefined();
    for (const s of table.slice(1)) {
      expect(s.continued).toBe(true);
      expect(rows).toContain(s.from);
    }
    for (const s of slices) {
      expect(s.scale).toBeUndefined();
      expect(s.to - s.from).toBeLessThanOrEqual(1000);
    }
  });

  it("cuts a single row taller than a page at the page's end", () => {
    const blocks: Block[] = [{ top: 0, height: 2400, kind: "table", lines: [0] }];
    const { slices } = slicePage(blocks, 1000);
    expect(slices.map((s) => [s.from, s.to, s.continued])).toEqual([
      [0, 1000, undefined],
      [1000, 2000, true],
      [2000, 2400, true],
    ]);
  });

  it("stops at 10 pictures and says the page needs more", () => {
    const blocks: Block[] = Array.from({ length: 11 }, (_, i) => ({ top: i * 1000, height: 1000, kind: "text" }));
    const { slices, tooMany } = slicePage(blocks, 1000);
    expect(tooMany).toBe(true);
    expect(slices.length).toBe(10);
  });

  it("makes nothing for an empty page", () => {
    expect(slicePage([], 1000)).toEqual({ slices: [], tooMany: false });
  });
});
