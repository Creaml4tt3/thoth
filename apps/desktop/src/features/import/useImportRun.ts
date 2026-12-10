import { useCallback, useEffect, useRef, useState } from "react";
import type { ImportPhase, ImportReport } from "@thoth/importer-core";
import { useSession } from "../../app/context.ts";
import type { ImportService, RunHandlers, ScanResult } from "./service.ts";

export type PhaseProgress = Partial<Record<ImportPhase, { done: number; total: number }>>;

export interface RunView {
  status: "idle" | "running" | "finished" | "failed";
  jobId: string | null;
  /** Where the imported files go (shown in the report and used by "Open imported folder"). */
  destinationRoot: string;
  progress: PhaseProgress;
  /** Per-item failures, live while running (planned jobs) and final in the report. */
  failed: { sourcePath: string; error: string }[];
  report: ImportReport | null;
  error: string | null;
  cancelling: boolean;
}

const IDLE: RunView = { status: "idle", jobId: null, destinationRoot: "", progress: {}, failed: [], report: null, error: null, cancelling: false };

/**
 * Runs or resumes one job at a time and exposes its progress to the wizard. Each run names its service: the one of
 * this Private Space, or of a new one the import goes into. `start` and `resume` resolve when the run has settled.
 */
export function useImportRun() {
  const { refresh } = useSession();
  const [view, setView] = useState<RunView>(IDLE);
  const running = useRef<AbortController | null>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const drive = useCallback(
    async (id: string, destinationRoot: string, go: (handlers: RunHandlers) => Promise<ImportReport>, options?: { liveFailures?: () => RunView["failed"]; previous?: ImportReport }) => {
      if (running.current) return;
      const controller = (running.current = new AbortController());
      setView({ ...IDLE, status: "running", jobId: id, destinationRoot });
      try {
        const report = await go({
          signal: controller.signal,
          onProgress: (p) => {
            if (!live.current) return;
            setView((v) => ({ ...v, progress: { ...v.progress, [p.phase]: { done: p.done, total: p.total } }, ...(options?.liveFailures ? { failed: options.liveFailures() } : {}) }));
          },
        });
        await refresh().catch(() => undefined);
        if (live.current) setView((v) => ({ ...v, status: "finished", report, failed: report.failed, cancelling: false }));
      } catch (error) {
        await refresh().catch(() => undefined);
        if (live.current) setView((v) => ({ ...v, status: "failed", report: options?.previous ?? null, error: error instanceof Error ? error.message : String(error), cancelling: false }));
      } finally {
        running.current = null;
      }
    },
    [refresh],
  );

  const start = useCallback(
    (scan: ScanResult, service: ImportService) =>
      drive(scan.manifest.jobId, scan.manifest.options.destinationRoot, (h) => service.run(scan, h), {
        liveFailures: () => scan.manifest.items.filter((i) => i.state === "failed").map((i) => ({ sourcePath: i.sourcePath, error: i.error ?? "unknown error" })),
      }),
    [drive],
  );

  const resume = useCallback((id: string, destinationRoot: string, go: (handlers: RunHandlers) => Promise<ImportReport>, previous?: ImportReport) =>
    drive(id, destinationRoot, go, previous ? { previous } : undefined), [drive]);

  const cancel = useCallback(() => {
    if (!running.current) return;
    setView((v) => ({ ...v, cancelling: true }));
    running.current.abort();
  }, []);

  const reset = useCallback(() => setView(IDLE), []);

  return { view, start, resume, cancel, reset };
}
