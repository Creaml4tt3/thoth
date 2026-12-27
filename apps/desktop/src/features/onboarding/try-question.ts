import type { PageSummary } from "@thoth/domain";
import { inMemoryFolder, SKILLS_FOLDER } from "@thoth/local-store";
import { TEMPLATES_FOLDER } from "@thoth/app-ui/templates/folder.ts";

/** The page the question to try names: the Welcome page just written (`welcome`, its path), else the page changed last. */
export function tryPage(pages: readonly PageSummary[], welcome: string | null): PageSummary | null {
  const own = pages.filter((p) => !inMemoryFolder(p.path) && !p.path.startsWith(`${SKILLS_FOLDER}/`) && !p.path.startsWith(`${TEMPLATES_FOLDER}/`));
  return own.find((p) => p.path === welcome) ?? own.reduce<PageSummary | null>((last, p) => (last && last.mtimeMs >= p.mtimeMs ? last : p), null);
}
