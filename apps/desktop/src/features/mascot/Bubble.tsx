/**
 * The mascot's prompt bubble: a small non-modal dialog anchored to the mascot and kept inside the window.
 *
 * Before a run: context chips (the current page by default, the text selected in the editor if any, and "+" for more
 * pages, folders, the whole Private Space or read-only workspace pages, with the existing context picker), the task,
 * the agent (Claude Code or Codex with its detection state), options (model, time limit, spending limit: off for Codex,
 * as before) and Start. While it runs: a compact streamed transcript and Cancel. After: what the agent answered
 * (plain text, with Copy answer), the outcome, the result of applying, Ask a follow-up (in the run's session tab, its
 * composer focused), Ask again and New task. A follow-up whose pages or settings are changed comes back to the form,
 * which says what it follows. When the run waits for
 * review, it says so and opens the review in the run's session tab (as a click on the mascot does then). While there is
 * a run, an "Open in a tab" icon in the head opens its session tab.
 *
 * It never covers the waiting card or a toast at the bottom of the page: where they are under it, it sits above them.
 * The head carries the Moon Ibis mark; a working run shows the working moon.
 *
 * Esc closes it and gives focus back to the mascot; a press outside closes it too. Everything a run does still goes
 * through the Agent service (review before apply, compare-and-swap, read-only workspace copies).
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import type { AgentEvent, AgentInstallationStatus } from "@thoth/agent-core";
import { BUDGET_CHOICES_USD, TIME_LIMIT_MINUTES } from "@thoth/agent-core";
import { basename, stripExtension } from "@thoth/domain";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { IconButton } from "@thoth/app-ui/ui/IconButton.tsx";
import { Mark } from "@thoth/app-ui/ui/Mark.tsx";
import { Select } from "@thoth/app-ui/ui/Select.tsx";
import { tip, tipIfClipped } from "@thoth/app-ui/ui/Tooltip.tsx";
import { useSession } from "../../app/context.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { ContextPicker } from "../agents/ContextPicker.tsx";
import { Answer, EventLine, Outcome, StoppedNotice, providerOf, taskTitle } from "../agents/parts.tsx";
import { MAX_EXCERPT, PROVIDER_FEATURES, workspaceChoiceKey, type AgentsService, type AgentsState } from "../agents/service.ts";
import { AGENT_PROVIDERS } from "../agents/settings.ts";
import type { Insets, Size } from "./placement.ts";
import { WorkingMoon } from "@thoth/app-ui/ui/WorkingMoon.tsx";

const GAP = 10;
const MARGIN = 8;
const WIDTH = 380;
/** The newest transcript lines shown in the bubble; the whole transcript is in the review tab and the history. */
const SHOWN_EVENTS = 40;

export interface BubbleAnchor {
  left: number;
  top: number;
  size: number;
  h: "left" | "right";
  v: "top" | "bottom";
  /** False when the mascot is not on the page: no tail pointing at it. */
  tail?: boolean;
}

