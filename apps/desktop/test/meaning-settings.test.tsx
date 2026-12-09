// @vitest-environment jsdom
/**
 * Meaning search in Settings (Phase 2, plan Task 8): the Modules card (copied from OCR's states) and the per-Private-
 * Space switch. The host is a fake that answers like `module.*` with `module: "meaning"` and `meaning.*`; the host's
 * own rules are tested in Rust.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MeaningFillProgress, MeaningJob, MeaningModule, MeaningModuleStatus, MeaningPages, MeaningScope, MeaningScopeState, MeaningSearch, MeaningSettings, MeaningSimilar, Modules, ModuleStatus } from "@thoth/platform";
import { act } from "@testing-library/react";
import { cleanup, openApp, openSettingsAt, screen, waitFor, within, type Harness } from "./support/render.tsx";
import { createNodePlatform, tempDirs } from "./support/node-platform.ts";
import { seed } from "./support/fixtures.ts";

const MB = 1_048_576;

/** What the host's refusal looks like to the app: an error with its code. */
const refused = (code: string) => Object.assign(new Error("refused"), { code });

const IDLE: MeaningModuleStatus = {
  available: true,
  reason: null,
  model: null,
  installed: null,
  program: null,
  update: null,
  downloadSize: 260 * MB,
  size: 0,
  offered: true,
  autoUpdate: false,
  job: { state: "idle" },
};

class FakeMeaningModule implements MeaningModule {
  calls: string[] = [];
  state: MeaningModuleStatus = { ...IDLE };
  refuse: string | null = null;
  listeners = new Set<(s: MeaningModuleStatus) => void>();
  fillListeners = new Set<(p: MeaningFillProgress) => void>();
  emit(change: Partial<MeaningModuleStatus>) {
    this.state = { ...this.state, ...change };
    for (const l of this.listeners) l(this.state);
  }
  job(job: MeaningJob) {
    this.emit({ job });
  }
  fill(done: number, total: number, failed?: string) {
    for (const l of this.fillListeners) l({ vault: "v", done, total, ...(failed ? { failed } : {}) });
  }
  private async call(name: string) {
    this.calls.push(name);
    if (this.refuse) throw refused(this.refuse);
    return this.state;
  }
  async status(options?: { refresh?: boolean }) {
    this.calls.push(options?.refresh ? "status:refresh" : "status");
    return this.state;
  }
  install() {
    return this.call("install");
  }
  cancel() {
    return this.call("cancel");
  }
  remove() {
    return this.call("remove");
  }
  async setAutoUpdate(on: boolean) {
    this.calls.push(`auto:${on}`);
    this.state = { ...this.state, autoUpdate: on };
    return this.state;
  }
  async onProgress(listener: (s: MeaningModuleStatus) => void) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }
  async onFillProgress(listener: (p: MeaningFillProgress) => void) {
    this.fillListeners.add(listener);
    return () => void this.fillListeners.delete(listener);
  }
}

class FakeModules implements Modules {
  readonly meaning = new FakeMeaningModule();
  async status(): Promise<ModuleStatus> {
    return { available: false, runtime: null, models: [], autoUpdate: false, job: { state: "idle" } };
  }
  async install(): Promise<ModuleStatus> {
    return this.status();
  }
  async cancel(): Promise<ModuleStatus> {
    return this.status();
  }
  async remove(): Promise<ModuleStatus> {
    return this.status();
  }
  async restore(): Promise<ModuleStatus> {
    return this.status();
  }
  async setAutoUpdate(): Promise<ModuleStatus> {
    return this.status();
  }
  async read(): Promise<never> {
    throw new Error("not in these tests");
  }
  async cancelRead() {}
  async onProgress() {
    return () => undefined;
  }
  async onReadProgress() {
    return () => undefined;
  }
}

