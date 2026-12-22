// @vitest-environment jsdom
// Share as image, the dialog: it measures the off-screen view, cuts it, draws each slice (drawSlice is mocked and gives
// a 1080 × 1350 PNG: jsdom cannot draw; the real drawing is the e2e test's), and Save/Copy ask the export service again.
import { crc32, deflateSync } from "node:zlib";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExportRefused, type ExportService } from "../src/features/export/export-service.ts";
import type { ExportPage } from "../src/features/export/ExportView.tsx";
import { ShareImageDialog } from "../src/features/export/ShareImageDialog.tsx";

/** A real (all-black, 1 bit grey) PNG of that size. */
function png(width: number, height: number): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const out = Buffer.alloc(8 + data.length + 4);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 1; // bit depth; colour type 0 (grey), no interlace
  const row = Buffer.alloc(1 + Math.ceil(width / 8));
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return new Uint8Array(Buffer.concat([signature, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))), chunk("IEND", Buffer.alloc(0))]));
}

/** Width and height from a PNG's IHDR, after checking the signature. */
function pngSize(bytes: Uint8Array): { width: number; height: number } {
  const b = Buffer.from(bytes);
  expect([...b.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  expect(b.subarray(12, 16).toString("ascii")).toBe("IHDR");
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

const drawn = vi.hoisted(() => [] as { mark: boolean; text: string }[]);
vi.mock("../src/features/export/draw.ts", async () => {
  const picture = png(1080, 1350);
  return {
    PICTURE_WIDTH: 540,
    PICTURE_HEIGHT: 675,
    drawnFontsReady: async () => undefined,
    drawSlice: vi.fn(async (box: HTMLElement) => {
      drawn.push({ mark: box.querySelector("[data-export-mark]") !== null, text: box.textContent ?? "" });
      return picture;
    }),
  };
});

const target = { kind: "workspace" as const, server: "s", workspace: "w", page: "p" };
const page = (paragraphs: number): ExportPage => ({ title: "Trip notes", markdown: Array.from({ length: paragraphs }, (_, i) => `Para ${i}`).join("\n\n"), media: async () => null });

let blockHeight = 150;
let urls = 0;

beforeEach(() => {
  drawn.length = 0;
  blockHeight = 150;
  // jsdom lays nothing out: each export block is `blockHeight` tall, one under the other.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const i = this.hasAttribute("data-export-block") ? [...this.parentElement!.children].indexOf(this) : 0;
    const height = this.hasAttribute("data-export-block") ? blockHeight : 0;
    return { x: 0, y: i * blockHeight, top: i * blockHeight, left: 0, width: 540, height, bottom: i * blockHeight + height, right: 540, toJSON: () => ({}) } as DOMRect;
  });
  URL.createObjectURL = vi.fn(() => `blob:picture-${urls++}`);
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function setup(p: ExportPage, extra: { open?: ExportService["open"] } = {}) {
  const open = vi.fn(extra.open ?? (async () => p));
  const service: ExportService = { open, allowed: async () => true };
  const reveal = vi.fn(async () => {});
  const saveFiles = vi.fn(async (base: string, files: { ext: "png" | "jpg"; bytes: Uint8Array }[]) => ({ names: files.map((f, i) => `${base} ${i + 1}.${f.ext}`), reveal }));
  const onPdf = vi.fn();
  render(<ShareImageDialog target={target} service={service} saveFiles={saveFiles} onPdf={onPdf} onClose={() => {}} />);
  return { open, saveFiles, reveal, onPdf };
}

/** A clipboard that, like WebKit's, waits for the item's promised blob and fails when it rejects. */
function clipboard(written: Blob[]) {
  vi.stubGlobal(
    "ClipboardItem",
    class {
      items: Record<string, Promise<Blob>>;
      constructor(items: Record<string, Promise<Blob>>) {
        this.items = items;
      }
    },
  );
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write: async (items: { items: Record<string, Promise<Blob>> }[]) => void written.push(await items[0]!.items["image/png"]!) } });
}