/** The top of what shows at the bottom of the page (the waiting card, toasts), and its sides, or null when empty. */
function useStackTop(): { top: number; left: number; right: number } | null {
  const [rect, setRect] = useState<{ top: number; left: number; right: number } | null>(null);
  useLayoutEffect(() => {
    const stack = document.querySelector<HTMLElement>("[data-panel-stack]");
    if (!stack) return;
    const measure = () => {
      const r = stack.getBoundingClientRect();
      setRect(r.height > 0 ? { top: r.top, left: r.left, right: r.right } : null);
    };
    measure();
    window.addEventListener("resize", measure);
    if (typeof ResizeObserver === "undefined") return () => window.removeEventListener("resize", measure);
    const ro = new ResizeObserver(measure);
    ro.observe(stack);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  return rect;
}

/** The text selected in a page editor, if any. */
export function editorSelection(): string | null {
  const selection = globalThis.getSelection?.();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const node = selection.anchorNode;
  const element = node instanceof Element ? node : node?.parentElement;
  if (!element?.closest(".ProseMirror, .cm-editor")) return null;
  const text = selection.toString().trim();
  return text === "" ? null : text.slice(0, MAX_EXCERPT);
}

const words = (text: string) => text.split(/\s+/).filter(Boolean).length;

function useDefaultContext(agents: AgentsService, excerpt: string | null) {
  const { tabs, servers } = useSession();
  useLayoutEffect(() => {
    const s = agents.getState();
    if (s.phase !== "idle") return;
    const { draft, settings } = s;
    const target = tabs.active.target;
    const empty = draft.selection.length === 0 && !draft.wholeSpace && draft.workspace.length === 0;
    if (empty && target.kind === "page" && settings.allowPrivate) agents.setDraft({ selection: [target.path] });
    if (empty && target.kind === "workspace" && settings.allowWorkspace) {
      const ws = servers.workspace(target.server, target.workspace);
      const page = servers.getState().trees[`${target.server}\n${target.workspace}`]?.nodes.find((n) => n.id === target.page);
      if (ws && page) agents.addWorkspacePage({ server: target.server, workspace: target.workspace, page: target.page, title: page.title, workspaceName: ws.name });
    }
    // The selected text is page text: the service offers it only where the rules for its page allow (Permissions,
    // and a workspace's export rule).
    if (excerpt && target.kind === "page") agents.offerExcerpt({ text: excerpt, from: target.path, source: "private" });
    if (excerpt && target.kind === "workspace") agents.offerExcerpt({ text: excerpt, from: null, source: "workspace", server: target.server, workspace: target.workspace });
    // Once per opening of the bubble.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

function Chips({ state, agents, onAdd, adding }: { state: AgentsState; agents: AgentsService; onAdd(): void; adding: boolean }) {
  const t = useDesktopStrings().mascot.bubble;
  const { draft } = state;
  const chips: { key: string; label: string; title?: string; remove(): void; kind: string }[] = [];
  if (draft.wholeSpace) chips.push({ key: "whole", label: t.wholeSpace, kind: "whole", remove: () => agents.setDraft({ wholeSpace: false }) });
  else
    for (const path of draft.selection)
      chips.push({ key: `p:${path}`, label: path.endsWith(".md") ? stripExtension(basename(path)) : `${basename(path)}/`, title: path, kind: path.endsWith(".md") ? "page" : "folder", remove: () => agents.setDraft({ selection: draft.selection.filter((p) => p !== path) }) });
  for (const c of draft.workspace) chips.push({ key: `w:${workspaceChoiceKey(c)}`, label: t.workspacePage(c.title), title: c.workspaceName, kind: "workspace", remove: () => agents.removeWorkspacePage(workspaceChoiceKey(c)) });
  if (draft.excerpt) chips.push({ key: "excerpt", label: t.selection(words(draft.excerpt.text)), title: draft.excerpt.text.slice(0, 200), kind: "excerpt", remove: () => agents.setDraft({ excerpt: null }) });
  return (
    <div className="bubble-context">
      <span className="bubble-label" id="bubble-context-label">
        {t.context}
      </span>
      <ul className="bubble-chips" aria-labelledby="bubble-context-label">
        {chips.map((c) => (
          <li key={c.key} className="bubble-chip" data-kind={c.kind}>
            <span className="bubble-chip-text" {...(c.title ? tip(c.label, undefined, c.title) : tipIfClipped(c.label))}>
              {c.label}
            </span>
            <button type="button" className="bubble-chip-remove" aria-label={t.remove(c.label)} onClick={c.remove}>
              <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true" focusable="false">
                <path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            </button>
          </li>
        ))}
        {chips.length === 0 && <li className="bubble-chip-none muted small">{t.contextNone}</li>}
        <li>
          <IconButton icon="plus" label={t.add} className="bubble-add" aria-expanded={adding} aria-controls="bubble-picker" onClick={onAdd} />
        </li>
      </ul>
    </div>
  );
}

function shortStatus(status: AgentInstallationStatus | undefined, checking: boolean, t: ReturnType<typeof useDesktopStrings>["agents"]["picker"]["short"]): string {
  if (!status || checking) return t.checking;
  return status.state === "ready" ? t.ready(status.version) : t[status.state];
}

function Form({ state, agents, focusNonce }: { state: AgentsState; agents: AgentsService; focusNonce: number }) {
  const all = useDesktopStrings().agents;
  const t = useDesktopStrings().mascot.bubble;
  const f = all.form;
  const p = all.providers[state.provider];
  const [adding, setAdding] = useState(false);
  const [tried, setTried] = useState(false);
  const task = useRef<HTMLTextAreaElement>(null);
  const problems = agents.draftProblems();
  const ready = state.status?.state === "ready";
  const busy = state.phase === "starting";
  const { draft, settings } = state;
  const budgetOn = PROVIDER_FEATURES[state.provider].budget;
  useEffect(() => {
    task.current?.focus({ preventScroll: true });
  }, [focusNonce]);
  const start = () => {
    setTried(true);
    if (problems.length === 0) void agents.start();
  };
  const notice = state.notice;
  const noticeText = (() => {
    if (!notice) return null;
    if (notice.kind === "reviewGone" || notice.kind === "workspaceOff") return all.notice[notice.kind] as string;
    const entry = all.notice[notice.refusal];
    return typeof entry === "function" ? entry(notice.workspace) : (entry ?? null);
  })();
  const defaultTime = f.timeOption(settings.timeMinutes);
  const defaultBudget = settings.budgetUsd === null ? f.noLimit : f.budgetOption(settings.budgetUsd);
  return (
    <form
      className="bubble-form"
      onSubmit={(e) => {
        e.preventDefault();
        start();
      }}
    >
      {draft.followUp && (
        <p className="bubble-followup small" data-testid="bubble-followup">
          <span>{t.followUpTo(taskTitle(agents.conversation(draft.followUp)[0]?.task.prompt ?? ""))}</span>{" "}
          <button type="button" className="sec-link" onClick={() => agents.setDraft({ followUp: null })}>
            {t.notFollowUp}
          </button>
        </p>
      )}
      <Chips state={state} agents={agents} adding={adding} onAdd={() => setAdding((a) => !a)} />
      {adding && (
        <div id="bubble-picker" className="bubble-picker agents">
          {/* The picker offers only what Permissions allow; each kind switched off is named. */}
          {!settings.allowPrivate && <p className="muted small">{f.privateOff}</p>}
          {!settings.allowWholeSpace && <p className="muted small">{f.wholeSpaceOff}</p>}
          {!settings.allowWorkspace && <p className="muted small">{f.workspaceOff}</p>}
          {(settings.allowPrivate || settings.allowWholeSpace || settings.allowWorkspace) && <ContextPicker state={state} agents={agents} disabled={busy} />}
          <div className="set-actions">
            <Button variant="ghost" small onClick={() => setAdding(false)}>
              {t.addDone}
            </Button>
          </div>
        </div>
      )}
      <label className="field bubble-task">
        <span className="bubble-label">{f.task}</span>
        <textarea ref={task} className="input" rows={3} value={draft.prompt} placeholder={t.taskHint} onChange={(e) => agents.setDraft({ prompt: e.target.value })} disabled={busy} onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            start();
          }
        }} />
      </label>
      <div className="bubble-row">
        <div className="field bubble-agent">
          <span id="bubble-agent-label" className="bubble-label">{t.agent}</span>
          <Select
            aria-labelledby="bubble-agent-label"
            value={state.provider}
            onChange={(v) => agents.selectProvider(v)}
            disabled={busy}
            options={AGENT_PROVIDERS.map((id) => ({ value: id, label: t.agentOption(all.providers[id].name, shortStatus(state.statuses[id], state.checking, all.picker.short)) }))}
          />
        </div>
      </div>
      {state.status && state.status.state !== "ready" && !state.checking && (
        <p className="alert alert-warning small" role="status" data-testid="bubble-agent-status" data-state={state.status.state}>
          {shortStatus(state.status, false, all.picker.short)}. <SettingsLink />
        </p>
      )}
      <details className="bubble-options">
        <summary>{t.options}</summary>
        <div className="bubble-options-grid">
          <div className="field">
            <label htmlFor="bubble-model">{f.model}</label>
            <input id="bubble-model" className="input" value={draft.model} list="bubble-models" onChange={(e) => agents.setDraft({ model: e.target.value })} disabled={busy} aria-describedby="bubble-model-hint" spellCheck={false} autoCapitalize="off" />
            <datalist id="bubble-models">
              {PROVIDER_FEATURES[state.provider].models.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
            <small id="bubble-model-hint" className="muted">
              {p.modelHint}
            </small>
          </div>
          <div className="field">
            <span id="bubble-time-label">{f.timeLimit}</span>
            <Select
              aria-labelledby="bubble-time-label"
              value={String(draft.timeMinutes)}
              disabled={busy}
              onChange={(v) => agents.setDraft({ timeMinutes: v === "default" ? "default" : Number(v) })}
              options={[{ value: "default", label: f.useDefault(defaultTime) }, ...TIME_LIMIT_MINUTES.map((m) => ({ value: String(m), label: f.timeOption(m) }))]}
            />
          </div>
          <div className="field">
            <label id="bubble-budget-label" htmlFor="bubble-budget">{f.budget}</label>
            {budgetOn ? (
              <Select
                id="bubble-budget"
                aria-labelledby="bubble-budget-label"
                aria-describedby="bubble-budget-hint"
                value={String(draft.budget)}
                disabled={busy}
                onChange={(v) => agents.setDraft({ budget: v === "default" ? "default" : v === "none" ? "none" : Number(v) })}
                options={[{ value: "default", label: f.useDefault(defaultBudget) }, ...BUDGET_CHOICES_USD.map((b) => ({ value: String(b), label: f.budgetOption(b) })), { value: "none", label: f.noLimit }]}
              />
            ) : (
              // Codex has no spending limit: the field says so instead of offering one that would not be enforced.
              <Select id="bubble-budget" aria-labelledby="bubble-budget-label" aria-describedby="bubble-budget-hint" value="unsupported" disabled onChange={() => undefined} options={[{ value: "unsupported", label: p.noBudget }]} data-testid="agent-budget-unsupported" />
            )}
            <small id="bubble-budget-hint" className="muted">
              {p.budgetHint}
            </small>
          </div>
        </div>
      </details>
      {tried && problems.length > 0 && (
        <ul role="alert" className="alert alert-danger agents-problems small">
          {problems.map((problem) => (
            <li key={problem}>{problem === "badModel" ? p.badModel : f[problem]}</li>
          ))}
        </ul>
      )}
      {noticeText && (
        <p role="alert" className="alert alert-danger small" data-testid="agent-notice" data-kind={notice?.kind === "refused" ? notice.refusal : notice?.kind}>
          {noticeText}
        </p>
      )}
      {state.error && (
        <p role="alert" className="alert alert-danger small">
          {state.error}
        </p>
      )}
      <p className="muted small bubble-caution">{p.caution}</p>
      <div className="bubble-actions">
        <SettingsLink />
        <Button variant="primary" type="submit" disabled={!ready || busy}>
          {busy ? f.starting : f.start}
        </Button>
      </div>
    </form>
  );
}

function SettingsLink() {
  const { openSettings } = useSession();
  const t = useDesktopStrings().mascot.bubble;
  return (
    <button type="button" className="sec-link" onClick={() => openSettings("agents")}>
      {t.settings}
    </button>
  );
}

function Transcript({ events, p, t }: { events: readonly AgentEvent[]; p: ReturnType<typeof providerOf>; t: ReturnType<typeof useDesktopStrings>["agents"]["run"] }) {
  const shown = useMemo(() => events.filter((e) => e.type !== "log" && e.type !== "exit").slice(-SHOWN_EVENTS), [events]);
  const end = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const list = end.current?.parentElement;
    if (list) list.scrollTop = list.scrollHeight;
  }, [shown.length]);
  return (
    <div role="log" aria-label={t.transcript} aria-live="polite" className="bubble-log">
      <ol className="agents-log" ref={end}>
        {shown.map((event, i) => (
          <EventLine key={i} event={event} t={t} p={p} />
        ))}
      </ol>
    </div>
  );
}

function Running({ state, agents, focusNonce }: { state: AgentsState; agents: AgentsService; focusNonce: number }) {
  const all = useDesktopStrings().agents;
  const t = useDesktopStrings().mascot.bubble;
  const p = providerOf(all, state.record?.provider.id ?? state.provider);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => cancel.current?.focus({ preventScroll: true }), [focusNonce]);
  return (
    <div className="bubble-run" aria-busy="true">
      {state.record && <p className="bubble-prompt">{state.record.task.prompt.split("\n")[0]}</p>}
      <p role="status" className="muted small bubble-working">
        <WorkingMoon />
        <span>{state.phase === "cancelling" ? all.run.cancelling : t.working}</span>
      </p>
      <Transcript events={state.events} p={p} t={all.run} />
      <div className="bubble-actions">
        <span />
        <Button ref={cancel} variant="danger" onClick={() => void agents.cancel()} disabled={state.phase !== "running"}>
          {state.phase === "cancelling" ? all.run.cancelling : all.run.cancel}
        </Button>
      </div>
    </div>
  );
}

