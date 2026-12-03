/**
 * The templates a person can pick (spec 2026-12-03 §1 rule 1, §3 rule 1): every `.md` page under `Templates/` (their
 * own, by name), then Thoth's starters that no page at the top of the folder already has, under the English or the
 * Thai name, unless the person hid them. Pure over the page list the index already has; nothing is written.
 */
import { basename, collisionKey, stripExtension } from "@thoth/domain";
import { isTemplatePath, TEMPLATES_FOLDER } from "@thoth/app-ui/templates/folder.ts";
import { isStarterFile, STARTERS, type Lang, type Starter } from "./starters.ts";

export type TemplateItem =
  | { kind: "page"; path: string; name: string; /** "" or the subfolder under Templates. */ folder: string }
  | { kind: "starter"; starter: Starter; name: string; description: string };

export function templateItems(pages: readonly { path: string }[], lang: Lang, startersHidden: boolean): TemplateItem[] {
  const own = pages
    .filter((p) => /\.md$/i.test(p.path) && isTemplatePath(p.path))
    .map((p): TemplateItem & { kind: "page" } => {
      const inner = p.path.slice(TEMPLATES_FOLDER.length + 1);
      const slash = inner.lastIndexOf("/");
      return { kind: "page", path: p.path, name: stripExtension(basename(p.path)), folder: slash < 0 ? "" : inner.slice(0, slash) };
    })
    .sort((a, b) => a.name.localeCompare(b.name, lang) || a.folder.localeCompare(b.folder, lang));
  if (startersHidden) return own;
  const folderKey = collisionKey(TEMPLATES_FOLDER);
  const starters = [...STARTERS]
    .filter((s) => !own.some((p) => isStarterFile(s, p.path, folderKey)))
    .sort((a, b) => a.order - b.order)
    .map((s): TemplateItem => ({ kind: "starter", starter: s, name: s.name[lang], description: s.description[lang] }));
  return [...own, ...starters];
}
