/**
 * Settings → Backups (ADR-0059) on the real desktop UI in Chromium against the real Rust host: choose a folder (the
 * harness's `--pick-source`), Back up now, "Last backup", then Restore from a backup (`--pick-backup`, then the folder
 * to put it in) into a new folder that opens in a new window. axe in light and dark on the section.
 */
import { expect, test } from "@playwright/test";
import { copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { axe } from "./assistant.ts";
import { startBridge, type Bridge } from "./bridge.ts";
import { buildAll } from "./setup.ts";
import { pickSpace } from "./pick-space.ts";

let built: { dist: string; bridgeDir: string; binary: string };
let scratch: string;
let bridge: Bridge;

test.beforeAll(async () => {
  built = await buildAll();
});

test.afterEach(async ({ context }) => {
  for (const p of context.pages()) await p.close();
  await bridge?.close();
  await rm(scratch, { recursive: true, force: true });
});

test("Back up now makes a backup in the chosen folder, and a restore opens it as a new folder in a new window", async ({ page, context }) => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), "thoth-e2e-backups-")));
  const vault = join(scratch, "Vault");
  const backups = join(scratch, "Backups");
  // The backup to restore: the harness's picker answers with this path; the test copies the new backup there.
  const picked = join(scratch, "picked.zip");
  await mkdir(join(vault, "Projects"), { recursive: true });
  await mkdir(backups);
  await writeFile(join(vault, "Plan.md"), "# Plan\n\nThe plan.\n");
  await writeFile(join(vault, "Projects", "Roadmap.md"), "# Roadmap\n\nWhat comes next.\n");
  bridge = await startBridge({ dist: built.dist, bridgeDir: built.bridgeDir, host: { binary: built.binary, pickVault: vault, pickSource: backups, pickBackup: picked, dataDir: join(scratch, "data") } });
  await context.route((url) => !url.href.startsWith(bridge.url), (route) => route.abort());
  await context.addInitScript(bridge.initScript);
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.goto(bridge.url);
  await pickSpace(page);

  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("tablist", { name: "Settings sections" }).getByRole("tab", { name: "Backups" }).click();
  const section = page.getByRole("tabpanel", { name: "Backups" });
  await expect(section.getByText(/^Back up this Private Space to a folder you choose/)).toBeVisible();
  await section.getByRole("button", { name: "Choose a folder…" }).click();
  await expect(section.getByTestId("backup-folder")).toContainText("Backups");
  await expect(section.getByText("No backup yet.")).toBeVisible();

  await section.getByRole("button", { name: "Back up now" }).click();
  await expect(section.getByText(/^Last backup: .*, \d+ files, /)).toBeVisible({ timeout: 30_000 });
  const zips = (await readdir(backups)).filter((name) => name.endsWith(".zip"));
  expect(zips).toHaveLength(1);
  expect(zips[0]).toMatch(/^Vault - Thoth backup \d{4}-\d{2}-\d{2} \d{4} \([0-9a-f]{6}\)\.zip$/);
  for (const dark of [false, true]) {
    await page.evaluate((night) => document.documentElement.setAttribute("data-theme", night ? "night" : "light"), dark);
    await axe(page, '[role="tabpanel"]');
  }

  await copyFile(join(backups, zips[0]!), picked);
  const opened = context.waitForEvent("page");
  await section.getByRole("button", { name: "Restore from a backup…" }).click();
  const restored = section.getByTestId("backup-restored");
  await expect(restored).toContainText(/Restored \d+ files into/);
  const second = await opened;
  const root = new URL(second.url()).searchParams.get("root")!;
  expect(root.startsWith(join(backups, "Vault (restored "))).toBe(true);
  expect(await readFile(join(root, "Projects", "Roadmap.md"), "utf8")).toBe("# Roadmap\n\nWhat comes next.\n");
  await expect(second.getByRole("tree", { name: "Pages in this Private Space" }).getByRole("treeitem", { name: "Plan", exact: true })).toBeVisible({ timeout: 20_000 });
  // The live Space is as it was.
  expect(await readFile(join(vault, "Plan.md"), "utf8")).toBe("# Plan\n\nThe plan.\n");
});
