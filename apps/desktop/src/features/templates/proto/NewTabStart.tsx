/**
 * Mock-up only (`pnpm proto`): the top of a new tab offers to start a page, blank or from a template, as cards. A card
 * makes the page in this tab (the tree names it "Untitled" and puts it in rename, as New page does) and, for a
 * template, fills it in once the name is set. "All templates…" opens the picker with the preview.
 * A card ignores the second click of a double click, so one double click makes one page.
 */
import type { MouseEvent } from "react";
import { requestNewPage } from "@thoth/app-ui/order/new-folder-request.ts";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { Icon } from "@thoth/app-ui/ui/Icon.tsx";
import { STARTERS } from "../starters.ts";
import { idOf, useTemplateList } from "../TemplateRow.tsx";
import { exampleOf } from "./examples.ts";
import { protoStrings } from "./strings.ts";
import "./templates-proto.css";

/** How many template cards show beside Blank before "All templates…". */
const SHOWN = 5;

export function NewTabStart() {
  const lang = useStrings().lang;
  const p = protoStrings(lang);
  const { items } = useTemplateList();
  const once = (event: MouseEvent, act: () => void) => event.detail <= 1 && act();
  const cards = (items ?? []).slice(0, SHOWN).map((item) => {
    const starter = item.kind === "starter" ? item.starter : STARTERS.find((s) => s.file.en === item.name || s.file.th === item.name || s.name[lang] === item.name);
    const line = starter ? exampleOf(starter.id, lang).goodFor : item.kind === "page" && item.folder ? item.folder : p.yourTemplate;
    return { id: idOf(item), name: item.name, line };
  });
  return (
    <section className="tplp-start" aria-labelledby="tplp-start-title">
      <h2 id="tplp-start-title" className="tplp-start-title">
        {p.startTitle}
      </h2>
      <div className="tplp-cards">
        <button type="button" className="tplp-card tplp-card-blank" onClick={(e) => once(e, () => requestNewPage())}>
          <span className="tplp-card-icon" aria-hidden="true">
            <Icon name="page-plus" size={18} />
          </span>
          <span className="tplp-card-name">{p.blank_}</span>
          <span className="tplp-card-line">{p.blankLine}</span>
        </button>
        {cards.map((c) => (
          <button key={c.id} type="button" className="tplp-card" onClick={(e) => once(e, () => requestNewPage({ use: c.id }))}>
            <span className="tplp-card-icon" aria-hidden="true">
              <Icon name="page" size={18} />
            </span>
            <span className="tplp-card-name">{c.name}</span>
            <span className="tplp-card-line">{c.line}</span>
          </button>
        ))}
      </div>
      <button type="button" className="tplp-all" aria-haspopup="dialog" onClick={(e) => once(e, () => requestNewPage({ template: true }))}>
        {p.allTemplates}
      </button>
    </section>
  );
}
