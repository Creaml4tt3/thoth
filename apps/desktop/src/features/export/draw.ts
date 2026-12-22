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

/**
 * A picture is laid out at 540 × 675 CSS px and drawn at twice that, 1080 × 1350 pixels, so its text reads at a size
 * for phones: a picture shown full width on a phone puts the 18 px body at about 13 pt (laid out 1080 wide, half that).
 */
export const PICTURE_WIDTH = 540;
export const PICTURE_HEIGHT = 675;
const PIXEL_RATIO = 2;

const FONTS: Record<string, string> = {
  "inter-latin-opsz-normal.woff2": interLatin,
  "inter-latin-ext-opsz-normal.woff2": interLatinExt,
  "noto-sans-thai-thai-wght-normal.woff2": notoThai,
};
const FONT_CSS = fontsCss.replace(/url\("\.\/([^"]+)"\)/g, (whole, file: string) => (FONTS[file] ? `url("${FONTS[file]}")` : whole));

/** A word for each file in fonts.css: each loads on its own. */
const PROBES = [
  ['"Inter Variable"', "Rag1"],
  ['"Inter Variable"', "ąęłč"],
  ['"Noto Sans Thai"', "กขที่"],
];

/**
 * Waits until a drawing really uses the bundled fonts. A drawing is its own small document, and in the app's WKWebView
 * the first one after start is drawn before its fonts have loaded (its Thai came out in the system's font; seen in the
 * real app, not in Playwright's WebKit); later ones have them. So a word of each font file is drawn with and without the font
 * until the two differ. Gives up after about 2 s: with the same font installed on the machine they never differ.
 */
export async function drawnFontsReady(): Promise<void> {
  for (const [family, text] of PROBES) {
    // Off screen by its box: a drawing copies the element's own position, and would come out blank.
    const box = document.createElement("div");
    box.className = "export-offscreen";
    box.setAttribute("aria-hidden", "true");
    const probe = document.createElement("div");
    probe.textContent = text!;
    probe.style.cssText = `width:80px;height:30px;font:18px ${family},monospace`;
    box.append(probe);
    document.body.append(box);
    try {
      const draw = (fontEmbedCSS: string) => toPng(probe, { pixelRatio: 1, width: 80, height: 30, fontEmbedCSS });
      const without = await draw("");
      for (let i = 0; i < 20 && (await draw(FONT_CSS)) === without; i++) await new Promise((r) => setTimeout(r, 50));
    } finally {
      box.remove();
    }
  }
}

/** The slice box (540 × 675 CSS px), drawn as a 1080 × 1350 PNG or JPG. */
export async function drawSlice(box: HTMLElement, format: "png" | "jpg"): Promise<Uint8Array> {
  const options = { pixelRatio: PIXEL_RATIO, width: PICTURE_WIDTH, height: PICTURE_HEIGHT, canvasWidth: PICTURE_WIDTH, canvasHeight: PICTURE_HEIGHT, fontEmbedCSS: FONT_CSS };
  const url = format === "png" ? await toPng(box, options) : await toJpeg(box, { ...options, quality: 0.92 });
  const binary = atob(url.slice(url.indexOf(",") + 1));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}
