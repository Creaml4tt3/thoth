/** The host's backups (ADR-0059) in memory, for desktop tests on Node. */
import type { BackupStatus, Backups, RestoreResult } from "@thoth/platform";

export class FakeBackups implements Backups {
  state: BackupStatus = { folder: null, last: null, lastGood: null, running: null, kept: 0 };
  /** What the folder dialog answers. */
  picked: string | null = "/Volumes/Backup Drive/Thoth";
  runs: boolean[] = [];
  revealed = 0;
  /** A run that fails says why. */
  failWith: "missing" | "full" | "denied" | "failed" | null = null;
  /** Resolves a run that is held (to see its progress). */
  hold: (() => void) | null = null;
  holding = false;
  clock = Date.UTC(2026, 11, 1, 9, 30);

  async status() {
    return structuredClone(this.state);
  }
  async choose() {
    if (this.picked === null) return null;
    this.state.folder = this.picked;
    this.state.stoppedFolder = null;
    return this.status();
  }
  async stop() {
    this.state.stoppedFolder = this.state.folder ?? this.state.stoppedFolder ?? null;
    this.state.folder = null;
    return this.status();
  }
  /** "Turn back on" finds the stopped folder gone. */
  folderGone = false;
  resumes = 0;
  async resume() {
    this.resumes++;
    if (this.folderGone) throw Object.assign(new Error("The backup folder isn't there anymore (is the drive connected?). Choose a folder instead."), { code: "ENOENT" });
    this.state.folder = this.state.stoppedFolder ?? null;
    this.state.stoppedFolder = null;
    return this.status();
  }
  async run(auto: boolean) {
    this.runs.push(auto);
    if (!this.state.folder) {
      if (auto) return this.status();
      throw Object.assign(new Error("Choose a folder for backups first"), { code: "BAD_ARGUMENT" });
    }
    if (this.holding) {
      this.state.running = { done: 3, total: 10 };
      await new Promise<void>((resolve) => (this.hold = resolve));
      this.state.running = null;
    }
    const at = this.clock;
    if (this.failWith) this.state.last = { at, ok: false, reason: this.failWith };
    else {
      this.state.last = { at, ok: true };
      this.state.lastGood = { at, file: "Notes - Thoth backup 2026-12-01 0930 (3fa2c1).zip", files: 42, bytes: 3 * 1024 * 1024 };
      this.state.kept++;
    }
    return this.status();
  }
  async reveal() {
    this.revealed++;
  }
  /** What "Restore from a backup" answers (null: a dialog was cancelled), or the error it throws. */
  restoreAnswer: RestoreResult | Error | null = null;
  async restore() {
    if (this.restoreAnswer instanceof Error) throw this.restoreAnswer;
    return structuredClone(this.restoreAnswer);
  }
}
