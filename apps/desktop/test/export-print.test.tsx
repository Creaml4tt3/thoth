// @vitest-environment jsdom
// Export as PDF: the images a page sends to the export window are exactly the ones the view asks for, the payload has a
// cap, and the opener hands the page over only to the window that said it is ready, then reports how it went.
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExportView, imageSources, type ExportPage } from "../src/features/export/ExportView.tsx";
import { EXPORT_DONE_EVENT, EXPORT_PAGE_EVENT, EXPORT_READY_EVENT, MAX_EXPORT_BYTES, createPrintPage, exportPayload, type OpenerApi } from "../src/features/export/print.ts";
import { createExportService, type ExportService } from "../src/features/export/export-service.ts";

afterEach(cleanup);

const MARKDOWN = [
  "---\ncover: x.png\n---",
  "# Trip ![[cover.png|200]]",
  "![Map](map.png) and ![web](https://example.org/a.png) ![[Other page]] ![[notes.pdf]]",
  "- ![[thoth:attachment/abc]]\n- > ![Deep](deep/one.jpg)",
  "| a |\n| - |\n| ![Cell](cell.webp) |",
  "`![[code.png]]`\n\n```\n![x](fenced.png)\n```",
  "![Map again](map.png)",
  "Claim[^1] ![By reference][ref]\n\n[ref]: ref.png\n\n[^1]: ![Proof](proof.png)",
].join("\n\n");

describe("imageSources", () => {
  it("lists every image the view asks media for, once, and nothing else", async () => {
    const asked = new Set<string>();
    const media: ExportPage["media"] = async (src) => {
      asked.add(src);
      return null;
    };
    render(<ExportView page={{ title: "Trip", markdown: MARKDOWN, media }} theme="light" width={800} />);
    await waitFor(() => expect(asked.size).toBe(7));
    expect(imageSources(MARKDOWN)).toEqual(["cover.png", "map.png", "thoth:attachment/abc", "deep/one.jpg", "cell.webp", "ref.png", "proof.png"]);
    expect(new Set(imageSources(MARKDOWN))).toEqual(asked);
  });
});

describe("the export service's inline images", () => {
  it("are data URLs, which load in another window", async () => {
    const media = () => ({ load: async () => ({ state: "ready" as const, bytes: new Uint8Array([1, 2, 3]), mimeType: "image/png" }) });
    const service = createExportService({ vault: async () => "![a](a.png)", directory: {} as never, media: media as never, restricted: "no" });
    const page = await service.open({ kind: "private", path: "A.md" }, { inline: true });
    expect(await page.media("a.png")).toBe("data:image/png;base64,AQID");
  });
});

describe("exportPayload", () => {
  it("carries each image as what media gave, and refuses past the cap", async () => {
    const page = (size: number): ExportPage => ({ title: "T", markdown: "![a](a.png) ![b](b.png) ![c](c.png)", media: async (src) => (src === "c.png" ? null : `data:image/png;base64,${"A".repeat(size)}`) });
    expect(await exportPayload(page(4), "too big")).toEqual({ title: "T", markdown: "![a](a.png) ![b](b.png) ![c](c.png)", media: { "a.png": "data:image/png;base64,AAAA", "b.png": "data:image/png;base64,AAAA", "c.png": null } });
    await expect(exportPayload(page(MAX_EXPORT_BYTES / 2), "too big")).rejects.toThrow("too big");
  });

  it("refuses a page whose text alone is past the cap, with no image to count", async () => {
    const media = vi.fn(async () => null);
    await expect(exportPayload({ title: "T", markdown: "x".repeat(MAX_EXPORT_BYTES + 1), media }, "too big")).rejects.toThrow("too big");
  });
});

/** A shell with one window that answers like the export window would (or not at all). */
function fakeShell(answer: "prints" | "silent" | "fails" | "gone" | "cancelled" | "fails, then goes") {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const emit = (event: string, payload: unknown) => {
    for (const handler of listeners.get(event) ?? []) handler(payload);
  };
  const sent: unknown[] = [];
  const api: OpenerApi = {
    closedEvent: "thoth:window-closed",
    invoke: vi.fn(async (command: string) => {
      expect(command).toBe("export_open");
      // Another export window is ready too: never this opener's.
      emit(EXPORT_READY_EVENT, { window: "export-other" });
      // Closed before it was ready: the shell says done for it.
      if (answer === "cancelled") emit(EXPORT_DONE_EVENT, { window: "export-1", error: null });
      else if (answer !== "silent") emit(EXPORT_READY_EVENT, { window: "export-1" });
      return "export-1";
    }),
    listen: async <T,>(event: string, handler: (payload: T) => void) => {
      const set = listeners.get(event) ?? new Set();
      set.add(handler as (payload: unknown) => void);
      listeners.set(event, set);
      return () => void set.delete(handler as (payload: unknown) => void);
    },
    emitTo: async (label, event, payload) => {
      expect([label, event]).toEqual(["export-1", EXPORT_PAGE_EVENT]);
      sent.push(payload);
      setTimeout(() => {
        if (answer === "gone") return emit("thoth:window-closed", "export-1");
        emit(EXPORT_DONE_EVENT, { window: "export-1", error: answer === "prints" ? null : "No printer" });
        // The page reported, then its window went: the shell's own done must not hide the page's error.
        if (answer === "fails, then goes") emit(EXPORT_DONE_EVENT, { window: "export-1", error: null });
      });
    },
  };
  const service = { open: vi.fn(async () => ({ title: "Plan", markdown: "Body", media: async () => null })), allowed: async () => true } satisfies ExportService;
  return { api, service, sent, listeners };
}

describe("printPage (the opener)", () => {
  const strings = { tooBig: "too big", printFailed: "could not print" };
  const target = { kind: "private" as const, path: "Plan.md" };

  it("asks for inlined images, sends the page to its own window once it is ready, and stops listening", async () => {
    const { api, service, sent, listeners } = fakeShell("prints");
    await createPrintPage({ service, api, strings })(target);
    expect(service.open).toHaveBeenCalledWith(target, { inline: true });
    expect(api.invoke).toHaveBeenCalledWith("export_open", { args: { title: "Plan" } });
    expect(sent).toEqual([{ window: "export-1", page: { title: "Plan", markdown: "Body", media: {} } }]);
    expect([...listeners.values()].every((set) => set.size === 0)).toBe(true);
  });

  it("shows what went wrong in the window, and gives up on a window that never says it is ready", async () => {
    const failing = fakeShell("fails");
    await expect(createPrintPage({ service: failing.service, api: failing.api, strings })(target)).rejects.toThrow("No printer");
    const silent = fakeShell("silent");
    await expect(createPrintPage({ service: silent.service, api: silent.api, strings, timeoutMs: 20 })(target)).rejects.toThrow("could not print");
    expect(silent.sent).toEqual([]);
  });

  it("keeps the page's error when the shell says done as the window goes", async () => {
    const shell = fakeShell("fails, then goes");
    await expect(createPrintPage({ service: shell.service, api: shell.api, strings })(target)).rejects.toThrow("No printer");
  });

  it("stops at once, sending nothing, when the window is closed before it is ready", async () => {
    const shell = fakeShell("cancelled");
    await createPrintPage({ service: shell.service, api: shell.api, strings, timeoutMs: 60_000 })(target);
    expect(shell.sent).toEqual([]);
  });

  it("stops waiting when the window goes without a word", async () => {
    const gone = fakeShell("gone");
    await expect(createPrintPage({ service: gone.service, api: gone.api, strings })(target)).rejects.toThrow("could not print");
  });
});
