/**
 * Thoth's skills on share (plan 2026-12-03 Task 9): when this window's Private Space is shared with connected apps, its
 * skills are written without a button. A missing skill is added once per computer and Space: the names written are
 * kept in the webview's localStorage (like the sidebar's layout), so a skill the person deleted on purpose does not
 * come back on every open. Outdated ones are brought up to date (exact past text only); edited ones are kept.
 */
import { NotFoundError, type Vault } from "@thoth/local-store";
import { installThothSkills, skillPath, THOTH_SKILLS, type BundledSkill } from "./thoth-skills.ts";

export const SKILLS_OFFERED_PREFIX = "thoth.desktop.skillsOffered.";

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // storage can be disabled; then a missing skill is offered again next time
  }
}

export function offered(root: string): string[] {
  try {
    const value: unknown = JSON.parse(storage()?.getItem(SKILLS_OFFERED_PREFIX + root) ?? "[]");
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function remember(root: string, names: readonly string[]): void {
  try {
    storage()?.setItem(SKILLS_OFFERED_PREFIX + root, JSON.stringify([...new Set([...offered(root), ...names])].sort()));
  } catch {
    // full or disabled storage: offered again next time
  }
}

/**
 * Writes this Space's skills as sharing it asks; returns the paths written, for the views to re-read. `shared` is asked
 * right before each write, so a Space unshared meanwhile (in another window) gets nothing more.
 */
export async function offerSkills(
  vault: Pick<Vault, "readPage" | "writePage">,
  root: string,
  skills: readonly BundledSkill[] = THOTH_SKILLS,
  options: { shared?: () => Promise<boolean> } = {},
): Promise<string[]> {
  const seen = offered(root);
  if (options.shared && !(await options.shared())) return [];
  const done = await installThothSkills(vault, skills, { add: (name) => !seen.includes(name), ...(options.shared ? { still: options.shared } : {}) });
  const there = await Promise.all(
    skills.map((s) =>
      vault.readPage(skillPath(s.name)).then(
        () => s.name,
        (error: unknown) => {
          if (error instanceof NotFoundError) return null;
          throw error;
        },
      ),
    ),
  );
  remember(root, there.filter((n): n is string => n !== null));
  return [...done.added, ...done.updated].map(skillPath);
}
