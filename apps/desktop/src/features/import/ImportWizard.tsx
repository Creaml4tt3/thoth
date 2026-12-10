import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { folderExists, freeImportRoot, type ImportManifest, type ImportReport } from "@thoth/importer-core";
import { Vault } from "@thoth/local-store";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { Modal } from "@thoth/app-ui/ui/Modal.tsx";
import { toast } from "@thoth/app-ui/ui/toast.ts";
import { stripExtension } from "@thoth/domain";
import { useSession } from "../../app/context.ts";
import { useDesktopStrings, type DesktopStrings } from "../../strings/index.ts";
import { checkDestination, sourceKindFor, STEPS, type Format, type Step, type System } from "./model.ts";
import type { ImportService, ScanResult } from "./service.ts";
import { useStepGuard } from "./guard.ts";
import { ChooseSource } from "./steps/ChooseSource.tsx";
import { Preview } from "./steps/Preview.tsx";
import { Report } from "./steps/Report.tsx";
import { RunProgress } from "./steps/RunProgress.tsx";
import { spaced, tail, Where, type DestKind, type FinalName } from "./steps/Where.tsx";
import { useImportRun } from "./useImportRun.ts";

interface Props {
  onClose(): void;
  onOpenFolder(folder: string): void;
  onOpenPage(path: string): void;
}

/** Where a run writes: a folder of this Private Space, or a new Private Space (opened for each run, resume or undo). */
interface Target {
  kind: DestKind;
  /** The vault folder, or the new space's folder on disk (the import goes to its top level). */
  root: string;
}

/** Edited pages a message names; the rest are counted. */
const NAMED = 3;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** `a` is `b`, or one holds the other: a new Private Space must not sit inside this one, nor around it. */
const nested = (a: string, b: string) => {
  const norm = (p: string) => p.replace(/[\\/]+$/, "").replace(/\\/g, "/");
  const [x, y] = [norm(a), norm(b)];
  return x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
};

/** The Done step's headline. */
export function headline(report: ImportReport, t: DesktopStrings["wizard"]["report"]): string {
  const total = report.imported.pages + report.imported.attachments + report.imported.databases;
  if (report.state === "completed") return t.headline.completed;
  if (report.left > 0) return t.partial(total, total + report.left);
  return report.state === "failed" ? t.headline.failed : t.headline.other;
}

/**
 * The import wizard in five steps (spec 6.4): Source, Scan, Where, Import, Done. It only reads the source and always
 * makes something new, a folder or a Private Space, so nothing is merged into or overwritten. Stop keeps what came in;
 * leaving the screen while it runs (another tab, closing this one, Esc) asks first. Repeated input never takes a second
 * step (`useStepGuard`), and a pick, a start or a resume runs one at a time.
 */
