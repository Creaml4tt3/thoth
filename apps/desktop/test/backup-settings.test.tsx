// @vitest-environment jsdom
// Settings → Backups (ADR-0059, spec §2.4): off until a folder is chosen; then where they go, the cloud line, the last
// backup, Back up now with its progress, a failure with its reason and the last good one; the stale notice opens it.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, editorBox, openApp, openSettingsAt, screen, waitFor, within, type Harness } from "./support/render.tsx";
import { createNodePlatform, tempDirs } from "./support/node-platform.ts";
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

async function section(options = {}): Promise<{ app: Harness; box: HTMLElement }> {
  const app = await openApp(root, options, createNodePlatform({ vault: root, backups }));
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
    expect((within(box).getByRole("button", { name: "Back up now" }) as HTMLButtonElement).disabled).toBe(true);
    backups.hold!();
    await waitFor(() => expect(box.textContent).toMatch(/Last backup: .+, 42 files, 3 MB\./));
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
