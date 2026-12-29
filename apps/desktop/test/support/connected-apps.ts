/**
 * A fake of the host's Connected apps (ADR-0021, ADR-0048) for the desktop tests: the settings, the questions, the
 * requests a window answers, and the proposals the host keeps.
 */
import type {
  ConnectedAppProposal,
  ConnectedAppProposalText,
  ConnectedApps,
  ConnectedAppsLogEntry,
  ConnectedAppsSettings,
  DisconnectReport,
  McpAnswer,
  McpRequest,
  MemoryHistoryText,
  MemoryWritten,
  SetupApp,
  SetupPart,
  SetupState,
  SkillLinksReport,
  TerminalReport,
} from "@thoth/platform";

export const SIDECAR = "/Applications/Thoth.app/Contents/MacOS/thoth-mcp";
export const SOCKET = "/Users/someone/Library/Application Support/com.thothnotes.desktop/mcp/thoth.sock";
export const INSTRUCTIONS = "## Thoth\nThoth (the MCP server `thoth`) is my memory, shared by all my agents.";
const SKILL_FOLDERS: SetupState["files"] = [".agents", ".claude"].map((dir) => ({ path: `/Users/someone/${dir}/skills`, what: "skills", backup: false }));

export class FakeConnectedApps implements ConnectedApps {
  state: ConnectedAppsSettings = { available: true, enabled: false, listening: false, error: null, spaces: [], apps: [], pending: [], proposers: [], memories: true, memoryFolders: {}, folders: [], setup: { command: SIDECAR, args: ["--socket", SOCKET], instructions: INSTRUCTIONS } };
  calls: unknown[][] = [];
  answers: { id: string; answer: McpAnswer }[] = [];
  entries: ConnectedAppsLogEntry[] = [];
  /** The proposals kept, with their text. */
  kept: ConnectedAppProposalText[] = [];
  /** The memory writes without review, newest first, with their text. */
  history: MemoryHistoryText[] = [];
  private readonly requests = new Set<(r: McpRequest) => void>();
  private readonly pendings = new Set<(apps: string[]) => void>();
  private readonly proposalListeners = new Set<(open: number) => void>();
  private readonly memoryListeners = new Set<(written: MemoryWritten) => void>();

