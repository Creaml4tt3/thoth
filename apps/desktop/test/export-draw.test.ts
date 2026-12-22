// @vitest-environment jsdom
// Share as image: pictures wait until a drawing really uses the bundled fonts (the first one in WKWebView does not).
import { beforeEach, expect, it, vi } from "vitest";

const toPng = vi.hoisted(() => vi.fn());
vi.mock("html-to-image", () => ({ toPng, toJpeg: vi.fn() }));
// Vitest leaves CSS files empty, `?raw` too.
vi.mock("../src/fonts/fonts.css?raw", () => ({ default: "@font-face {}" }));
import { drawnFontsReady } from "../src/features/export/draw.ts";

beforeEach(() => {
  toPng.mockReset();
  document.body.replaceChildren();
});

it("draws a word of each font until it differs from the drawing without fonts", async () => {
  const seen: string[] = [];
  let withFonts = 0;
  toPng.mockImplementation(async (el: HTMLElement, options: { fontEmbedCSS: string }) => {
    seen.push(el.textContent!);
    // A drawing copies the element's own position: off screen itself, it would always be blank.
    expect(el.style.position + el.style.left).toBe("");
    expect(el.isConnected).toBe(true);
    return options.fontEmbedCSS !== "" && ++withFonts !== 1 ? "bundled" : "system";
  });
  await drawnFontsReady();
  // The first word took two drawings with fonts, the others one.
  expect(seen).toEqual(["Rag1", "Rag1", "Rag1", "ąęłč", "ąęłč", "กขที่", "กขที่"]);
  expect(document.body.childElementCount).toBe(0);
});

it("gives up when the drawings never differ, and cleans up when drawing fails", async () => {
  vi.useFakeTimers();
  toPng.mockResolvedValue("same");
  const done = drawnFontsReady();
  await vi.runAllTimersAsync();
  await done;
  vi.useRealTimers();
  toPng.mockRejectedValue(new Error("no"));
  await expect(drawnFontsReady()).rejects.toThrow("no");
  expect(document.body.childElementCount).toBe(0);
});
