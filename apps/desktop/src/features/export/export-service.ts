import { basename, stripExtension } from "@thoth/domain";
import type { ExportTarget } from "@thoth/app-ui/editor/host.ts";
import type { PageMedia } from "@thoth/app-ui/editor/media.ts";
import type { ServerDirectory } from "@thoth/app-ui/workspace/directory.ts";
import type { Strings } from "@thoth/app-ui/strings/en.ts";
import type { ExportPage } from "./ExportView.tsx";

export type { ExportTarget };

/** The workspace turned export off (ADR-0009); the message is shown as it is. */
export class ExportRefused extends Error {}

export interface ExportService {
  /**
   * Re-checks the rule, then reads the page. Every entry point calls this first, and Copy/Save/Print call it again.
   * `inline`: images come as data URLs, which (unlike object URLs) still load in another window (Export as PDF).
   */
  open(target: ExportTarget, options?: { inline?: boolean }): Promise<ExportPage>;
  /** Private: true. Workspace: a fresh `listWorkspaces()`, never the directory's cached state. */
  allowed(target: ExportTarget): Promise<boolean>;
}

/** An image the page refers to as a URL an <img> can load; null when it cannot be shown. */
export async function imageUrl(media: PageMedia, src: string): Promise<string | null> {
  const loaded = await media.load(src);
  if (loaded.state === "ready") return URL.createObjectURL(new Blob([loaded.bytes as BlobPart], { type: loaded.mimeType }));
  return loaded.state === "remote" ? loaded.url : null;
}

/** The same image as a `data:` URL. Read from the bytes: the app's CSP lets no fetch read a `blob:` URL. */
export async function imageDataUrl(media: PageMedia, src: string): Promise<string | null> {
  const loaded = await media.load(src);
  if (loaded.state === "remote") return loaded.url;
  if (loaded.state !== "ready") return null;
  const reader = new FileReader();
  return await new Promise<string>((resolve, reject) => {
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error("The image could not be read"));
    reader.readAsDataURL(new Blob([loaded.bytes as BlobPart], { type: loaded.mimeType }));
  });
}

export function createExportService(deps: {
  vault: (path: string) => Promise<string>;
  directory: Pick<ServerDirectory, "client">;
  /** The images of one page (page-relative paths resolve against it). */
  media: (target: ExportTarget) => PageMedia;
  restricted: Strings["export"]["restricted"];
}): ExportService {
  const allowed = async (target: ExportTarget): Promise<boolean> => {
    if (target.kind === "private") return true;
    const list = await deps.directory.client(target.server).listWorkspaces();
    const workspace = list.find((w) => w.id === target.workspace);
    return workspace !== undefined && !workspace.exportRestricted;
  };
  return {
    allowed,
    async open(target, options) {
      if (!(await allowed(target))) throw new ExportRefused(deps.restricted);
      const media = (src: string) => (options?.inline ? imageDataUrl : imageUrl)(deps.media(target), src);
      if (target.kind === "private") return { title: stripExtension(basename(target.path)), markdown: await deps.vault(target.path), media };
      const page = await deps.directory.client(target.server).getPage(target.workspace, target.page);
      return { title: page.revision.title, markdown: page.markdown, media };
    },
  };
}