  private copy = () => structuredClone(this.state);
  async settings() {
    return this.copy();
  }
  async configure(change: { enabled?: boolean; spaces?: string[]; share?: string; unshare?: string; memories?: boolean; closed?: boolean }) {
    this.calls.push(["configure", change]);
    if (change.memories !== undefined) this.state.memories = change.memories;
    if (change.closed !== undefined) this.state.closed = change.closed;
    if (change.enabled !== undefined) Object.assign(this.state, { enabled: change.enabled, listening: change.enabled });
    if (change.spaces) this.state.spaces = change.spaces;
    if (change.share && !this.state.spaces.includes(change.share)) this.state.spaces = [...this.state.spaces, change.share];
    if (change.unshare) this.state.spaces = this.state.spaces.filter((s) => s !== change.unshare);
    return this.copy();
  }
  async decide(app: string, allow: boolean) {
    this.calls.push(["decide", app, allow]);
    const known = this.state.apps.find((a) => a.name === app);
    this.state.apps = [...this.state.apps.filter((a) => a.name !== app), { name: app, allowed: allow, decidedAt: "2026-10-26T09:00:00Z", propose: known?.propose ?? null }];
    this.state.pending = this.state.pending.filter((p) => p !== app);
    this.emitPending();
    return this.copy();
  }
  async forget(app: string) {
    this.calls.push(["forget", app]);
    this.state.apps = this.state.apps.filter((a) => a.name !== app);
    return this.copy();
  }
  async log() {
    return this.entries;
  }
  async answer(id: string, answer: McpAnswer) {
    this.answers.push({ id, answer });
  }
  async mayPropose(app: string, allow: boolean, withoutReview?: boolean) {
    this.calls.push(withoutReview === undefined ? ["mayPropose", app, allow] : ["mayPropose", app, allow, withoutReview]);
    this.state.apps = this.state.apps.map((a) => (a.name === app ? { ...a, propose: allow, withoutReview: allow && withoutReview === true } : a));
    this.state.proposers = this.state.proposers.filter((p) => p !== app);
    this.emitPending();
    return this.copy();
  }
  async mayRemember(app: string, allow: boolean) {
    this.calls.push(["mayRemember", app, allow]);
    this.state.apps = this.state.apps.map((a) => (a.name === app ? { ...a, remember: allow } : a));
    return this.copy();
  }
  async memoryFolder(root: string, folder: string) {
    this.calls.push(["memoryFolder", root, folder]);
    this.state.memoryFolders = { ...this.state.memoryFolders, [root]: folder };
    this.state.folders = (this.state.folders ?? []).filter((r) => r !== root);
    this.emitPending();
    return this.copy();
  }
  /** An app first uses memory in a Private Space whose Memory folder holds the user's own pages. */
  asksForFolder(root: string) {
    this.state.folders = [...(this.state.folders ?? []), root];
    this.emitPending();
  }
  async proposals() {
    const proposals: ConnectedAppProposal[] = this.kept.map(({ before: _b, after: _a, ...summary }) => summary);
    return { proposals, open: this.open() };
  }
  async proposal(id: string) {
    const found = this.kept.find((p) => p.id === id);
    if (!found) throw Object.assign(new Error(`No proposal ${id}`), { code: "NOT_FOUND" });
    return { ...structuredClone(found), withoutReview: this.approved };
  }
  /** Whether the host still lets a window apply without review (ADR-0071). */
  approved = true;
  async settle(id: string, status: "applied" | "declined" | "conflicted") {
    this.calls.push(["settle", id, status]);
    const found = this.kept.find((p) => p.id === id);
    if (!found) throw new Error(`No proposal ${id}`);
    found.status = status;
    if (status !== "conflicted") Object.assign(found, { before: null, after: null, settledAt: "2026-11-02T10:00:00Z" });
    this.emitProposals();
    const { before: _b, after: _a, ...summary } = found;
    return summary;
  }
  /** Apps that already have another thoth server; `install` refuses them with EEXIST unless replacing. */
  taken = new Set<string>();
  /** What each app has now (`setupStatus`); `install` and `instruct` change it as the host would. */
  setup: Record<SetupApp, SetupState> = {
    "claude-code": {
      server: "none",
      instructions: "none",
      files: [
        { path: "/Users/someone/.claude.json", what: "server", backup: false },
        { path: "/Users/someone/.claude/CLAUDE.md", what: "instructions", backup: true },
        ...SKILL_FOLDERS,
      ],
      names: ["claude-code"],
      lastUsed: null,
    },
    codex: {
      server: "none",
      instructions: "none",
      files: [
        { path: "/Users/someone/.codex/config.toml", what: "server", backup: true },
        { path: "/Users/someone/.codex/AGENTS.md", what: "instructions", backup: true },
        ...SKILL_FOLDERS,
      ],
      names: ["codex-mcp-client"],
      lastUsed: null,
    },
    "claude-desktop": {
      server: "none",
      files: [{ path: "/Users/someone/Library/Application Support/Claude/claude_desktop_config.json", what: "server", backup: true }],
      names: [],
      lastUsed: null,
    },
    cursor: { server: "none", files: [{ path: "/Users/someone/.cursor/mcp.json", what: "server", backup: true }], names: [], lastUsed: null },
  };
  async install(app: SetupApp, replace?: boolean) {
    this.calls.push(replace ? ["install", app, true] : ["install", app]);
    const exists = () => Object.assign(new Error(`${app} already has a server called thoth`), { code: "EEXIST" });
    // As the host: an entry written by hand is never replaced, and exactly this one is left as it is.
    if (this.setup[app].server === "edited" || (this.taken.has(app) && !replace)) throw exists();
    if (this.setup[app].server === "this" && !replace) return { status: "already" as const };
    const replaced = this.taken.delete(app);
    this.setup[app].server = "this";
    return { status: replaced ? ("replaced" as const) : ("added" as const), file: `/Users/someone/.${app}/config`, backup: null };
  }
  async instruct(app: "claude-code" | "codex") {
    this.calls.push(["instruct", app]);
    this.setup[app].instructions = "this";
    const file = app === "codex" ? "/Users/someone/.codex/AGENTS.md" : "/Users/someone/.claude/CLAUDE.md";
    return { status: "added" as const, file, backup: `${file}.thoth.bak` };
  }
  async disconnect(app: SetupApp): Promise<DisconnectReport> {
    this.calls.push(["disconnect", app]);
    const now = this.setup[app];
    // As the host: what is not exactly Thoth's own is left alone, and an app the user denied stays denied.
    const out = (part: SetupPart, state: SetupState["server"] | SetupState["instructions"]) => {
      if (state !== "this" && state !== "outdated") return state === "edited" || state === "other" ? state : "absent";
      now[part] = "none";
      return "removed";
    };
    const report: DisconnectReport = { server: out("server", now.server), files: [] };
    if (now.instructions !== undefined) report.instructions = out("instructions", now.instructions);
    for (const { path, what } of now.files) {
      if (what !== "skills" && report[what] !== "absent") report.files.push({ path, what, backup: report[what] === "removed" && what !== "server" ? `${path}.thoth.bak` : null });
    }
    this.state.apps = this.state.apps.filter((a) => !a.allowed || !now.names.includes(a.name));
    if (app !== "cursor" && app !== "claude-desktop" && this.setup["claude-code"].server === "none" && this.setup.codex.server === "none") this.state.skillLinks = [];
    this.emitPending();
    return report;
  }
  async setupStatus() {
    return structuredClone(this.setup);
  }
  async revealSetup(app: SetupApp, what: SetupPart) {
    this.calls.push(["revealSetup", app, what]);
  }
  /** What `skillLinks` answers (its `on` follows the settings). */
  linkReport: Omit<SkillLinksReport, "on"> = { linked: [], skipped: [], folders: ["/Users/someone/.agents/skills"] };
  async skillLinks(root: string, on?: boolean) {
    this.calls.push(on === undefined ? ["skillLinks", root] : ["skillLinks", root, on]);
    if (on !== undefined) {
      this.state.skillLinks = [...(this.state.skillLinks ?? []).filter((r) => r !== root), ...(on ? [root] : [])];
      this.emitPending();
    }
    const linked = (this.state.skillLinks ?? []).includes(root);
    return { on: linked, ...(linked ? this.linkReport : { linked: [], skipped: [] , folders: [] }) };
  }
  /** `thoth` on PATH (`terminal`), as the host reports it; `terminalRefuses` makes the next switch fail as the host would. */
  terminalState: TerminalReport = { available: true, on: false, how: "link", path: "/Users/someone/.local/bin/thoth", onPath: false, profile: "/Users/someone/.zshrc", line: 'export PATH="$HOME/.local/bin:$PATH"' };
  terminalRefuses: Error | null = null;
  async terminal(on?: boolean) {
    this.calls.push(on === undefined ? ["terminal"] : ["terminal", on]);
    if (on === undefined) return structuredClone(this.terminalState);
    if (this.terminalRefuses) throw this.terminalRefuses;
    const was = this.terminalState.on;
    this.terminalState = { ...this.terminalState, on };
    const changed = on ? (was ? "already" : this.terminalState.how === "path" ? "added" : "linked") : was ? "removed" : "nothing";
    return { ...structuredClone(this.terminalState), changed, madeFolder: on && !was && this.terminalState.how !== "path" } as TerminalReport;
  }
  /** The name agents use for a shared Space, as the host labels it (folder name, then "(2)"…). */
  labels: Record<string, string> = {};
  async spaceLabel(root: string) {
    this.calls.push(["spaceLabel", root]);
    if (!this.state.spaces.includes(root)) throw Object.assign(new Error("This Private Space is not shared with connected apps"), { code: "NOT_FOUND" });
    return { label: this.labels[root] ?? root.split(/[\\/]/).pop()!, shared: this.state.spaces.length };
  }
  async memoryHistory() {
    return this.history.map(({ before: _b, after: _a, ...change }) => change);
  }
  async memoryChange(id: string) {
    const found = this.history.find((c) => c.id === id);
    if (!found) throw Object.assign(new Error(`No memory change ${id}`), { code: "NOT_FOUND" });
    return structuredClone(found);
  }
  async onMemories(listener: (written: MemoryWritten) => void) {
    this.memoryListeners.add(listener);
    return () => void this.memoryListeners.delete(listener);
  }
  /** An app wrote a memory without review: the host keeps it and tells the windows. */
  wrote(change: MemoryHistoryText) {
    this.history.unshift(change);
    for (const l of [...this.memoryListeners]) l({ app: change.app, action: change.action, root: change.root, space: change.space, path: change.path, title: change.title, afterHash: change.afterHash });
  }
  async onRequest(listener: (r: McpRequest) => void) {
    this.requests.add(listener);
    return () => void this.requests.delete(listener);
  }
  async onPending(listener: (apps: string[]) => void) {
    this.pendings.add(listener);
    return () => void this.pendings.delete(listener);
  }
  async onProposals(listener: (open: number) => void) {
    this.proposalListeners.add(listener);
    return () => void this.proposalListeners.delete(listener);
  }
  /** An app connects for the first time. */
  connect(app: string) {
    this.state.pending = [...this.state.pending, app];
    this.emitPending();
  }
  /** An allowed app proposes for the first time. */
  wantsToPropose(app: string) {
    this.state.proposers = [...this.state.proposers, app];
    this.emitPending();
  }
  /** An app's proposal reaches the host. */
  propose(proposal: Omit<ConnectedAppProposalText, "status" | "createdAt" | "expiresAt" | "pageId"> & { pageId?: string | null }) {
    this.kept.push({ pageId: null, status: "pending", createdAt: "2026-11-02T09:30:00Z", expiresAt: "2026-11-09T09:30:00Z", ...proposal });
    this.emitProposals();
  }
  open() {
    return this.kept.filter((p) => p.status === "pending" || p.status === "conflicted").length;
  }
  emitPending() {
    for (const l of [...this.pendings]) l([...this.state.pending]);
  }
  emitProposals() {
    for (const l of [...this.proposalListeners]) l(this.open());
  }
  request(r: McpRequest) {
    for (const l of [...this.requests]) l(r);
  }
}
