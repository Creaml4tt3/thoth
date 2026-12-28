/**
 * Thoth's own skills (spec 2026-11-25 §2): bundled with the app and written into the Private Space as
 * `Skills/<name>/SKILL.md`, so agents with skill links can run them by name. A page the user changed is never
 * touched; one that is exactly an older bundled text is brought up to date with compare-and-swap.
 */
import { ConflictError, NotFoundError, SKILL_FILE, SKILLS_FOLDER, type Vault } from "@thoth/local-store";
import buildWiki from "./thoth-skills/thoth-build-wiki.md?raw";
import importMemories from "./thoth-skills/thoth-import-memories.md?raw";

export interface BundledSkill {
  /** `thoth-…`: the skill's folder and its `name`. */
  name: string;
  /** `metadata.thoth-version` in its frontmatter. */
  version: number;
  text: string;
  /** Every text of it Thoth shipped before, oldest first, verbatim: only these are replaced. */
  past: string[];
}

export const IMPORT_SKILL: BundledSkill = { name: "thoth-import-memories", version: 1, text: importMemories, past: [] };
export const THOTH_SKILLS: readonly BundledSkill[] = [IMPORT_SKILL, { name: "thoth-build-wiki", version: 1, text: buildWiki, past: [] }];

export type SkillState = "missing" | "current" | "outdated" | "edited";

export function skillState(skill: BundledSkill, onDisk: string | null): SkillState {
  if (onDisk === null) return "missing";
  if (onDisk === skill.text) return "current";
  return skill.past.includes(onDisk) ? "outdated" : "edited";
}

export const skillPath = (name: string) => `${SKILLS_FOLDER}/${name}/${SKILL_FILE}`;

/**
 * Adds the missing skills and updates outdated ones. `kept`: edited by the user, or written by someone else meanwhile.
 * `add`: whether a missing skill is added (absent: always); an outdated one is updated either way. `still`: asked right
 * before each write; false writes nothing more (the Space was unshared meanwhile).
 */
export async function installThothSkills(
  vault: Pick<Vault, "readPage" | "writePage">,
  skills: readonly BundledSkill[] = THOTH_SKILLS,
  options: { add?: (name: string) => boolean; still?: () => Promise<boolean> } = {},
): Promise<{ added: string[]; updated: string[]; kept: string[] }> {
  const done = { added: [] as string[], updated: [] as string[], kept: [] as string[] };
  for (const skill of skills) {
    const path = skillPath(skill.name);
    const page = await vault.readPage(path).catch((error: unknown) => {
      if (error instanceof NotFoundError) return null;
      throw error;
    });
    const state = skillState(skill, page?.source ?? null);
    if (state === "current" || (state === "missing" && options.add && !options.add(skill.name))) continue;
    if (state === "edited") {
      done.kept.push(skill.name);
      continue;
    }
    if (options.still && !(await options.still())) break;
    try {
      await vault.writePage(path, skill.text, { expectedHash: page?.hash ?? null });
      (state === "missing" ? done.added : done.updated).push(skill.name);
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
      // Written meanwhile: by this window's other offer of the same text (nothing to say), or by someone else.
      const now = await vault.readPage(path).then((p) => p.source, () => null);
      if (now !== skill.text) done.kept.push(skill.name);
    }
  }
  return done;
}