/** The Space's meaning search, made up. */
class FakeMeaning implements MeaningSearch {
  calls: string[] = [];
  installed: MeaningSettings | null = { floor: 0.3, sure: 0.56, k: 60 };
  state: MeaningScopeState = { scope: "memories", building: null };
  refuse: string | null = null;
  builders = new Set<(p: { done: number; total: number }) => void>();
  async status() {
    return this.installed;
  }
  async similar(): Promise<MeaningSimilar | null> {
    return null;
  }
  async fill() {}
  async scope() {
    this.calls.push("scope");
    return this.state;
  }
  async setScope(scope: MeaningScope) {
    this.calls.push(`set:${scope}`);
    if (this.refuse) throw refused(this.refuse);
    this.state = { scope, building: null };
    return scope;
  }
  async pages(): Promise<MeaningPages | null> {
    return null;
  }
  async onBuildProgress(listener: (p: { done: number; total: number; failed?: string }) => void) {
    this.builders.add(listener);
    return () => void this.builders.delete(listener);
  }
  build(done: number, total: number, failed?: string) {
    for (const l of this.builders) l({ done, total, ...(failed ? { failed } : {}) });
  }
}

const dirs = tempDirs();
let root: string;
let modules: FakeModules;
let meaning: FakeMeaning;
const card = () => modules.meaning;

beforeEach(async () => {
  localStorage.clear();
  root = await dirs.dir();
  await seed(root, { "Notes.md": "# Notes\n" });
  modules = new FakeModules();
  meaning = new FakeMeaning();
});
afterEach(async () => {
  cleanup();
  await dirs.cleanup();
});

async function openApp_(): Promise<Harness> {
  const app = await openApp(root, {}, createNodePlatform({ vault: root, modules, meaning }));
  await screen.findByRole("tree");
  return app;
}

async function openCard(): Promise<Harness> {
  const app = await openApp_();
  await openSettingsAt(app, "Modules");
  await screen.findByRole("heading", { name: "Meaning search" });
  return app;
}

async function openSwitch(): Promise<Harness> {
  const app = await openApp_();
  await openSettingsAt(app, "Private Space");
  await screen.findByRole("radiogroup", { name: /^Search by meaning/ });
  return app;
}

const group = () => screen.getByRole("group", { name: "Meaning search" });

