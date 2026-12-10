import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { folderExists, freeImportRoot, type ImportManifest, type ImportReport } from "@thoth/importer-core";
import { Vault } from "@thoth/local-store";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { Modal } from "@thoth/app-ui/ui/Modal.tsx";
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

/** Where a run writes: a folder of this Private Space, or a new Private Space opened for it (closed with the wizard). */
interface Target {
  kind: DestKind;
  /** The vault folder ("" is a new space's top level), or the new space's folder on disk. */
  root: string;
  service: ImportService;
  close?: () => Promise<void>;
}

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
  const { platform, importService: service, revision, vault, connection, registerLeave, switchVault } = useSession();
  const w = useDesktopStrings().wizard;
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
  const scanRef = useRef<ScanResult | null>(null);
  scanRef.current = scan;
  const target = useRef<Target | null>(null);
  /** A pick, a start or a resume is under way: a second one does nothing. */
  const busy = useRef(false);
  /** Resolves when the current run has settled. */
  const settled = useRef<Promise<void>>(Promise.resolve());
  const leave = useRef<{ answer: Promise<boolean>; resolve(stop: boolean): void } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const release = useCallback(async () => {
    const held = target.current;
    target.current = null;
    await settled.current;
    await held?.close?.().catch(() => undefined);
  }, []);

  // An unrun scan holds the source open, and a new Private Space is open for the run: both close with the wizard.
  useEffect(
    () => () => {
      const held = scanRef.current;
      if (held && held.manifest.state === "planned") void service.discard(held);
      void release();
    },
    [service, release],
  );
  // Focus goes to the step's heading: when the wizard opens, after the opener is done with focus (a closing palette
  // gives it back); on each new step, in that step's own commit, so a key pressed on its button is never taken by a
  // late focus move.
  const shown = useRef(false);
  useEffect(() => {
    heading.current?.focus();
    shown.current = true;
  }, []);
  useLayoutEffect(() => {
    if (shown.current) heading.current?.focus();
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

  /** Opens the new Private Space for the run. Nothing is written into a folder that holds anything. */
  const openSpace = async (root: string): Promise<Target> => {
    const opened = await platform.openVault(root);
    try {
      const entries = (await opened.fs.list("")).filter((e) => e.name !== ".thoth" && e.name !== ".DS_Store");
      if (entries.length > 0 || opened.shared) throw new Error(w.where.notEmpty);
      const { vault: other } = await Vault.open({ fs: opened.fs, sql: opened.sql });
      return {
        kind: "space",
        root,
        service: service.forVault(other),
        close: async () => {
          await other.close().catch(() => undefined);
          await opened.close();
        },
      };
    } catch (e) {
      await opened.close().catch(() => undefined);
      throw e;
    }
  };

  const begin = async () => {
    const held = scanRef.current;
    if (!held || busy.current || !final?.ok) return;
    busy.current = true;
    setError(null);
    setPreparing(true);
    let run: Target | null = null;
    try {
      if (dest === "folder") {
        // Checked again at the press: if the name was taken meanwhile, the new name shows and nothing starts.
        const root = await freeImportRoot(exists, final.want);
        if (root !== final.root) return setFinal({ ok: true, root, want: final.want });
        run = { kind: "folder", root, service };
      } else run = await openSpace(final.root);
      const planned = await run.service.replan(held, { destinationRoot: run.kind === "folder" ? run.root : "", conflictPolicy: "rename", addIdentityFrontmatter: identity });
      await release();
      target.current = run;
      setInto(run);
      setScan(planned);
      setStep("run");
      settled.current = start(planned, run.service);
    } catch (e) {
      if (run !== null && target.current !== run) await run.close?.().catch(() => undefined);
      setError(message(e));
    } finally {
      setPreparing(false);
      busy.current = false;
    }
  };

  const resumeJob = async (job: ImportManifest) => {
    if (busy.current || view.status === "running") return;
    await drop();
    await release();
    const run: Target = { kind: "folder", root: job.options.destinationRoot, service };
    target.current = run;
    setInto(run);
    setStep("run");
    settled.current = resume(job.jobId, job.options.destinationRoot, service);
  };

  const importOther = () => {
    const run = target.current;
    if (!run || !view.jobId || view.status === "running") return;
    setStep("run");
    settled.current = resume(view.jobId, view.destinationRoot, run.service);
  };

  // Move to Done when a run settles.
  useEffect(() => {
    if (step === "run" && (view.status === "finished" || view.status === "failed")) setStep("done");
  }, [step, view.status]);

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
    await drop();
    await release();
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
              onOther={importOther}
              onAgain={() => void again()}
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
    </div>
  );
}
