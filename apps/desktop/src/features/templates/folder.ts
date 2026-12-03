/**
 * Where `Templates/` is on disk (spec 2026-12-03 §1 rule 5), found when a template is picked: the folder's real
 * spelling, names compared as the vault compares them (`collisionKey`: case and Unicode form).
 */
import { collisionKey } from "@thoth/domain";
import type { Vault } from "@thoth/local-store";
import { TEMPLATES_FOLDER } from "@thoth/app-ui/templates/folder.ts";

/** A plain file is called `Templates`: no template can be written. */
export class TemplatesNotFolderError extends Error {
  constructor() {
    super("Templates is a file, not a folder");
    this.name = "TemplatesNotFolderError";
  }
}

/** More than one file in `Templates/` has this name in some case or Unicode form. */
export class AmbiguousTemplateError extends Error {
  readonly file: string;
  constructor(file: string) {
    super(`More than one file in Templates is called ${file}`);
    this.name = "AmbiguousTemplateError";
    this.file = file;
  }
}

/** The `Templates` folder as it is spelled on disk (`Templates` when there is none yet), and every file in it. */
export async function templatesOnDisk(vault: Pick<Vault, "scanFiles" | "listFolders">): Promise<{ folder: string; files: string[] }> {
  const key = collisionKey(TEMPLATES_FOLDER);
  const [{ files }, folders] = await Promise.all([vault.scanFiles(), vault.listFolders()]);
  if (files.some((f) => collisionKey(f) === key)) throw new TemplatesNotFolderError();
  // Two spellings on a case-sensitive disk: the one spelled `Templates` wins, else the first.
  const matching = folders.filter((f) => collisionKey(f) === key);
  const folder = matching.find((f) => f === TEMPLATES_FOLDER) ?? matching[0] ?? TEMPLATES_FOLDER;
  return { folder, files: files.filter((f) => collisionKey(f).startsWith(`${key}/`)) };
}