function ReviewReady({ state, focusNonce, onOpen }: { state: AgentsState; focusNonce: number; onOpen(): void }) {
  const all = useDesktopStrings().agents;
  const t = useDesktopStrings().mascot.bubble;
  const record = state.record!;
  const p = providerOf(all, record.provider.id);
  const open = useRef<HTMLButtonElement>(null);
  useEffect(() => open.current?.focus({ preventScroll: true }), [focusNonce]);
  return (
    <div className="bubble-run">
      <p className="bubble-prompt">{record.task.prompt.split("\n")[0]}</p>
      <StoppedNotice record={record} t={all.run} />
      <p role="status">{t.reviewReady}</p>
      {state.events.length > 0 && <Transcript events={state.events} p={p} t={all.run} />}
      <div className="bubble-actions">
        <span />
        <Button ref={open} variant="primary" onClick={onOpen}>
          {t.openReview}
        </Button>
      </div>
    </div>
  );
}

function Finished({ state, agents, focusNonce, onFollowUp }: { state: AgentsState; agents: AgentsService; focusNonce: number; onFollowUp(): void }) {
  const all = useDesktopStrings().agents;
  const t = useDesktopStrings().mascot.bubble;
  const { openAgentReview } = useSession();
  const record = state.record!;
  const p = providerOf(all, record.provider.id);
  const next = useRef<HTMLButtonElement>(null);
  useEffect(() => next.current?.focus({ preventScroll: true }), [focusNonce]);
  const applied = state.results?.filter((r) => r.result === "applied").length ?? 0;
  return (
    <div className="bubble-run">
      <p className="bubble-prompt">{record.task.prompt.split("\n")[0]}</p>
      <StoppedNotice record={record} t={all.run} />
      {/* What the agent said, then the outcome; the whole transcript stays in the session tab and the history. */}
      {state.answer !== null && <Answer text={state.answer} id="bubble-answer" />}
      {state.results === null ? <Outcome record={record} t={all.run} p={p} answered={state.answer !== null} /> : <p role="status">{record.state === "discarded" ? all.applied.discarded : t.appliedSummary(applied)}</p>}
      <div className="bubble-actions">
        {state.results !== null ? (
          <Button variant="quiet" small onClick={() => openAgentReview()}>
            {t.openResult}
          </Button>
        ) : (
          <span />
        )}
        <span className="bubble-actions-end">
          {/* The next question of this conversation goes in its session tab, under the turns it follows. */}
          <Button variant="ghost" onClick={onFollowUp}>
            {t.followUp}
          </Button>
          <Button variant="ghost" onClick={() => void agents.askAgain()}>
            {t.askAgain}
          </Button>
          <Button ref={next} variant="primary" onClick={() => void agents.newTask()}>
            {all.applied.newTask}
          </Button>
        </span>
      </div>
    </div>
  );
}