describe("Private Space: Search by meaning", () => {
  it("the chosen option is in the group's accessible name, and changing it calls meaning.scope.set", async () => {
    const app = await openSwitch();
    expect(screen.getByRole("radiogroup", { name: "Search by meaning: Memories" })).toBeTruthy();
    expect((screen.getByRole("radio", { name: "Memories" }) as HTMLInputElement).checked).toBe(true);
    await app.user.click(screen.getByRole("radio", { name: "Memories and notes" }));
    await waitFor(() => expect(meaning.calls).toContain("set:all"));
    expect(await screen.findByRole("radiogroup", { name: "Search by meaning: Memories and notes" })).toBeTruthy();
    expect(screen.getByText(/Switching back to Memories deletes what Thoth made for your notes/)).toBeTruthy();
  });

  it("reads meaning.scope.get when it opens", async () => {
    meaning.state = { scope: "all", building: null };
    await openSwitch();
    expect(screen.getByRole("radiogroup", { name: "Search by meaning: Memories and notes" })).toBeTruthy();
    expect(meaning.calls).toContain("scope");
  });

  it("shows the build's progress from thoth:meaning-build-progress, announced politely at each tenth", async () => {
    meaning.state = { scope: "all", building: null };
    await openSwitch();
    act(() => meaning.build(1_000, 4_000));
    // The line is shown once and announced once (a hidden polite region).
    expect(await screen.findAllByText("Getting pages ready for meaning search… 1,000 of 4,000")).toHaveLength(2);
    const bar = screen.getByRole("progressbar", { name: /Getting pages ready for meaning search/ });
    expect(bar.getAttribute("value")).toBe("1000");
    const live = screen.getByTestId("progress-live");
    expect(live.getAttribute("role")).toBe("status");
    const said = live.textContent;
    // Inside the same tenth: the announcement stays; the next tenth: it moves.
    act(() => meaning.build(1_100, 4_000));
    expect(live.textContent).toBe(said);
    act(() => meaning.build(2_000, 4_000));
    expect(live.textContent).toBe("Getting pages ready for meaning search… 2,000 of 4,000");
    // Done: the line goes.
    act(() => meaning.build(4_000, 4_000));
    await waitFor(() => expect(screen.queryByRole("progressbar", { name: /Getting pages ready/ })).toBeNull());
  });

  it("shows no progress line until there is something to do (never 0 of 0)", async () => {
    meaning.state = { scope: "all", building: { done: 0, total: 0 } };
    await openSwitch();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.queryByText(/0 of 0/)).toBeNull();
    act(() => meaning.build(0, 0));
    expect(screen.queryByText(/0 of 0/)).toBeNull();
    act(() => meaning.build(10, 40));
    expect(await screen.findAllByText("Getting pages ready for meaning search… 10 of 40")).toHaveLength(2);
  });

  it("a build that failed drops its line at once and says why in the card's words", async () => {
    meaning.state = { scope: "all", building: null };
    await openSwitch();
    act(() => meaning.build(10, 40));
    await screen.findByRole("progressbar", { name: /Getting pages ready/ });
    act(() => meaning.build(10, 40, "MEANING_FAILED"));
    expect((await screen.findByRole("alert")).textContent).toBe("Meaning search stopped working. Remove it in Settings → Modules and download it again.");
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("a build that failed with another code drops its line and adds no text", async () => {
    meaning.state = { scope: "all", building: null };
    await openSwitch();
    act(() => meaning.build(10, 40));
    await screen.findByRole("progressbar", { name: /Getting pages ready/ });
    act(() => meaning.build(10, 40, "MEANING_TIMEOUT"));
    await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a window that opens mid-build starts from meaning.scope.get's building", async () => {
    meaning.state = { scope: "all", building: { done: 40, total: 120 } };
    await openSwitch();
    expect(await screen.findAllByText("Getting pages ready for meaning search… 40 of 120")).toHaveLength(2);
  });

  it("without the module the switch is disabled, says why, and the button opens Settings → Modules", async () => {
    meaning.installed = null;
    const app = await openSwitch();
    expect((screen.getByRole("radio", { name: "Memories and notes" }) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole("radio", { name: "Memories" }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText("Download meaning search in Settings → Modules to use this.")).toBeTruthy();
    await app.user.click(screen.getByRole("button", { name: "Open Settings" }));
    expect(await screen.findByRole("heading", { name: "Meaning search" })).toBeTruthy();
  });

  it("a refused change goes back and says why", async () => {
    meaning.refuse = "MEANING_NOT_INSTALLED";
    const app = await openSwitch();
    await app.user.click(screen.getByRole("radio", { name: "Memories and notes" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Meaning search isn't downloaded yet. Download it in Settings → Modules.");
    expect(screen.getByRole("radiogroup", { name: "Search by meaning: Memories" })).toBeTruthy();
  });

  it("the radios are reachable by keyboard", async () => {
    const app = await openSwitch();
    await app.user.tab();
    const radios = screen.getAllByRole("radio") as HTMLInputElement[];
    await app.user.click(radios[0]!);
    expect(document.activeElement).toBe(radios[0]);
    await app.user.keyboard("{ArrowDown}");
    await waitFor(() => expect(meaning.calls).toContain("set:all"));
  });
});

describe("Settings → Modules: Meaning search", () => {
  it("download shows its size, then progress with a labelled bar, and cancel", async () => {
    const app = await openCard();
    expect(within(group()).getByText(/Lets your agents find a memory by what it means/)).toBeTruthy();
    await app.user.click(within(group()).getByRole("button", { name: "Download (260.0 MB)" }));
    expect(card().calls).toContain("install");
    act(() => card().job({ state: "downloading", received: 5 * MB, total: 20 * MB }));
    const bar = await within(group()).findByRole("progressbar", { name: "Download progress" });
    expect(bar.getAttribute("value")).toBe(String(5 * MB));
    expect(within(group()).getByText("25% (5.0 MB of 20.0 MB)")).toBeTruthy();
    await app.user.click(within(group()).getByRole("button", { name: "Cancel" }));
    expect(card().calls).toContain("cancel");
  });

  it("downloading with no total yet says so", async () => {
    await openCard();
    act(() => card().job({ state: "downloading", received: 0, total: null }));
    // No total, nothing to measure yet: the filling moon beside the words (motion rule 8).
    expect((await within(group()).findByText("Downloading…")).querySelector("svg.working-moon")).not.toBeNull();
  });

  it("checking says what it checks", async () => {
    await openCard();
    act(() => card().job({ state: "checking" }));
    const status = await within(group()).findByRole("status");
    expect(status.textContent).toBe("Checking that it understands a test question…");
    expect(status.querySelector("svg.working-moon")).not.toBeNull();
    expect((within(group()).queryByRole("button", { name: /Download/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("installed shows what it uses, with Remove; an update shows Update", async () => {
    card().state = { ...IDLE, model: "voyage-4-nano", installed: "q4-1", program: "1", size: 243 * MB, update: "q4-2", downloadSize: 6 * MB };
    const app = await openCard();
    expect(within(group()).getByText("Uses 243.0 MB")).toBeTruthy();
    expect(within(group()).getByText("A better model is ready (6.0 MB)")).toBeTruthy();
    await app.user.click(within(group()).getByRole("button", { name: "Update" }));
    expect(card().calls).toContain("install");
    await app.user.click(within(group()).getByRole("button", { name: "Remove" }));
    expect(card().calls).toContain("remove");
  });

  it("each failure has its own words, and the test failure says it kept what you had", async () => {
    await openCard();
    const seen = new Set<string>();
    for (const reason of ["offline", "verify", "disk", "cancelled", "failed", "test"] as const) {
      act(() => card().job({ state: "failed", reason }));
      const alert = await within(group()).findByRole(reason === "cancelled" ? "status" : "alert");
      await waitFor(() => expect(alert.textContent).not.toBe(""));
      seen.add(alert.textContent!);
      if (reason === "test") expect(alert.textContent).toBe("The new model did not pass its test, so Thoth kept what you had.");
    }
    expect(seen.size).toBe(6);
  });

  it("each refused call says why, in the host's code", async () => {
    const app = await openCard();
    const texts: Record<string, string> = {
      MODULE_BUSY: "Another download is running. Wait for it to finish or cancel it first.",
      MEANING_BUSY: "Meaning search is downloading. Wait for it to finish or cancel it first.",
      MEANING_NOT_INSTALLED: "Meaning search isn't downloaded yet. Download it in Settings → Modules.",
      MEANING_FAILED: "Meaning search stopped working. Remove it in Settings → Modules and download it again.",
      MEANING_CHANGED: "The meaning search files changed on disk. Remove meaning search and download it again.",
    };
    for (const [code, text] of Object.entries(texts)) {
      card().refuse = code;
      await app.user.click(within(group()).getByRole("button", { name: /Download/ }));
      expect((await within(group()).findByRole("alert")).textContent).toBe(text);
    }
  });

  it("not available: the computer's reason, and the build's reason, with no buttons", async () => {
    card().state = { ...IDLE, available: false, reason: "computer", offered: false };
    await openCard();
    expect(within(group()).getByText("Meaning search isn't available on this computer. It needs a Mac with Apple silicon, or Windows or Linux on 64-bit Intel or AMD.")).toBeTruthy();
    expect(within(group()).queryAllByRole("button")).toHaveLength(0);
    expect(within(group()).queryByRole("switch")).toBeNull();
    act(() => card().emit({ reason: "build" }));
    expect(await within(group()).findByText("Meaning search isn't available in this build.")).toBeTruthy();
  });

  it("the auto-update switch calls module.settings for meaning", async () => {
    const app = await openCard();
    const toggle = within(group()).getByRole("switch", { name: "Update the meaning model automatically" }) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    expect(within(group()).getByText(/it also gets a newer meaning model/)).toBeTruthy();
    await app.user.click(toggle);
    await waitFor(() => expect(card().calls).toContain("auto:true"));
    expect(toggle.checked).toBe(true);
  });

  it("shows the memory fill's progress while it runs, and politely", async () => {
    card().state = { ...IDLE, model: "voyage-4-nano", installed: "q4-1", size: 243 * MB };
    await openCard();
    act(() => card().fill(300, 2_000));
    expect(await within(group()).findAllByText("Getting memories ready for meaning search… 300 of 2,000")).toHaveLength(2);
    expect(within(group()).getByRole("progressbar", { name: /Getting memories ready/ }).getAttribute("value")).toBe("300");
    act(() => card().fill(2_000, 2_000));
    await waitFor(() => expect(within(group()).queryByText(/Getting memories ready/)).toBeNull());
  });

  it("shows no fill line at 0 of 0", async () => {
    card().state = { ...IDLE, model: "voyage-4-nano", installed: "q4-1", size: 243 * MB };
    await openCard();
    act(() => card().fill(0, 0));
    expect(within(group()).queryByText(/Getting memories ready/)).toBeNull();
    expect(within(group()).queryByRole("progressbar")).toBeNull();
  });

  it("a failed fill drops its line at once and shows the card's text for the code", async () => {
    card().state = { ...IDLE, model: "voyage-4-nano", installed: "q4-1", size: 243 * MB };
    await openCard();
    act(() => card().fill(300, 2_000));
    await within(group()).findByRole("progressbar", { name: /Getting memories ready/ });
    act(() => card().fill(300, 2_000, "MEANING_CHANGED"));
    expect((await within(group()).findByRole("alert")).textContent).toBe("The meaning search files changed on disk. Remove meaning search and download it again.");
    expect(within(group()).queryByRole("progressbar")).toBeNull();
  });

  it("a failed fill with another code drops its line and adds no text", async () => {
    card().state = { ...IDLE, model: "voyage-4-nano", installed: "q4-1", size: 243 * MB };
    await openCard();
    act(() => card().fill(300, 2_000));
    await within(group()).findByRole("progressbar", { name: /Getting memories ready/ });
    act(() => card().fill(300, 2_000, "MEANING_TIMEOUT"));
    await waitFor(() => expect(within(group()).queryByRole("progressbar")).toBeNull());
    expect(within(group()).queryByRole("alert")).toBeNull();
  });

  it("a lost final event still drops the fill line after 15 s", async () => {
    card().state = { ...IDLE, model: "voyage-4-nano", installed: "q4-1", size: 243 * MB };
    await openCard();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      act(() => card().fill(300, 2_000));
      expect(within(group()).getByRole("progressbar", { name: /Getting memories ready/ })).toBeTruthy();
      act(() => void vi.advanceTimersByTime(15_001));
      expect(within(group()).queryByRole("progressbar")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads the Thai card", async () => {
    // The switch's own words come from the same strings file: a quick guard that the Thai set is whole.
    const { th } = await import("../src/strings/th.ts");
    const { en } = await import("../src/strings/en.ts");
    expect(Object.keys(th.modules.errors).sort()).toEqual(Object.keys(en.modules.errors).sort());
    expect(Object.keys(th.settings.meaningScope).sort()).toEqual(Object.keys(en.settings.meaningScope).sort());
    expect(th.modules.meaningFilling(1_234, 5_000)).toContain("1,234");
  });
});
