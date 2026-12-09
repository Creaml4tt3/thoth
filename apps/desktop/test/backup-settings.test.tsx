// @vitest-environment jsdom
// Settings → Backups (ADR-0059, spec §2.4): off until a folder is chosen; then where they go, the cloud line, the last
// backup, Back up now with its progress, a failure with its reason and the last good one; the stale notice opens it.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, editorBox, openApp, openSettingsAt, screen, waitFor, within, type Harness } from "./support/render.tsx";
import { createFakeWindows, createNodePlatform, tempDirs } from "./support/node-platform.ts";
import { ALPHA, seed } from "./support/fixtures.ts";
import { FakeBackups } from "./support/backups.ts";

const dirs = tempDirs();
let root: string;
let backups: FakeBackups;

beforeEach(async () => {
  localStorage.clear();
  root = await dirs.dir();
  await seed(root, { "Alpha.md": ALPHA });
  backups = new FakeBackups();
});
afterEach(async () => {
  cleanup();
  localStorage.clear();
  await dirs.cleanup();
});

async function section(options = {}, platformOptions: Parameters<typeof createNodePlatform>[0] = {}): Promise<{ app: Harness; box: HTMLElement }> {
  const app = await openApp(root, options, createNodePlatform({ vault: root, backups, ...platformOptions }));
  await editorBox();
  await openSettingsAt(app, "Backups");
  const heading = await screen.findByRole("heading", { name: "Backups" });
  return { app, box: heading.closest("section") as HTMLElement };
}

describe("Settings → Backups", () => {
  it("is off until a folder is chosen", async () => {
    const { app, box } = await section();
    await waitFor(() => expect(box.textContent).toContain("Back up this Private Space to a folder you choose"));
    await app.user.click(within(box).getByRole("button", { name: "Choose a folder…" }));
    await waitFor(() => expect(within(box).getByTestId("backup-folder").textContent).toContain("Backups go to"));
    expect(box.textContent).toContain("that service uploads your backups");
    expect(box.textContent).toContain("No backup yet.");
    expect(box.textContent).toContain("Once a day while Thoth is open. Thoth keeps the last 10.");
  });

  it("backs up now, showing progress, then the last backup", async () => {
    backups.state.folder = "/Volumes/Backup Drive/Thoth";
    backups.holding = true;
    const { app, box } = await section();
    await app.user.click(await within(box).findByRole("button", { name: "Back up now" }));
    await waitFor(() => expect(within(box).getByRole("status").textContent).toBe("Backing up… 3 of 10 files"));
    // Working is the filling moon beside the words (motion rule 8); the Settings buttons are 32px, not small.
    expect(within(box).getByRole("status").querySelector("svg.working-moon")).not.toBeNull();
    expect(within(box).getByRole("button", { name: "Back up now" }).classList.contains("btn-sm")).toBe(false);
    expect((within(box).getByRole("button", { name: "Back up now" }) as HTMLButtonElement).disabled).toBe(true);
    backups.hold!();
    await waitFor(() => expect(box.textContent).toMatch(/Last backup: .+, 42 files, 3 MB\./));
    expect(box.querySelector("svg.working-moon")).toBeNull();
    expect(backups.runs).toContain(false);
  });

  it("says why the last backup failed, and when the last good one was", async () => {
    backups.state = { folder: "/Volumes/Backup Drive/Thoth", last: { at: Date.UTC(2026, 11, 2), ok: false, reason: "missing" }, lastGood: { at: Date.UTC(2026, 10, 30), file: "x.zip", files: 1, bytes: 1024 }, running: null, kept: 1 };
    const { box } = await section();
    const alert = await within(box).findByRole("alert");
    expect(alert.textContent).toMatch(/^The last backup didn't work: the folder isn't there \(is the drive connected\?\)\. Last good backup: .+\.$/);
  });

  it("stops backing up, and shows the folder in the file manager", async () => {
    backups.state.folder = "/Volumes/Backup Drive/Thoth";
    const { app, box } = await section();
    await app.user.click(await within(box).findByRole("button", { name: /^Show in / }));
    expect(backups.revealed).toBe(1);
    await app.user.click(within(box).getByRole("button", { name: "Stop backing up" }));
    await waitFor(() => expect(within(box).getByRole("button", { name: "Choose a folder…" })).toBeTruthy());
  });

  it("says where the backups still are after Stop, and turns back on with that folder", async () => {
    backups.state.folder = "/Volumes/Backup Drive/Thoth";
    const { app, box } = await section();
    await app.user.click(await within(box).findByRole("button", { name: "Stop backing up" }));
    const resume = await within(box).findByRole("button", { name: "Turn back on" });
    expect(within(box).getByRole("status").textContent).toBe("Backups are off. Your backups are still in /Volumes/Backup Drive/Thoth.");
    expect(resume.classList.contains("btn-primary")).toBe(true);
    expect(within(box).getByRole("button", { name: "Choose a folder…" })).toBeTruthy();
    expect(within(box).queryByRole("alert")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(resume));
    await app.user.click(resume);
    await waitFor(() => expect(within(box).getByTestId("backup-folder").textContent).toBe("Backups go to /Volumes/Backup Drive/Thoth."));
    expect(backups.resumes).toBe(1);
    await waitFor(() => expect(document.activeElement).toBe(within(box).getByRole("button", { name: "Stop backing up" })));
  });

  it("says so when the stopped folder is gone, and keeps Choose a folder", async () => {
    backups.state.stoppedFolder = "/Volumes/Backup Drive/Thoth";
    backups.folderGone = true;
    const { app, box } = await section();
    await app.user.click(await within(box).findByRole("button", { name: "Turn back on" }));
    expect((await within(box).findByRole("alert")).textContent).toBe("Could not change backups: The backup folder isn't there anymore (is the drive connected?). Choose a folder instead.");
    expect(backups.state.folder).toBeNull();
    expect(within(box).getByRole("button", { name: "Choose a folder…" })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(within(box).getByRole("button", { name: "Turn back on" })));
  });
});

