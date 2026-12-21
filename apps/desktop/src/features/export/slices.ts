/**
 * Share as image (0.19.0): where a laid-out page is cut into pictures. `slicePage` is pure; `measureBlocks` reads the
 * laid-out export view it works from.
 */

/** A top-level block of the export view, in px from the view's top. `lines`: line tops (same px), for text-like blocks. */
export interface Block {
  top: number;
  height: number;
  kind: "text" | "code" | "list" | "image" | "table";
  lines?: number[];
}

/** One picture: the px range [from, to) of the view it shows. `scale`: the range is drawn that much smaller to fit. */
export interface Slice {
  from: number;
  to: number;
  scale?: number;
  continued?: boolean;
}

/** An image is never shrunk below this; past it, it is cut. */
export const MIN_SCALE = 0.6;

/**
 * Where to cut a laid-out page, `page` px of content per picture (after the mark and margins). Cuts fall between blocks,
 * else (a text-like block longer than a page) on a line top of it (else, with no line to cut on, at the page's end). An image taller than a
 * page gets a picture of its own, shrunk to fit when it needs no less than `MIN_SCALE`, else cut, the pictures after its
 * first `continued`. Slices follow each other with no gap or overlap; past `max` the rest is dropped and `tooMany` says so.
 */
export function slicePage(blocks: readonly Block[], page: number, max = 10): { slices: Slice[]; tooMany: boolean } {
  const slices: Slice[] = [];
  if (blocks.length === 0) return { slices, tooMany: false };
  let from = blocks[0]!.top;
  let continued = false;
  const cut = (to: number, scale?: number) => {
    slices.push({ from, to, ...(scale === undefined ? {} : { scale }), ...(continued ? { continued } : {}) });
    from = to;
    continued = false;
  };
  for (const b of blocks) {
    const bottom = b.top + b.height;
    if (bottom - from <= page) continue;
    // A block that fits on a picture, or an image, starts the next one; a longer text block fills this one first. A gap
    // (a block's margin) never makes a slice longer than a page.
    if (b.top > from && (b.kind === "image" || b.height <= page)) cut(Math.min(b.top, from + page));
    if (bottom - from <= page) continue;
    if (b.kind === "image") {
      if ((bottom - from) * MIN_SCALE <= page) {
        cut(bottom, page / (bottom - from));
        continue;
      }
      while (bottom - from > page) {
        cut(from + page);
        continued = true;
      }
      continue;
    }
    while (bottom - from > page) {
      const at = (b.lines ?? []).filter((l) => l > from && l <= from + page).at(-1);
      cut(at ?? from + page);
    }
  }
  const last = blocks.at(-1)!;
  const end = last.top + last.height;
  if (end > from) cut(end);
  return { slices: slices.slice(0, max), tooMany: slices.length > max };
}

const KINDS: Record<string, Block["kind"]> = { PRE: "code", UL: "list", OL: "list", TABLE: "table" };

/**
 * The `data-export-block` children of a laid-out export view, relative to its top. A block holding only an image is
 * "image". For the others the line tops are the tops of the text's line boxes (`Range.getClientRects` over the block,
 * which also gives each list item's, row's and cell's own box), so a cut never runs through a line of text.
 */
export function measureBlocks(view: HTMLElement): Block[] {
  const origin = view.getBoundingClientRect().top;
  return [...view.querySelectorAll<HTMLElement>("[data-export-block]")].map((el) => {
    const box = el.getBoundingClientRect();
    const top = box.top - origin;
    const image = (el.textContent ?? "").trim() === "" && el.querySelector("img, .export-image-placeholder") !== null;
    if (image) return { top, height: box.height, kind: "image" };
    const range = document.createRange();
    range.selectNodeContents(el);
    const rects = typeof range.getClientRects === "function" ? [...range.getClientRects()] : [];
    const lines = [...new Set(rects.map((r) => r.top - origin).filter((t) => t > top && t < top + box.height))].sort((a, b) => a - b);
    return { top, height: box.height, kind: KINDS[el.tagName] ?? "text", lines };
  });
}