describe("ShareImageDialog", () => {
  it("draws with the mark by default, and without it once unchecked", async () => {
    // Title + 3 paragraphs, 150 px each: 600 px, two pictures with the mark (583 px of 675 each), one without (603 px).
    setup(page(3));
    const box = screen.getByRole("checkbox", { name: "Show “made with Thoth”" }) as HTMLInputElement;
    expect(box.checked).toBe(true);
    await waitFor(() => expect(screen.getAllByRole("img", { name: /^Picture \d of 2$/ })).toHaveLength(2));
    expect(screen.getByText("1/2")).toBeTruthy();
    expect(drawn.map((d) => d.mark)).toEqual([true, true]);
    expect(drawn[0]!.text).toContain("made with Thoth");
    drawn.length = 0;
    fireEvent.click(box);
    await waitFor(() => expect(screen.getAllByRole("img", { name: "Picture 1 of 1" })).toHaveLength(1));
    expect(drawn.map((d) => d.mark)).toEqual([false]);
    expect(drawn[0]!.text).not.toContain("made with Thoth");
  });

  it("starts on the first choice, in a named group", async () => {
    setup(page(3));
    expect(document.activeElement).toBe(within(screen.getByRole("radiogroup", { name: "Colors" })).getByRole("radio", { name: "Light" }));
    expect(within(screen.getByRole("radiogroup", { name: "Format" })).getAllByRole("radio")).toHaveLength(2);
  });

  it("a click on a preview shows that picture large; closing goes back to the preview", async () => {
    setup(page(3));
    const preview = await screen.findByRole("button", { name: "Picture 2 of 2" });
    fireEvent.click(preview); // no focus first: a mouse click on a button does not focus it in WKWebView
    const large = screen.getByRole("dialog", { name: "Picture 2 of 2" });
    const img = within(large).getByRole("img");
    expect(img.getAttribute("src")).toBe(within(preview).getByRole("img").getAttribute("src"));
    // The large picture cannot be dragged or copied out either.
    expect(img.getAttribute("draggable")).toBe("false");
    expect(fireEvent.contextMenu(img)).toBe(false);
    fireEvent.keyDown(within(large).getByRole("button", { name: "Close" }), { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Picture 2 of 2" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Share as image" })).toBeTruthy();
    expect(document.activeElement).toBe(preview);
  });

  it("closes the large picture when the pictures are made again, also when there are fewer", async () => {
    setup(page(3));
    fireEvent.click(await screen.findByRole("button", { name: "Picture 2 of 2" }));
    const below = screen.getByRole("dialog", { name: "Share as image", hidden: true });
    expect(below.closest("[inert]")).not.toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Show “made with Thoth”", hidden: true })); // were it reached all the same
    expect(await screen.findByRole("button", { name: "Picture 1 of 1" })).toBeTruthy();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.getByRole("dialog", { name: "Share as image" }).closest("[inert]")).toBeNull();
  });

  it("after saving, offers to show the pictures in the file manager, and says when it cannot", async () => {
    const { reveal } = setup(page(3));
    await screen.findByRole("button", { name: "Picture 1 of 2" });
    expect(screen.queryByRole("button", { name: /^Show in/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save…" }));
    const show = await screen.findByRole("button", { name: /^Show in/ });
    fireEvent.click(show);
    expect(reveal).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status").textContent).toBe("Saved 2 pictures.");
    reveal.mockRejectedValueOnce(new Error("gone"));
    fireEvent.click(show);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Could not show it in the file manager: gone"));
  });

  it("offers a PDF instead when the page needs more than 10 pictures, and draws nothing", async () => {
    blockHeight = 1300;
    const { onPdf } = setup(page(12));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("This page needs more than 10 pictures. Export it as a PDF instead?"));
    expect(screen.getByRole("alert").className).toBe("alert"); // a choice, not a failure: no red
    fireEvent.click(screen.getByRole("button", { name: "Export as PDF" }));
    expect(onPdf).toHaveBeenCalledTimes(1);
    expect(drawn).toEqual([]);
    expect(screen.queryByRole("button", { name: "Save…" })).toBeNull();
  });

  it("Save asks the service again, then saves 1080 × 1350 PNGs named after the page", async () => {
    const p = page(3);
    const { open, saveFiles } = setup(p);
    await waitFor(() => expect(screen.getAllByRole("img", { name: /^Picture/ })).toHaveLength(2));
    // A preview cannot be dragged out or copied from the webview's own menu: that would skip Save's and Copy's check.
    for (const img of screen.getAllByRole("img", { name: /^Picture/ })) {
      expect(img.getAttribute("draggable")).toBe("false");
      expect(fireEvent.contextMenu(img)).toBe(false);
    }
    expect(open).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Save…" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Saved 2 pictures."));
    expect(open).toHaveBeenCalledTimes(2);
    const [base, files] = saveFiles.mock.calls[0]!;
    expect(base).toBe("Trip notes");
    expect(files.map((f) => f.ext)).toEqual(["png", "png"]);
    for (const f of files) expect(pngSize(f.bytes)).toEqual({ width: 1080, height: 1350 });
  });

  it("Save and Copy give nothing once the workspace turned export off", async () => {
    const p = page(1);
    let calls = 0;
    const { saveFiles } = setup(p, { open: async () => (calls++ === 0 ? p : Promise.reject(new ExportRefused("No export here."))) });
    const written: Blob[] = [];
    clipboard(written);
    await waitFor(() => expect(screen.getAllByRole("img", { name: /^Picture/ })).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Save…" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("No export here."));
    expect(saveFiles).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(calls).toBe(3));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("No export here."));
    expect(written).toEqual([]);
    vi.unstubAllGlobals();
  });

  it("Copy puts picture 1 on the clipboard as a PNG, or says it cannot", async () => {
    setup(page(3));
    const written: Blob[] = [];
    clipboard(written);
    await waitFor(() => expect(screen.getAllByRole("img", { name: /^Picture/ })).toHaveLength(2));
    fireEvent.click(screen.getByRole("button", { name: "Copy picture 1" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Picture 1 copied."));
    expect(written.map((b) => b.type)).toEqual(["image/png"]);
    expect(pngSize(new Uint8Array(await written[0]!.arrayBuffer()))).toEqual({ width: 1080, height: 1350 });
    vi.unstubAllGlobals();
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    fireEvent.click(screen.getByRole("button", { name: "Copy picture 1" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Copy isn't available here. Save the pictures instead."));
  });
});
