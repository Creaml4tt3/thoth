/**
 * Share as image (0.19.0): a page as up to ten 1080 × 1350 pictures, for LINE, Facebook or Instagram. The page is laid
 * out in the export view at the pictures' width, off screen; its blocks are measured and cut (`slicePage`), and each
 * slice is drawn from one picture box (`drawSlice`) that shows the view through a window at the slice's place. The
 * previews show here, and a click shows one large; Save puts every picture in a folder the person picks, Copy puts picture 1 on the clipboard. Save
 * and Copy ask the export service again first (ADR-0009): a workspace that turned export off meanwhile gets nothing.
 */
import { useEffect, useId, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import type { Platform } from "@thoth/platform";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { Modal } from "@thoth/app-ui/ui/Modal.tsx";
import { WorkingMoon } from "@thoth/app-ui/ui/WorkingMoon.tsx";
import { useDesktopStrings } from "../../strings/index.ts";
import { currentOs } from "../settings/path.ts";
import { ExportView, type ExportPage } from "./ExportView.tsx";
import type { ExportService, ExportTarget } from "./export-service.ts";
import { PICTURE_HEIGHT, PICTURE_WIDTH, drawSlice, drawnFontsReady } from "./draw.ts";
import { whenReady } from "./ready.ts";
import { measureBlocks, slicePage, type Slice } from "./slices.ts";

/** Room above the content (where "continued" goes) and below it, and the mark's line when it is on, in CSS px (drawn 2×). */
const MARGIN = 36;
const MARK = 20;

type Format = "png" | "jpg";
type Picture = { bytes: Uint8Array; url: string };
type Result = { kind: "making" } | { kind: "tooMany" } | { kind: "ready"; pictures: Picture[]; firstPng: Uint8Array } | { kind: "failed"; message: string };

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function ShareImageDialog({ target, service, saveFiles, onPdf, onClose }: { target: ExportTarget; service: ExportService; saveFiles: Platform["saveFiles"]; onPdf(): void; onClose(): void }) {
  const t = useStrings().export;
  const d = useDesktopStrings();
  const id = useId();
  const [page, setPage] = useState<ExportPage | null>(null);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [format, setFormat] = useState<Format>("png");
  const [mark, setMark] = useState(true);
  const [current, setCurrent] = useState<Slice | null>(null);
  const [result, setResult] = useState<Result>({ kind: "making" });
  const [note, setNote] = useState<{ text: string; alert: boolean; reveal?: () => Promise<void> } | null>(null);
  /** The preview shown large, by its place. */
  const [large, setLarge] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);

  // Images come as data URLs: drawing may not fetch anything (draw.ts).
  useEffect(() => {
    let live = true;
    service.open(target, { inline: true }).then(
      (p) => live && setPage(p),
      (error: unknown) => live && setResult({ kind: "failed", message: reason(error) }),
    );
    return () => {
      live = false;
    };
  }, [service, target]);

  useEffect(() => {
    if (!page) return;
    let live = true;
    const urls: string[] = [];
    setResult({ kind: "making" });
    setNote(null);
    setLarge(null);
    const draw = async (slice: Slice, as: Format) => {
      flushSync(() => setCurrent(slice));
      return drawSlice(box.current!, as);
    };
    void (async () => {
      // Out of the effect first: flushSync may not run inside one.
      await Promise.resolve();
      if (!live) return;
      flushSync(() => setCurrent(null));
      await Promise.all([whenReady(content.current!), drawnFontsReady()]);
      if (!live) return;
      const view = content.current!.querySelector<HTMLElement>(".export-view")!;
      const { slices, tooMany } = slicePage(measureBlocks(view), PICTURE_HEIGHT - 2 * MARGIN - (mark ? MARK : 0));
      if (tooMany) return setResult({ kind: "tooMany" });
      const pictures: Picture[] = [];
      for (const slice of slices) {
        const bytes = await draw(slice, format);
        if (!live) return;
        const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: format === "png" ? "image/png" : "image/jpeg" }));
        urls.push(url);
        pictures.push({ bytes, url });
      }
      // Copy always gives a PNG.
      const firstPng = format === "png" || !slices[0] ? (pictures[0]?.bytes ?? new Uint8Array()) : await draw(slices[0], "png");
      if (live) setResult({ kind: "ready", pictures, firstPng });
    })().catch((error: unknown) => {
      console.error("Share as image:", error);
      if (live) setResult({ kind: "failed", message: t.failed });
    });
    return () => {
      live = false;
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [page, theme, format, mark, t.failed]);

  const ready = result.kind === "ready" && result.pictures.length > 0 ? result : null;

  const save = async () => {
    // Save stays enabled while it runs: a disabled button would drop focus, and Esc with it.
    if (!ready || !page || !saveFiles || busy) return;
    setBusy(true);
    setNote(null);
    try {
      await service.open(target);
      const saved = await saveFiles(page.title, ready.pictures.map((p) => ({ ext: format, bytes: p.bytes })));
      if (saved) setNote({ text: t.saved(saved.names.length), alert: false, reveal: saved.reveal });
    } catch (error) {
      setNote({ text: reason(error), alert: true });
    } finally {
      setBusy(false);
    }
  };

  // The blob is a promise, so the clipboard is written within the click (WebKit asks for that) while the rule is checked.
  const copy = async () => {
    if (!ready) return;
    setNote(null);
    const png = service.open(target).then(() => new Blob([ready.firstPng as BlobPart], { type: "image/png" }));
    png.catch(() => undefined);
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
      setNote({ text: t.copied, alert: false });
    } catch {
      // The rule said no, or this webview cannot put a picture on the clipboard.
      const refused = await png.then(
        () => null,
        (error: unknown) => reason(error),
      );
      setNote({ text: refused ?? t.copyUnavailable, alert: true });
    }
  };

  const choice = <T extends string>(name: string, value: T, chosen: T, set: (v: T) => void, label: string, focus?: boolean) => (
    <label className="share-choice">
      <input type="radio" name={name} checked={chosen === value} onChange={() => set(value)} data-autofocus={focus ? "" : undefined} />
      <span>{label}</span>
    </label>
  );

  // Never dragged out or copied from the webview's own menu: that would skip Save's and Copy's check.
  const picture = (i: number, className?: string) => (
    <img src={ready!.pictures[i]!.url} alt={t.picture(i + 1, n)} className={className} draggable={false} onContextMenu={(e) => e.preventDefault()} />
  );

  const n = ready?.pictures.length ?? 0;
  return (
    <>
      <Modal title={t.imageTitle} wide covered={large !== null} onClose={onClose}>
        <div className="share-image-options">
          <div className="share-image-group" role="radiogroup" aria-labelledby={`${id}theme`}>
            <span id={`${id}theme`} className="share-note">
              {t.theme}
            </span>
            {choice("share-image-theme", "light", theme, setTheme, t.light, true)}
            {choice("share-image-theme", "dark", theme, setTheme, t.dark)}
          </div>
          <div className="share-image-group" role="radiogroup" aria-labelledby={`${id}format`}>
            <span id={`${id}format`} className="share-note">
              {t.format}
            </span>
            {choice("share-image-format", "png", format, setFormat, t.png)}
            {choice("share-image-format", "jpg", format, setFormat, t.jpg)}
          </div>
          <label className="share-choice">
            <input type="checkbox" checked={mark} onChange={(e) => setMark(e.target.checked)} />
            <span>{t.mark}</span>
          </label>
        </div>
        {result.kind === "making" && (
          <p role="status" className="share-note">
            <WorkingMoon /> {t.making}
          </p>
        )}
        {result.kind === "failed" && (
          <p role="alert" className="alert alert-danger">
            {result.message}
          </p>
        )}
        {result.kind === "tooMany" && (
          <>
            <p role="alert" className="alert">
              {t.tooMany}
            </p>
            <div className="move-actions">
              <Button variant="primary" onClick={onPdf}>
                {t.pdfInstead}
              </Button>
            </div>
          </>
        )}
        {ready && (
          <ul className="share-image-previews">
            {ready.pictures.map((p, i) => (
              <li key={p.url}>
                <figure>
                  <button type="button" aria-haspopup="dialog" onClick={(e) => {
                    // WebKit leaves a clicked button unfocused, and closing the large picture returns to what had focus.
                    e.currentTarget.focus();
                    setLarge(i);
                  }}>
                    {picture(i)}
                  </button>
                  <figcaption className="share-note">{t.count(i + 1, n)}</figcaption>
                </figure>
              </li>
            ))}
          </ul>
        )}
        {note && (
          <div className="share-image-said">
            <p role={note.alert ? "alert" : "status"} className={note.alert ? "alert alert-danger" : "share-note"}>
              {note.text}
            </p>
            {note.reveal && (
              <Button variant="ghost" onClick={() => void note.reveal!().catch((error: unknown) => setNote({ ...note, text: d.shell.revealFailed(reason(error)), alert: true }))}>
                {d.settings.reveal[currentOs()]}
              </Button>
            )}
          </div>
        )}
        {result.kind !== "tooMany" && (
          <div className="move-actions">
            <Button variant="quiet" disabled={!ready} onClick={() => void copy()}>
              {n > 1 ? t.copyFirst : t.copy}
            </Button>
            {saveFiles && (
              <Button variant="primary" disabled={!ready} onClick={() => void save()}>
                {t.save}
              </Button>
            )}
          </div>
        )}
      </Modal>
      {ready && large !== null && (
        <Modal title={t.picture(large + 1, n)} wide onClose={() => setLarge(null)}>
          {picture(large, "share-image-large")}
        </Modal>
      )}
      {page &&
        createPortal(
          <div className="export-offscreen" aria-hidden="true" inert>
            <div ref={box} className="export-slice" data-theme={theme} style={{ width: PICTURE_WIDTH, height: PICTURE_HEIGHT }}>
              {current?.continued && <div className="export-slice-continued">{t.continued}</div>}
              <div className="export-slice-window" style={{ top: MARGIN, height: current ? (current.to - current.from) * (current.scale ?? 1) : 0 }}>
                <div
                  ref={content}
                  className="export-slice-content"
                  // A shrunk slice holds one image and nothing else, so scaling the view about that image's top scales it alone.
                  style={{ top: -(current?.from ?? 0), ...(current?.scale ? { transform: `scale(${current.scale})`, transformOrigin: `50% ${current.from}px` } : {}) }}
                >
                  <ExportView page={page} theme={theme} width={PICTURE_WIDTH} />
                </div>
              </div>
              {mark && (
                <div className="export-slice-mark" data-export-mark="">
                  {t.madeWith}
                </div>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