describe("Restore from a backup", () => {
  it("says first what it does, then what it restored and renamed, and opens it in a new window", async () => {
    const windows = createFakeWindows();
    backups.restoreAnswer = { root: "/Users/a/Restores/Notes (restored 2026-12-01)", files: 12, renamed: [{ from: "What? now.md", to: "What_ now.md" }] };
    const { app, box } = await section({}, { windows });
    expect((await within(box).findByText(/^Thoth unpacks the backup into a new folder/)).textContent).toContain("Your current Private Space is not changed.");
    await app.user.click(within(box).getByRole("button", { name: "Restore from a backup…" }));
    const result = await within(box).findByTestId("backup-restored");
    expect(result.textContent).toContain("Restored 12 files into");
    expect(result.textContent).toContain("1 file had a name this computer can't use and was renamed:");
    expect(result.textContent).toContain("What? now.md → What_ now.md");
    expect(result.textContent).toContain("Links to the renamed pages were not changed, so a link to an old name may need fixing.");
    await waitFor(() => expect(windows.opened.map((w) => w.root)).toEqual(["/Users/a/Restores/Notes (restored 2026-12-01)"]));
    expect(windows.opened[0]!.id).toMatch(/^space-/);
    expect(within(result).queryByRole("button", { name: "Open it" })).toBeNull();
  });

  it("works when backups are off, and does nothing when a dialog is cancelled", async () => {
    const { app, box } = await section();
    await app.user.click(await within(box).findByRole("button", { name: "Restore from a backup…" }));
    await waitFor(() => expect((within(box).getByRole("button", { name: "Restore from a backup…" }) as HTMLButtonElement).disabled).toBe(false));
    expect(within(box).queryByTestId("backup-restored")).toBeNull();
    expect(within(box).queryByRole("alert")).toBeNull();
  });

  it("says why a restore failed", async () => {
    backups.restoreAnswer = Object.assign(new Error("This ZIP isn't a Thoth backup. To bring in other files, use Import."), { code: "NOT_A_BACKUP" });
    const { app, box } = await section();
    await app.user.click(await within(box).findByRole("button", { name: "Restore from a backup…" }));
    expect((await within(box).findByRole("alert")).textContent).toBe("Could not restore the backup: This ZIP isn't a Thoth backup. To bring in other files, use Import.");
  });
});

describe("the stale backup notice", () => {
  it("goes to the list once and opens Settings → Backups", async () => {
    backups.state = { folder: "/b", last: null, lastGood: { at: Date.now() - 5 * 24 * 3600 * 1000, file: "x.zip", files: 1, bytes: 1 }, running: null, kept: 1 };
    backups.failWith = "missing";
    const app = await openApp(root, { backupDelayMs: 10, backupIntervalMs: 60_000 }, createNodePlatform({ vault: root, backups }));
    await editorBox();
    await app.user.click(await screen.findByRole("button", { name: /^Notifications/ }));
    const entry = await screen.findByRole("button", { name: /Your last backup of .+ was 5 days ago\./ });
    await app.user.click(entry);
    expect(await screen.findByRole("heading", { name: "Backups" })).toBeTruthy();
  });
});