export function ImportWizard({ onClose, onOpenFolder }: Props) {
  const { platform, importService: service, revision, vault, connection, registerLeave, switchVault, refresh, flushAll } = useSession();
  const { wizard: w, pageHistory } = useDesktopStrings();
  const { view, start, resume, cancel, reset } = useImportRun();
  const [step, setStep] = useState<Step>("source");
  const guard = useStepGuard(step);
  const [system, setSystem] = useState<System>("notion");
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dest, setDest] = useState<DestKind>("folder");
  const [name, setName] = useState("");
  const [space, setSpace] = useState<{ root: string; empty: boolean } | null>(null);
  const [final, setFinal] = useState<FinalName>(null);
  const [identity, setIdentity] = useState(true);
  const [preparing, setPreparing] = useState(false);
  const [into, setInto] = useState<Target | null>(null);
  const [asking, setAsking] = useState(false);
  const [removing, setRemoving] = useState(false);
  const scanRef = useRef<ScanResult | null>(null);
  scanRef.current = scan;
  const target = useRef<Target | null>(null);
  /** A pick, a start or a resume is under way: a second one does nothing. */
  const busy = useRef(false);
  /** Resolves when the current run has settled. */
  const settled = useRef<Promise<void>>(Promise.resolve());
  const leave = useRef<{ answer: Promise<boolean>; resolve(stop: boolean): void } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const wizard = useRef<HTMLDivElement>(null);

  const live = useRef(true);

  // An unrun scan holds the source open; release it when the wizard goes away.
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      const held = scanRef.current;
      if (held && held.manifest.state === "planned") void service.discard(held);
    };
  }, [service]);
  // Focus goes to the step's heading: when the wizard opens, after the opener is done with focus (a closing palette
  // gives it back); on each new step, in that step's own commit, so a key pressed on its button is never taken by a
  // late focus move.
  const shown = useRef(false);
  useEffect(() => {
    heading.current?.focus();
    shown.current = true;
  }, []);
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (shown.current && (focused === document.body || wizard.current?.contains(focused))) heading.current?.focus();
  }, [step]);

  const drop = useCallback(async () => {
    const held = scanRef.current;
    setScan(null);
    if (held) await service.discard(held);
  }, [service]);

  const pick = async (format: Format) => {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    try {
      const location = await platform.pickImportSource(format === "zip" ? "file" : "directory");
      if (!location) return;
      setScanning(true);
      await drop();
      const result = await service.scan(sourceKindFor(system, format), location, undefined, w.folders);
      setScan(result);
      setName(result.manifest.options.destinationRoot);
      setStep("scan");
    } catch (e) {
      setError(message(e));
    } finally {
      setScanning(false);
      busy.current = false;
    }
  };

  // The final name, checked against what is there, while Where shows: what the button says is what the import uses.
  const exists = useCallback((path: string) => folderExists((dir) => vault.fs.list(dir))(path), [vault]);
  useEffect(() => {
    if (step !== "where") return;
    if (dest === "space") return setFinal(space === null ? { ok: false, reason: "none" } : space.empty ? { ok: true, root: space.root, want: space.root } : { ok: false, reason: "notEmpty" });
    const check = checkDestination(name);
    if (!check.ok) return setFinal(check);
    setFinal(null);
    let live = true;
    void freeImportRoot(exists, check.root).then(
      (root) => live && setFinal({ ok: true, root, want: check.root }),
      (e) => live && setError(message(e)),
    );
    return () => {
      live = false;
    };
  }, [step, dest, name, space, exists, revision]);

  const pickSpace = async () => {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    try {
      const root = await platform.pickVaultFolder();
      if (!root) return;
      // Only a hint before the folder opens; the run checks the folder itself once it is open.
      const held = await platform.inspectFolder?.(root).catch(() => null);
      setSpace({ root, empty: !nested(root, connection.root) && !(held && (held.markdown || held.thoth || held.obsidian)) });
    } catch (e) {
      setError(message(e));
    } finally {
      busy.current = false;
    }
  };

  /** Opens a new Private Space for one run, resume or undo. A `fresh` one must be empty: nothing is added to a folder that holds anything. */
  const openSpace = async (root: string, fresh: boolean): Promise<{ service: ImportService; close(): Promise<void> }> => {
    const opened = await platform.openVault(root);
    try {
      const entries = fresh ? (await opened.fs.list("")).filter((e) => e.name !== ".thoth" && e.name !== ".DS_Store") : [];
      if (entries.length > 0 || (fresh && opened.shared)) throw new Error(w.where.notEmpty);
      // Recovery is for whoever opens the space to work in it; this handle only runs the import's own steps.
      const { vault: other } = await Vault.open({ fs: opened.fs, sql: opened.sql, recover: false });
      return {
        service: service.forVault(other),
        close: async () => {
          await other.close().catch(() => undefined);
          await opened.close().catch(() => undefined);
        },
      };
    } catch (e) {
      await opened.close().catch(() => undefined);
      throw e;
    }
  };
  const withService = async <T,>(run: Target, act: (on: ImportService) => Promise<T>): Promise<T> => {
    if (run.kind === "folder") return act(service);
    const opened = await openSpace(run.root, false);
    try {
      return await act(opened.service);
    } finally {
      await opened.close();
    }
  };

  const showRun = (attempt: Promise<void>) => {
    setStep("run");
    settled.current = attempt.then(() => {
      if (live.current) setStep("done");
    });
    return settled.current;
  };

  const begin = async () => {
    const held = scanRef.current;
    if (!held || busy.current || !final?.ok) return;
    busy.current = true;
    setError(null);
    setPreparing(true);
    let opened: Awaited<ReturnType<typeof openSpace>> | null = null;
    try {
      let on = service;
      let run: Target;
      if (dest === "folder") {
        // Checked again at the press: if the name was taken meanwhile, the new name shows and nothing starts.
        const root = await freeImportRoot(exists, final.want);
        if (root !== final.root) return setFinal({ ok: true, root, want: final.want });
        run = { kind: "folder", root };
      } else {
        opened = await openSpace(final.root, true);
        on = opened.service;
        run = { kind: "space", root: final.root };
      }
      const planned = await on.replan(held, { destinationRoot: run.kind === "folder" ? run.root : "", conflictPolicy: "rename", addIdentityFrontmatter: identity });
      target.current = run;
      setInto(run);
      setScan(planned);
      const close = opened?.close;
      opened = null;
      await showRun(start(planned, on).finally(() => close?.()));
    } catch (e) {
      await opened?.close();
      setError(message(e));
    } finally {
      setPreparing(false);
      busy.current = false;
    }
  };

  const resumeJob = async (job: ImportManifest) => {
    if (busy.current || view.status === "running") return;
    busy.current = true;
    try {
      await drop();
      const run: Target = { kind: "folder", root: job.options.destinationRoot };
      target.current = run;
      setInto(run);
      await showRun(resume(job.jobId, job.options.destinationRoot, (handlers) => service.resume(job.jobId, handlers)));
    } finally {
      busy.current = false;
    }
  };

  const importOther = async () => {
    const run = target.current;
    const jobId = view.jobId;
    if (!run || !jobId || busy.current || view.status === "running") return;
    busy.current = true;
    try {
      await showRun(resume(jobId, view.destinationRoot, (handlers) => withService(run, (on) => on.resume(jobId, handlers)), view.report ?? undefined));
    } finally {
      busy.current = false;
    }
  };

  /**
   * Takes the whole import back out (one Undo, over every run of the job; DECISIONS.md, Import): only files that still
   * have the bytes it wrote. Pages edited since stay and are named. The wizard, if it still shows that job, starts over.
   */
  const takeOut = async (run: Target, jobId: string) => {
    const id = `import:${jobId}`;
    toast(w.undo.working, { kind: "loading", id });
    try {
      if (!(await flushAll())) {
        toast(pageHistory.deleted.unsaved, { kind: "error", id });
        return;
      }
      const report = await withService(run, (on) => on.undo(jobId));
      await refresh().catch(() => undefined);
      const names = report.kept.map((path) => stripExtension(tail(path)));
      const kept = names.length > 0 ? w.undo.kept(names.slice(0, NAMED), Math.max(0, names.length - NAMED)) : "";
      toast([w.undo.removed(report.removed.length), kept].filter(Boolean).join(" "), { kind: "info", id });
      if (live.current && target.current === run) void again();
    } catch (e) {
      toast(w.undo.failed(message(e)), { kind: "error", id });
    }
  };
  const remove = () => {
    const run = target.current;
    setRemoving(false);
    if (run && view.jobId) void takeOut(run, view.jobId);
  };

  // A whole import that came in offers Undo, on a toast that names where it went. A newer choice about it (Undo, Remove)
  // takes the toast's id, so this Undo cannot run twice.
  const offered = useRef<string | null>(null);
  useEffect(() => {
    const report = view.report;
    const run = target.current;
    if (!report || !run || report.state !== "completed" || !report.undoable || offered.current === report.jobId) return;
    const total = report.imported.pages + report.imported.attachments + report.imported.databases;
    if (total === 0) return;
    offered.current = report.jobId;
    toast(w.undo.done(total, whereText(run)), { kind: "success", id: `import:${report.jobId}`, actions: [{ label: w.undo.undo, undo: true, onClick: () => void takeOut(run, report.jobId) }] });
  });

  // Leaving while it runs asks first (DECISIONS.md, Import): a tab change, a switch of Private Space. A closing window is
  // locked (nothing can be clicked), so there the import stops at the next item, keeping what came in, and it closes.
  const running = view.status === "running";
  const askLeave = useCallback(() => {
    if (!leave.current) {
      let resolve!: (stop: boolean) => void;
      const answer = new Promise<boolean>((r) => (resolve = r));
      leave.current = { answer, resolve };
      setAsking(true);
    }
    return leave.current.answer;
  }, []);
  const answerLeave = (stop: boolean) => {
    const held = leave.current;
    leave.current = null;
    setAsking(false);
    if (!stop) return held?.resolve(false);
    cancel();
    void settled.current.then(() => held?.resolve(true));
  };
  useEffect(() => {
    if (!running) return;
    return registerLeave(() => {
      if (!document.body.hasAttribute("inert")) return askLeave();
      cancel();
      return settled.current.then(() => true);
    });
  }, [running, registerLeave, askLeave, cancel]);
  // The run ended while the question was open: nothing is left to stop.
  useEffect(() => {
    if (running || !leave.current) return;
    leave.current.resolve(true);
    leave.current = null;
    setAsking(false);
  }, [running]);

  const again = async () => {
    reset();
    setInto(null);
    target.current = null;
    await drop();
    setSpace(null);
    setDest("folder");
    setError(null);
    setStep("source");
  };

  const closeAndReset = () => {
    reset();
    onClose();
  };

  const whereText = (run: Target | null) => (run === null ? "" : run.kind === "space" ? w.report.space(tail(run.root)) : run.root === "" ? w.source.topLevel : `“${spaced(run.root)}”`);
  const open = () => {
    const run = target.current;
    if (!run) return;
    reset();
    if (run.kind === "space") void switchVault(run.root);
    else onOpenFolder(run.root);
  };

  const index = STEPS.indexOf(step);
  const title =
    step === "source"
      ? w.source.title
      : step === "scan"
        ? w.preview.title(scan?.preview.sourceLabel ?? "")
        : step === "where"
          ? w.where.title
          : step === "run"
            ? view.cancelling
              ? w.run.cancelling
              : w.run.title
            : view.report
              ? headline(view.report, w.report)
              : w.report.headline.other;
  return (
    <div
      ref={wizard}
      className="wizard"
      role="region"
      aria-label={w.region}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !running || asking) return;
        e.preventDefault();
        void askLeave();
      }}
    >
      <header className="wz-head">
        <div>
          <p className="label">{w.stepOf(index + 1, STEPS.length)}</p>
          <h2 ref={heading} tabIndex={-1} className="wz-title">
            {title}
          </h2>
        </div>
        {!running && (
          <Button variant="quiet" small onClick={closeAndReset}>
            {w.close}
          </Button>
        )}
      </header>
      <ol className="wz-steps" aria-label={w.stepsLabel}>
        {STEPS.map((s, i) => (
          <li key={s} data-state={i < index ? "done" : i === index ? "current" : "todo"} aria-current={i === index ? "step" : undefined}>
            {w.steps[s]}
          </li>
        ))}
      </ol>
      {step === "source" && (
        <ChooseSource
          service={service}
          revision={revision}
          system={system}
          onSystem={setSystem}
          scanning={scanning}
          error={error}
          onPick={(format) => void pick(format)}
          onResume={(job) => void resumeJob(job)}
          resumeDisabled={running}
          guard={guard}
        />
      )}
      {step === "scan" && scan && <Preview preview={scan.preview} manifest={scan.manifest} onBack={() => void drop().then(() => setStep("source"))} onNext={() => setStep("where")} guard={guard} />}
      {step === "where" && (
        <Where
          spaceLabel={connection.label}
          dest={dest}
          onDest={setDest}
          name={name}
          onName={setName}
          final={final}
          spaceRoot={space?.root ?? null}
          onPickSpace={() => void pickSpace()}
          identity={identity}
          onIdentity={setIdentity}
          busy={preparing}
          error={error}
          onBack={() => setStep("scan")}
          onStart={() => void begin()}
          guard={guard}
        />
      )}
      {step === "run" && <RunProgress view={view} where={whereText(into)} onStop={cancel} guard={guard} />}
      {step === "done" && (
        <>
          {view.error && (
            <p role="alert" className="alert alert-danger">
              {view.error}
            </p>
          )}
          {view.report ? (
            <Report
              report={view.report}
              where={whereText(into)}
              openName={into?.kind === "space" ? w.report.openSpace(tail(into.root)) : w.report.open(into?.root ? tail(into.root) : null)}
              openLabel={into?.kind === "space" ? w.report.openSpace(tail(into.root)) : w.report.openLabel(into?.root || null)}
              onOpen={open}
              onOther={() => void importOther()}
              onAgain={() => void again()}
              {...(view.report.undoable ? { onRemove: () => setRemoving(true) } : {})}
              guard={guard}
            />
          ) : (
            <div className="wz-actions">
              <Button variant="ghost" onClick={guard(() => void again())}>
                {w.backToStart}
              </Button>
            </div>
          )}
        </>
      )}
      {asking &&
        createPortal(
          <Modal title={w.leave.title} onClose={() => answerLeave(false)}>
            <p>{w.leave.body(whereText(into))}</p>
            <div className="modal-actions">
              <Button variant="quiet" data-autofocus="" onClick={() => answerLeave(false)}>
                {w.leave.keep}
              </Button>
              <Button variant="danger" data-guard="" onClick={() => answerLeave(true)}>
                {w.leave.stop}
              </Button>
            </div>
          </Modal>,
          document.body,
        )}
      {removing &&
        view.report &&
        createPortal(
          <Modal title={w.undo.title(view.report.imported.pages + view.report.imported.attachments + view.report.imported.databases)} onClose={() => setRemoving(false)}>
            <p>{w.undo.body(whereText(into))}</p>
            <div className="modal-actions">
              <Button variant="quiet" data-autofocus="" onClick={() => setRemoving(false)}>
                {w.undo.keep}
              </Button>
              <Button variant="danger" data-guard="" onClick={remove}>
                {w.undo.confirm(view.report.imported.pages + view.report.imported.attachments + view.report.imported.databases)}
              </Button>
            </div>
          </Modal>,
          document.body,
        )}
    </div>
  );
}
