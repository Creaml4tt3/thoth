/**
 * What the import wizard needs, and nothing more. The UI is coded against
 * `ImportService`; `createImportService` implements it on the shared pipeline
 * in `@thoth/importer-core`. How a source is opened is injected (`openSource`).
 */
import {
  buildReport,
  listManifests,
  recordImportState,
  planImport,
  resumeImport,
  runImport,
  type ImportFolderNames,
  type ImportManifest,
  type ImportOptions,
  type ImportPhase,
  type ImportPreview,
  type ImportProvider,
  type ImportReport,
  type ImportSource,
  undoImport,
  type UndoReport,
} from "@thoth/importer-core";
import type { ImportSourceKind } from "@thoth/domain";
import type { Vault } from "@thoth/local-store";

export interface ScanResult {
  preview: ImportPreview;
  manifest: ImportManifest;
  source: ImportSource;
  provider: ImportProvider;
}

export interface ImportProgress {
  phase: ImportPhase;
  done: number;
  total: number;
}

export interface RunHandlers {
  signal?: AbortSignal;
  onProgress?: (progress: ImportProgress) => void;
}

export interface ImportService {
  /** Opens and validates a source and plans the import. Writes nothing to the vault. */
  scan(kind: ImportSourceKind, location: string, options?: Partial<ImportOptions>, names?: ImportFolderNames): Promise<ScanResult>;
  /** Plans again over the same open source with new destination or options. Writes nothing. */
  replan(scan: ScanResult, options: Partial<ImportOptions>): Promise<ScanResult>;
  /** Releases a scan that will not be run. */
  discard(scan: ScanResult): Promise<void>;
  /** Runs a planned job. Resolves with a report even when cancelled (state `cancelled`). */
  run(scan: ScanResult, handlers?: RunHandlers): Promise<ImportReport>;
  /** Re-opens the job's source from its manifest and continues. */
  resume(jobId: string, handlers?: RunHandlers): Promise<ImportReport>;
  /** Jobs that did not finish (any state but `completed`). */
  listJobs(): Promise<ImportManifest[]>;
  /** Takes the whole job back out: every file it wrote that is unchanged since; edited ones stay (`kept`). */
  undo(jobId: string): Promise<UndoReport>;
  /** The same service on another Private Space: an import into a new one runs there. */
  forVault(vault: Vault): ImportService;
}

export type OpenSource = (kind: ImportSourceKind, location: string, signal?: AbortSignal) => Promise<{ source: ImportSource; provider: ImportProvider }>;

/** An import run ended: with its report, or null when it threw. Not called for a scan or a discarded plan. */
export type ImportFinished = (outcome: { jobId: string; destinationRoot: string; report: ImportReport | null }) => void;

/**
 * `shared` says whether another window has this Private Space open (ADR-0019). An unfinished job may then be running
 * there, so none is offered for resume until this window is the only one. `onFinished` hears every import that ended.
 */
export function createImportService(vault: Vault, openSource: OpenSource, options: { shared?: () => Promise<boolean>; onFinished?: ImportFinished } = {}): ImportService {
  const { onFinished } = options;

  const plan = async (source: ImportSource, provider: ImportProvider, options: Partial<ImportOptions> | undefined, names?: ImportFolderNames): Promise<ScanResult> => {
    const { manifest, preview } = await planImport({ vault, source, provider, ...(options ? { options } : {}), ...(names ? { names } : {}) });
    return { preview, manifest, source, provider };
  };

  const execute = async ({ jobId, options: { destinationRoot } }: ImportManifest, start: () => Promise<ImportReport>) => {
    try {
      const report = await start();
      onFinished?.({ jobId, destinationRoot, report });
      return report;
    } catch (error) {
      onFinished?.({ jobId, destinationRoot, report: null });
      throw error;
    }
  };

  return {
    async scan(kind, location, options, names) {
      const { source, provider } = await openSource(kind, location);
      try {
        return await plan(source, provider, options, names);
      } catch (error) {
        await source.close().catch(() => undefined);
        throw error;
      }
    },

    replan: (scan, options) => plan(scan.source, scan.provider, options),

    async discard(scan) {
      await scan.source.close().catch(() => undefined);
    },

    run: (scan, handlers) =>
      execute(scan.manifest, () => runImport(vault, scan.source, scan.manifest, handlers).finally(() => scan.source.close().catch(() => undefined))),

    async resume(jobId, handlers) {
      const manifests = await listManifests(vault.fs);
      const manifest = manifests.find((m) => m.jobId === jobId);
      if (!manifest) throw new Error(`Import job ${jobId} was not found`);
      if (manifest.state === "completed") return buildReport(manifest);
      const signal = handlers?.signal;
      return execute(manifest, async () => {
        let opened: Awaited<ReturnType<OpenSource>> | undefined;
        try {
          if (!signal?.aborted) opened = await openSource(manifest.sourceKind, manifest.sourceLocation, signal);
        } catch (error) {
          if (!signal?.aborted) throw error;
        }
        if (!opened || signal?.aborted) {
          await opened?.source.close().catch(() => undefined);
          await recordImportState(vault, manifest, "cancelled");
          return buildReport(manifest);
        }
        try {
          return await resumeImport(vault, jobId, opened.source, handlers);
        } finally {
          await opened.source.close().catch(() => undefined);
        }
      });
    },

    async listJobs() {
      if (await (options.shared?.() ?? false)) return [];
      return (await listManifests(vault.fs)).filter((m) => m.state !== "completed").sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    },

    undo: (jobId) => undoImport(vault, jobId),

    // A new Private Space is open in this window only, so it is never shared.
    forVault: (other) => createImportService(other, openSource, { ...(onFinished ? { onFinished } : {}) }),
  };
}
