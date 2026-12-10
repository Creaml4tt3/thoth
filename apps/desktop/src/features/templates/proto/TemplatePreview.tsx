/**
 * Mock-up only (`pnpm proto`): the preview beside the template picker's list. It reads the highlighted template (a page
 * in Templates, or a bundled starter) and shows the page it would start, filled for now and this page's title. A
 * starter's example is there at once; a file of the person's waits 80 ms after the highlight stops, and meanwhile the
 * last preview stays on screen (no "Loading", no fade), so moving quickly over the list never flickers.
 */
import { useEffect, useState } from "react";
import type { Vault } from "@thoth/local-store";
import type { PickerItem } from "@thoth/app-ui/templates/TemplatePicker.tsx";
import { collisionKey } from "@thoth/domain";
import { TEMPLATES_FOLDER } from "@thoth/app-ui/templates/folder.ts";
import { isStarterFile, STARTERS, type Lang, type Starter } from "../starters.ts";
import { exampleOf } from "./examples.ts";
import { previewOf, type Preview } from "./preview.ts";
import { protoStrings } from "./strings.ts";

type State = { id: string; preview: Preview | null } | null;

/** The starter behind a picker item: a bundled one, or a Templates file with a starter's name (written on first use). */
const starterOf = (id: string): Starter | undefined =>
  id.startsWith("page:") ? STARTERS.find((s) => isStarterFile(s, id.slice("page:".length), collisionKey(TEMPLATES_FOLDER))) : STARTERS.find((s) => `starter:${s.id}` === id);

export function TemplatePreview({ vault, lang, item, title }: { vault: Vault; lang: Lang; item: PickerItem | undefined; title: string }) {
  const p = protoStrings(lang);
  const [state, setState] = useState<State>(null);
  const id = item?.id;
  useEffect(() => {
    if (!id) return;
    let live = true;
    const read = async (): Promise<string> => {
      // A starter shows filled in, as real use would leave it: the benefit, not the empty outline.
      const starter = starterOf(id);
      if (starter) return exampleOf(starter.id, lang).text;
      if (id.startsWith("page:")) return (await vault.readPage(id.slice("page:".length))).source;
      throw new Error(id);
    };
    const show = (source: string) => live && setState({ id, preview: previewOf(source, { now: new Date(), title }) });
    const starter = starterOf(id);
    if (starter) {
      show(exampleOf(starter.id, lang).text);
      return () => void (live = false);
    }
    const timer = setTimeout(() => {
      void read().then(show, () => live && setState({ id, preview: null }));
    }, 80);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [vault, lang, id, title]);

  if (!item) return <aside className="tplp-preview" aria-hidden="true" />;
  // The last preview stays until the new one is read: no blank sheet between two templates.
  const ready = state !== null;
  const preview = state?.preview ?? null;
  const starter = starterOf(state?.id ?? item.id);
  const example = starter ? exampleOf(starter.id, lang) : null;
  return (
    <aside className="tplp-preview" aria-label={p.previewOf(item.name)}>
      {/* Always there (empty for the person's own templates), so the sheet never moves between two kinds. */}
      <p className="tplp-goodfor">{example?.goodFor ?? ""}</p>
      <div className="tplp-sheet" data-loading={ready ? undefined : ""} data-example={example ? "" : undefined}>
        {example && <span className="tplp-badge">{p.example}</span>}
        {!ready && <p className="tplp-muted">{p.loading}</p>}
        {ready && !preview && <p className="tplp-muted">{p.unreadable}</p>}
        {preview && (
          <>
            {(preview.tags.length > 0 || preview.fields.length > 0) && (
              <div className="tplp-meta">
                {preview.tags.map((tag) => (
                  <span key={`t-${tag}`} className="tplp-tag">
                    #{tag}
                  </span>
                ))}
                {preview.fields.map((f) => (
                  <span key={`f-${f.name}`} className="tplp-field">
                    {f.name}: {f.value}
                  </span>
                ))}
              </div>
            )}
            {preview.lines.length === 0 && <p className="tplp-muted">{p.blank}</p>}
            {preview.lines.map((line, i) => {
              switch (line.kind) {
                case "h1":
                  return <h3 key={i} className="tplp-h1">{line.text}</h3>;
                case "h2":
                case "h3":
                  return <h4 key={i} className={`tplp-${line.kind}`}>{line.text}</h4>;
                case "todo":
                  return (
                    <p key={i} className="tplp-todo" data-done={line.done ? "" : undefined}>
                      <span className="tplp-box" aria-hidden="true" />
                      {line.text}
                    </p>
                  );
                case "bullet":
                  return (
                    <p key={i} className="tplp-bullet" data-n={line.n}>
                      {line.text}
                    </p>
                  );
                case "quote":
                  return <p key={i} className="tplp-quote">{line.text}</p>;
                case "label":
                  return (
                    <p key={i} className="tplp-text">
                      <b>{line.label}:</b> {line.text}
                    </p>
                  );
                default:
                  return <p key={i} className="tplp-text">{line.text}</p>;
              }
            })}
          </>
        )}
      </div>
      {(example || item.group === "starters") && <p className="tplp-note">{[example ? p.exampleNote : "", item.group === "starters" ? p.starterNote : ""].filter(Boolean).join(" ")}</p>}
    </aside>
  );
}
