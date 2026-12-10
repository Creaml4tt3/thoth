/**
 * The preview beside the template picker's list (owner 2026-12-08): the page the highlighted template would start,
 * filled for now and this page's title. A starter shows its filled-in example (examples.ts) at once, with what it is
 * for; a template of the person's own shows its real text, read 80 ms after the highlight stops. Meanwhile the last
 * preview stays on screen (no "Loading", no fade), so moving quickly over the list never flickers.
 */
import { useEffect, useState } from "react";
import type { Vault } from "@thoth/local-store";
import type { PickerItem } from "@thoth/app-ui/templates/TemplatePicker.tsx";
import { collisionKey } from "@thoth/domain";
import { TEMPLATES_FOLDER } from "@thoth/app-ui/templates/folder.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { exampleOf, type Example } from "./examples.ts";
import { previewOf, type Preview } from "./preview.ts";
import { isStarterFile, STARTERS, type Lang, type Starter } from "./starters.ts";

/** How long the highlight rests on a template of the person's before its file is read. */
const READ_AFTER_MS = 80;
/** "Loading" shows only if the first read takes longer than this (spec part 4, rule 8): never as a flash. */
const LOADING_AFTER_MS = 200;

/** The starter behind a picker item: a bundled one, or a file at the top of Templates under a starter's name. */
export const starterOf = (id: string): Starter | undefined =>
  id.startsWith("page:") ? STARTERS.find((s) => isStarterFile(s, id.slice("page:".length), collisionKey(TEMPLATES_FOLDER))) : STARTERS.find((s) => `starter:${s.id}` === id);

/** What the preview shows: a starter's example, else the template's own text. A file is the person's once written. */
type Shown = { id: string; preview: Preview | null; example: Example | null } | null;

export function TemplatePreview({ vault, lang, item, title }: { vault: Vault; lang: Lang; item: PickerItem | undefined; title: string }) {
  const t = useDesktopStrings().templates;
  const [shown, setShown] = useState<Shown>(null);
  const [slow, setSlow] = useState(false);
  const id = item?.id;
  const waiting = id !== undefined && shown === null;
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setSlow(true), LOADING_AFTER_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  useEffect(() => {
    if (!id) return;
    let live = true;
    const fill = (source: string) => previewOf(source, { now: new Date(), title });
    const starter = starterOf(id);
    if (id.startsWith("starter:")) {
      const example = starter ? exampleOf(starter.id, lang) : null;
      setShown({ id, preview: example ? fill(example.text) : null, example });
      return;
    }
    const timer = setTimeout(() => {
      void vault.readPage(id.slice("page:".length)).then(
        ({ source }) => {
          if (!live) return;
          // A starter written on first use and still as Thoth wrote it shows the example; once changed, its own text.
          const example = starter && (source === starter.text.en || source === starter.text.th) ? exampleOf(starter.id, lang) : null;
          setShown({ id, preview: fill(example ? example.text : source), example });
        },
        () => live && setShown({ id, preview: null, example: null }),
      );
    }, READ_AFTER_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [vault, lang, id, title]);

  if (!item) return <aside className="template-preview" aria-hidden="true" />;
  // The last preview stays until the new one is read: no blank sheet between two templates.
  const ready = shown !== null;
  const preview = shown?.preview ?? null;
  const example = shown?.example ?? null;
  const notes = [example ? t.exampleNote : "", item.group === "starters" ? t.starterNote : ""].filter(Boolean).join(" ");
  return (
    <aside className="template-preview" aria-label={t.previewOf(item.name)}>
      {/* Always there (empty for the person's own templates), so the sheet never moves between two kinds. */}
      <p className="template-goodfor">{example?.goodFor ?? ""}</p>
      <div className="template-sheet" data-example={example ? "" : undefined}>
        {example && <span className="template-badge">{t.example}</span>}
        {!ready && slow && <p className="template-muted">{t.loading}</p>}
        {ready && !preview && <p className="template-muted">{t.unreadable}</p>}
        {preview && <Sheet preview={preview} blank={t.blank} />}
      </div>
      <p className="template-note">{notes}</p>
    </aside>
  );
}

function Sheet({ preview, blank }: { preview: Preview; blank: string }) {
  return (
    <>
      {(preview.tags.length > 0 || preview.fields.length > 0) && (
        <div className="template-meta">
          {preview.tags.map((tag) => (
            <span key={`t-${tag}`} className="template-tag">
              #{tag}
            </span>
          ))}
          {preview.fields.map((f) => (
            <span key={`f-${f.name}`}>
              {f.name}: {f.value}
            </span>
          ))}
        </div>
      )}
      {preview.lines.length === 0 && <p className="template-muted">{blank}</p>}
      {preview.lines.map((line, i) => {
        switch (line.kind) {
          case "h1":
            return (
              <h3 key={i} className="template-h1">
                {line.text}
              </h3>
            );
          case "h2":
          case "h3":
            return (
              <h4 key={i} className={`template-${line.kind}`}>
                {line.text}
              </h4>
            );
          case "todo":
            return (
              <p key={i} className="template-todo" data-done={line.done ? "" : undefined}>
                <span className="template-box" aria-hidden="true" />
                {line.text}
              </p>
            );
          case "bullet":
            return (
              <p key={i} className="template-bullet" data-n={line.n}>
                {line.text}
              </p>
            );
          case "quote":
            return (
              <p key={i} className="template-quote">
                {line.text}
              </p>
            );
          case "label":
            return (
              <p key={i}>
                <b>{line.label}:</b> {line.text}
              </p>
            );
          default:
            return <p key={i}>{line.text}</p>;
        }
      })}
    </>
  );
}
