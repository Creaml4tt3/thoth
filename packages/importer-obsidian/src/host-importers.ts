import { openArchiveSource, openFolderSource, type HostImporter, type ScanLimits } from "@thoth/importer-core";
import { OBSIDIAN_DIR, obsidianProvider, zippedVaultRoot } from "./provider.ts";

/**
 * An Obsidian vault folder. Needs a directory host. A folder with no
 * `.obsidian/` is a plain folder of Markdown: kind and system `folder`.
 */
export const ObsidianVaultImporter: HostImporter<Partial<ScanLimits>> = {
  id: "ObsidianVaultImporter",
  sourceKind: "obsidian-vault",
  hostKind: "directory",
  async openHost(host, limits, signal) {
    const source = await openFolderSource(host, limits, signal);
    const vault = source.entries.some((e) => e.path.startsWith(`${OBSIDIAN_DIR}/`));
    return { source, provider: vault ? obsidianProvider() : { ...obsidianProvider(), system: "folder", sourceKind: "folder" } };
  },
};

/** A zipped Obsidian vault. Needs a file host. */
export const ObsidianZipImporter: HostImporter<Partial<ScanLimits>> = {
  id: "ObsidianZipImporter",
  sourceKind: "obsidian-zip",
  hostKind: "file",
  async openHost(host, limits, signal) {
    return { source: await openArchiveSource(host, limits, signal ? { signal } : undefined), provider: { ...obsidianProvider(), sourceKind: "obsidian-zip", rootPrefix: zippedVaultRoot } };
  },
};
