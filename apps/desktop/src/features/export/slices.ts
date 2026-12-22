/**
 * Share as image (0.19.0): where a laid-out page is cut into pictures. `slicePage` is pure; `measureBlocks` reads the
 * laid-out export view it works from.
 */

/** A top-level block of the export view, in px from the view's top. `lines`: tops of the lines after the first (same px), for text-like blocks. */
export interface Block {
  top: number;
  height: number;
  kind: "text" | "code" | "list" | "image" | "table";
  lines?: number[];
  /** A heading goes to the next picture with the block after it, never alone at a picture's end. */
  heading?: boolean;
}

/** One picture: the px range [from, to) of the view it shows. `scale`: the range is drawn that much smaller to fit. */
export interface Slice {
  from: number;
  to: number;
  scale?: number;
  continued?: boolean;
}

/** An image or a table is never shrunk below this; past it, it is cut. */
export const MIN_SCALE = 0.6;

/**
 * Where to cut a laid-out page, `page` px of content per picture (after the mark and margins). Cuts fall between blocks,
 * else (a text-like block longer than a page) on a line top of it, else at the page's end. An image or a table taller
 * than a page gets a picture of its own, shrunk to fit when it needs no less than `MIN_SCALE`, else cut (an image shrunk
 * to `MIN_SCALE` first, a table on its row tops), the pictures after its first `continued`. Slices never overlap and leave out only gaps between blocks. A page that
 * needs more than `max` is cut again without keeping headings with their text; past `max` even so, the rest is dropped
 * and `tooMany` says so.
 */
export function slicePage(blocks: readonly Block[], page: number, max = 10): { slices: Slice[]; tooMany: boolean } {
  const slices: Slice[] = [];
  if (blocks.length === 0) return { slices, tooMany: false };
  let from = blocks[0]!.top;
  let continued = false;
  const cut = (to: number, scale?: number) => {
    slices.push({ from, to, ...(scale === undefined ? {} : { scale }), ...(continued ? { continued } : {}) });
    // The gap to the next block is never at a picture's top: it would make some pictures blank.
    from = Math.max(to, blocks.find((b) => b.top + b.height > to)?.top ?? to);
    continued = false;
  };
  // What must be in one picture of a block: all of it, or the first line of a text block longer than a picture.
  const needed = (b: Block) => (b.height > page && b.kind !== "image" && b.kind !== "table" && b.lines?.find((l) => l > b.top)) || b.top + b.height;
  // Where the picture for block `i` starts: at the headings right before it that fit with it. A heading
  // `i` counts with the block after it.
  const startOf = (i: number) => {
    let body = i;
    while (blocks[body]!.heading && blocks[body + 1]) body++;
    let at = blocks[i]!.top;
    const end = needed(blocks[body]!);
    for (let h = i - 1; h >= 0 && blocks[h]!.heading && blocks[h]!.top > from && end - blocks[h]!.top <= page; h--) at = blocks[h]!.top;
    return at;
  };
  for (const [i, b] of blocks.entries()) {
    const bottom = b.top + b.height;
    if (bottom - from <= page) continue;
    const whole = b.kind === "image" || b.kind === "table";
    // A block that fits on a picture, an image or a table starts the next one; a longer text block fills this one first.
    // A gap (a block's margin) never makes a slice longer than a page.
    if (b.top > from && (whole || b.height <= page)) cut(Math.min(startOf(i), from + page));
    if (bottom - from <= page) continue;
    if (whole && (bottom - from) * MIN_SCALE <= page) {
      cut(bottom, page / (bottom - from));
      continue;
    }
    // An image too tall even at MIN_SCALE: shrunk to it, then cut, so every piece is as wide and fewer pictures are made.
    if (b.kind === "image") {
      while (bottom > from) {
        const to = Math.min(from + page / MIN_SCALE, bottom);
        cut(to, MIN_SCALE);
        continued = to < bottom;
      }
      continue;
    }
    // Text on its line tops, a table on its row tops; before the block when its first line fits only on the next picture;
    // else at the page's end.
    while (bottom - from > page) {
      const at = (b.lines ?? []).filter((l) => l > from && l <= from + page).at(-1);
      cut(at ?? Math.min(b.top > from && needed(b) - b.top <= page ? startOf(i) : Infinity, from + page));
      if (whole) continued = true;
    }
  }
  const last = blocks.at(-1)!;
  const end = last.top + last.height;
  if (end > from) cut(end);
  if (slices.length > max && blocks.some((b) => b.heading)) return slicePage(blocks.map((b) => ({ ...b, heading: false })), page, max);
  return { slices: slices.slice(0, max), tooMany: slices.length > max };
}

const KINDS: Record<string, Block["kind"]> = { PRE: "code", UL: "list", OL: "list" };

/**
 * The `data-export-block` children of a laid-out export view that have a height, relative to its top. A block holding
 * only an image is "image"; a table's line tops are its rows' tops. For the others they are the tops of its lines of
 * text and its images. The first line's or row's top is left out: only padding or a border is above it.
 */
export function measureBlocks(view: HTMLElement): Block[] {
  const origin = view.getBoundingClientRect().top;
  return [...view.querySelectorAll<HTMLElement>("[data-export-block]")].flatMap((el): Block[] => {
    const box = el.getBoundingClientRect();
    if (box.height === 0) return [];
    const at = { top: box.top - origin, height: box.height };
    // A table is cut between rows only: a cell's line tops need not line up with its neighbours'.
    if (el.tagName === "TABLE") return [{ ...at, kind: "table", lines: [...el.querySelectorAll("tr")].slice(1).map((tr) => tr.getBoundingClientRect().top - origin) }];
    const image = (el.textContent ?? "").trim() === "" && el.querySelector("img, .export-image-placeholder") !== null;
    if (image) return [{ ...at, kind: "image" }];
    return [{ ...at, kind: KINDS[el.tagName] ?? "text", lines: lineTops(el).map((t) => t - origin), ...(/^H[1-6]$/.test(el.tagName) ? { heading: true } : {}) }];
  });
}

/** The tops of a block's lines after the first, in viewport px. */
function lineTops(el: HTMLElement): number[] {
  const leading = parseFloat(getComputedStyle(el).lineHeight) || 0;
  const range = document.createRange();
  const rects: DOMRect[] = [];
  const nodes = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = nodes.nextNode(); n; n = nodes.nextNode()) {
    if (n instanceof HTMLImageElement) rects.push(n.getBoundingClientRect());
    if (n.nodeType !== Node.TEXT_NODE) continue;
    range.selectNodeContents(n);
    if (typeof range.getClientRects === "function") rects.push(...range.getClientRects());
  }
  const middle = (r: DOMRect) => r.top + r.height / 2;
  // A text rect is the glyphs' box; its line's box starts half the leading higher, where Thai marks above can reach.
  const top = (r: DOMRect) => r.top - Math.max(0, leading - r.height) / 2;
  // Thai, Latin and code have different boxes on one line, so a line is the rects whose middles are close.
  const lines: { middle: number; top: number }[] = [];
  for (const r of rects.filter((r) => r.height > 0).sort((a, b) => middle(a) - middle(b))) {
    const line = lines.at(-1);
    if (line && middle(r) - line.middle < leading / 2) line.top = Math.min(line.top, top(r));
    else lines.push({ middle: middle(r), top: top(r) });
  }
  return lines.slice(1).map((l) => l.top);
}
