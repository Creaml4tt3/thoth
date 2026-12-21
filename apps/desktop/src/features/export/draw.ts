/**
 * Share as image: one picture from one laid-out slice box, drawn in the webview by html-to-image (the 0.19.0 spike's
 * choice, docs/superpowers/specs/2026-12-18-0.19.0-export-spike.md). The app's CSP lets no fetch run (`connect-src` is
 * the IPC only), so nothing may be fetched while drawing: the page's images arrive as data URLs (the dialog opens the
 * page `inline`), and the bundled fonts are handed over as data URLs here, from the same fonts.css the app uses.
 */
import { toJpeg, toPng } from "html-to-image";
import fontsCss from "../../fonts/fonts.css?raw";
import interLatin from "../../fonts/inter-latin-opsz-normal.woff2?inline";
import interLatinExt from "../../fonts/inter-latin-ext-opsz-normal.woff2?inline";
import notoThai from "../../fonts/noto-sans-thai-thai-wght-normal.woff2?inline";

export const PICTURE_WIDTH = 1080;
export const PICTURE_HEIGHT = 1350;

const FONTS: Record<string, string> = {
  "inter-latin-opsz-normal.woff2": interLatin,
  "inter-latin-ext-opsz-normal.woff2": interLatinExt,
  "noto-sans-thai-thai-wght-normal.woff2": notoThai,
};
const FONT_CSS = fontsCss.replace(/url\("\.\/([^"]+)"\)/g, (whole, file: string) => (FONTS[file] ? `url("${FONTS[file]}")` : whole));

/** The slice box, drawn as a 1080 × 1350 PNG or JPG. */
export async function drawSlice(box: HTMLElement, format: "png" | "jpg"): Promise<Uint8Array> {
  const options = { pixelRatio: 1, width: PICTURE_WIDTH, height: PICTURE_HEIGHT, canvasWidth: PICTURE_WIDTH, canvasHeight: PICTURE_HEIGHT, fontEmbedCSS: FONT_CSS };
  const url = format === "png" ? await toPng(box, options) : await toJpeg(box, { ...options, quality: 0.92 });
  const binary = atob(url.slice(url.indexOf(",") + 1));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}