export function Bubble({
  agents,
  state,
  anchor,
  view,
  insets,
  focusNonce,
  onClose,
  mascot,
  excerpt = null,
  motion = "full",
}: {
  agents: AgentsService;
  state: AgentsState;
  anchor: BubbleAnchor;
  view: Size;
  insets: Insets;
  focusNonce: number;
  onClose(refocus: boolean): void;
  mascot: RefObject<HTMLButtonElement | null>;
  excerpt?: string | null;
  /** The mascot's Motion setting (Off also when the OS asks for reduced motion): Off opens the bubble without its pop. */
  motion?: "full" | "calm" | "off";
}) {
  const t = useDesktopStrings().mascot.bubble;
  const box = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useDefaultContext(agents, excerpt);
  useEffect(() => {
    if (!state.status && !state.checking) void agents.detect();
    // Once: detection is slow and its result stays.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Kept in the window: above the mascot when it sits in the bottom half, below it otherwise, flush with its outer edge.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setHeight(el.getBoundingClientRect().height);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const stack = useStackTop();
  const width = Math.min(WIDTH, view.width - 2 * MARGIN);
  let left = anchor.h === "right" ? anchor.left + anchor.size - width : anchor.left;
  left = Math.max(MARGIN, Math.min(left, view.width - MARGIN - width));
  // The card and the toasts stay uncovered: where they are under the box, its bottom stays above them.
  const floor = stack && stack.left < left + width && stack.right > left ? stack.top - GAP : view.height - MARGIN;
  const above = anchor.v === "bottom";
  const room = above ? Math.min(anchor.top - GAP, floor) - insets.top : Math.min(view.height - MARGIN, floor) - (anchor.top + anchor.size + GAP);
  const maxHeight = Math.max(200, room);
  const shownHeight = Math.min(height, maxHeight);
  let top = above ? Math.min(anchor.top - GAP, floor) - shownHeight : anchor.top + anchor.size + GAP;
  top = Math.max(insets.top, Math.min(top, floor - shownHeight, view.height - MARGIN - shownHeight));
  const tail = Math.max(18, Math.min(width - 18, anchor.left + anchor.size / 2 - left));

  // A press outside (not on the mascot, which toggles it itself) closes the bubble.
  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target || box.current?.contains(target) || mascot.current?.contains(target)) return;
      // The footer's Assistant button toggles it itself, too.
      if (target instanceof Element && target.closest("[data-assistant-button]")) return;
      if (target instanceof Element && target.closest(".tooltip")) return;
      onClose(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [onClose, mascot]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    onClose(true);
  };

  const { openAgentReview, openAgentRun } = useSession();
  const running = state.phase === "starting" || state.phase === "running" || state.phase === "cancelling";
  const reviewing = (state.phase === "review" || state.phase === "applying") && state.record !== null;
  const finished = state.phase === "finished" && state.record !== null;
  return (
    <div
      ref={box}
      id="mascot-bubble"
      role="dialog"
      aria-modal="false"
      aria-labelledby="mascot-bubble-title"
      className="mascot-bubble"
      data-motion={motion}
      data-side={above ? "above" : "below"}
      data-tail={anchor.tail === false ? "none" : undefined}
      style={{ left: Math.round(left), top: Math.round(top), width, maxHeight, ["--tail-x" as string]: `${Math.round(tail)}px`, transformOrigin: `${Math.round(tail)}px ${above ? "100%" : "0"}` }}
      onKeyDown={onKeyDown}
    >
      <div className="bubble-head">
        <h2 id="mascot-bubble-title">
          <Mark size={16} />
          {t.title}
        </h2>
        <span className="bubble-head-actions">
          {(running || reviewing || finished) && state.record !== null && (
            <IconButton
              icon="open-tab"
              label={t.openInTab}
              onClick={() => {
                onClose(false);
                openAgentReview();
              }}
            />
          )}
          <IconButton icon="close" label={t.close} onClick={() => onClose(true)} />
        </span>
      </div>
      <div className="bubble-body">
        {running ? (
          <Running state={state} agents={agents} focusNonce={focusNonce} />
        ) : reviewing ? (
          <ReviewReady
            state={state}
            focusNonce={focusNonce}
            onOpen={() => {
              onClose(false);
              openAgentReview();
            }}
          />
        ) : finished ? (
          <Finished
            state={state}
            agents={agents}
            focusNonce={focusNonce}
            onFollowUp={() => {
              const run = state.record!.id;
              onClose(false);
              agents.composeFollowUp(run);
              openAgentRun(run);
            }}
          />
        ) : (
          <Form state={state} agents={agents} focusNonce={focusNonce} />
        )}
      </div>
    </div>
  );
}
