import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "*.e2e.ts",
  globalSetup: "./global-setup.ts",
  timeout: 120_000,
  // Files run side by side, the tests of a file one after another (they share a bridge, a host and often a server).
  // Each file has its own temp folders, ports, Postgres container and web-client build, so files never share state.
  // 3 workers measured 2.4x faster than 1 on a 10-core Mac (641 s to ~265 s), with every test passing; more
  // workers mostly add CPU contention. `pnpm e2e --workers=1` runs them one at a time.
  fullyParallel: false,
  workers: 3,
  reporter: [["list"]],
  use: { browserName: "chromium", headless: true, trace: "retain-on-failure" },
  // `pnpm e2e` runs every spec in Chromium. THOTH_E2E_WEBKIT=1 runs the WebKit smoke set instead (the frame, motion and
  // the redesign walk; plan 0.15 Task 25), a stand-in for macOS WKWebView and Linux WebKitGTK. It needs the WebKit
  // browser once: `pnpm exec playwright install webkit`.
  projects:
    process.env["THOTH_E2E_WEBKIT"] === "1"
      ? [{ name: "webkit", use: { browserName: "webkit" }, testMatch: ["sidebar-ui.e2e.ts", "motion.e2e.ts", "redesign-tour.e2e.ts"] }]
      : [{ name: "chromium" }],
  outputDir: "../.tmp/e2e-results",
});
