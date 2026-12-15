/**
 * The Private Space's starred folders (ADR-0027 amendment, 2026-12-15): `.thoth/folder-favorites.json`, a file of
 * its own beside `favorites.json`, so an older Thoth that rewrites `favorites.json` from `version` and `pages` cannot
 * erase them. A folder has no file to carry a stable id (ADR-0003), so folders are kept by vault path; a rename or
 * move made in the app rewrites them (`renameFolderFavorites`), and one made elsewhere leaves the star on the old
 * path, shown as missing until that path exists again. Thoth never drops a missing folder by itself.
 *
 * Writes are a compare-and-swap on the bytes read, retried on what another window wrote, like `favorites.json`.
 */
import { z } from "zod";
import { isReservedPath, normalizeVaultPath } from "@thoth/domain";
import { ConflictError, FavoritesFullError } from "./errors.ts";
import type { Vault } from "./vault.ts";

export const FOLDER_FAVORITES_PATH = ".thoth/folder-favorites.json";
export const MAX_FOLDER_FAVORITES = 200;
const ATTEMPTS = 4;

/** Loose: fields a later version adds are kept on write. */
const RecordSchema = z.looseObject({ version: z.literal(1), folders: z.array(z.unknown()) });

/** The folder's vault path as stored, or null for anything that is not one (empty, unsafe, inside `.thoth`). */
function folderPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    const path = normalizeVaultPath(raw);
    return path === raw && !isReservedPath(path) ? path : null;
  } catch {
    return null;
  }
}

const clean = (list: readonly unknown[]): string[] => [...new Set(list.map(folderPath).filter((p): p is string => p !== null))];

export interface FolderFavoritesRead {
  folders: string[];
  hash: string | null;
  /** The record's other fields, written back as they were. */
  rest?: Record<string, unknown>;
}

/** The starred folders, or none when the record is missing or broken; a bad entry drops only itself. Never throws. */
export async function readFolderFavorites(vault: Pick<Vault, "readRecordText">): Promise<FolderFavoritesRead> {
  try {
    const record = await vault.readRecordText(FOLDER_FAVORITES_PATH);
    if (!record) return { folders: [], hash: null };
    let value: unknown;
    try {
      value = JSON.parse(record.text);
    } catch {
      return { folders: [], hash: record.hash };
    }
    const parsed = RecordSchema.safeParse(value);
    if (!parsed.success) return { folders: [], hash: record.hash };
    const { version: _v, folders, ...rest } = parsed.data;
    return { folders: clean(folders).slice(0, MAX_FOLDER_FAVORITES), hash: record.hash, rest };
  } catch {
    return { folders: [], hash: null };
  }
}

/**
 * Changes the starred folders: `change` gets the list on disk and returns the new one, written only if the file has
 * not changed since it was read (else `change` runs again on the new list). Returns the list written. Throws
 * `FavoritesFullError` when the change would grow the list past the cap, and `ConflictError` when the file kept
 * changing under it.
 */
export async function updateFolderFavorites(
  vault: Pick<Vault, "readRecordText" | "writeRecordIfUnchanged">,
  change: (folders: readonly string[]) => readonly string[],
): Promise<string[]> {
  let last: unknown;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const now = await readFolderFavorites(vault);
    const next = clean(change(now.folders));
    if (next.length > MAX_FOLDER_FAVORITES && next.length > now.folders.length) throw new FavoritesFullError(MAX_FOLDER_FAVORITES);
    if (now.hash !== null && JSON.stringify(next) === JSON.stringify(now.folders)) return next;
    if (now.hash === null && next.length === 0) return next;
    try {
      await vault.writeRecordIfUnchanged(FOLDER_FAVORITES_PATH, { ...now.rest, version: 1, folders: next.slice(0, MAX_FOLDER_FAVORITES) }, now.hash);
      return next;
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
      last = error;
    }
  }
  throw last instanceof Error ? last : new Error("Folder favorites changed while they were written");
}

const under = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);

/** `folders` after the moves (`from`/`to` vault paths): a moved folder takes its new spelling, and so do those in it. */
export function movedFolders(folders: readonly string[], moves: readonly { from: string; to: string }[]): string[] {
  return folders.map((path) => {
    for (const { from, to } of moves) if (under(path, from)) return to + path.slice(from.length);
    return path;
  });
}

/** Rewrites the starred folders after moves made in the app, on the latest record. */
export const renameFolderFavorites = (vault: Pick<Vault, "readRecordText" | "writeRecordIfUnchanged">, moves: readonly { from: string; to: string }[]) =>
  updateFolderFavorites(vault, (folders) => movedFolders(folders, moves));

/** Unstars `paths` and the folders inside them (they were deleted in the app). */
export const forgetFolderFavorites = (vault: Pick<Vault, "readRecordText" | "writeRecordIfUnchanged">, paths: readonly string[]) =>
  updateFolderFavorites(vault, (folders) => folders.filter((f) => !paths.some((p) => under(f, p))));
