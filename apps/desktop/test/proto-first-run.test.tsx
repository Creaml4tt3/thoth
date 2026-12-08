// @vitest-environment jsdom
// The 0.15.0 first-run and tour mock-ups (features/onboarding/proto, features/tour/proto) show only in the browser
// prototype (`isProto()`); without the flag, today's screens show, unchanged.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, openApp, screen, waitFor, within } from "./support/render.tsx";
import { tempDirs } from "./support/node-platform.ts";
import { render } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import type { Platform } from "@thoth/platform";
import { litPath, moonPhase } from "../src/features/onboarding/proto/moon.tsx";
import { ProtoOnboarding } from "../src/features/onboarding/proto/ProtoOnboarding.tsx";

const dirs = tempDirs();
let root: string;

beforeEach(async () => {
  localStorage.clear();
  root = await dirs.dir();
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  delete window.__THOTH_PROTO__;
  localStorage.clear();
  await dirs.cleanup();
});

/** jsdom has no layout: every element gets a size inside the window, so the tour finds its controls on screen. */
const laidOut = () => vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(10, 10, 120, 24));
const settle = () => new Promise((resolve) => setTimeout(resolve, 550));

describe("without the prototype flag", () => {
  it("the first screen, the Ready screen and the tour are today's, with no mock-up", async () => {
    laidOut();
    expect(document.querySelector(".pfr-ground")).toBeNull();
    const app = await openApp(root);
    expect(document.querySelector(".pfr-ground")).toBeNull();
    expect(document.querySelector(".onboarding")).not.toBeNull();
    await app.user.click(await screen.findByRole("button", { name: /start writing/i }));
    await waitFor(() => expect(document.querySelector(".tour")).not.toBeNull(), { timeout: 5000 });
    expect(document.querySelector(".ptour, .pfr-ground")).toBeNull();
  });
});

describe("in the prototype", () => {
  it("shows the mock-ups with the same choices, and the tour answers a double click once", async () => {
    window.__THOTH_PROTO__ = true;
    laidOut();
    const app = await openApp(root);
    // The first screen was the mock-up: openApp pressed its main choice by the same name.
    expect(document.querySelector(".onboarding-first")).toBeNull();
    expect(await screen.findByRole("button", { name: "Import from Notion or Obsidian" })).toBeTruthy();
    expect(document.querySelector(".pfr-ready")).not.toBeNull();
    expect(document.querySelector(".onboarding")).toBeNull();
    await app.user.click(screen.getByRole("button", { name: /start writing/i }));
    await waitFor(() => expect(document.querySelector(".ptour")).not.toBeNull(), { timeout: 5000 });
    expect(document.querySelector(".tour")).toBeNull();
    const tour = document.querySelector<HTMLElement>(".ptour")!;
    const progress = () => tour.querySelector(".ptour-progress")!.textContent;
    expect(progress()).toMatch(/^1 of \d+$/);
    // A click as the tour appears is the tail of the click that started it.
    await app.user.click(within(tour).getByRole("button", { name: "Next" }));
    expect(progress()).toMatch(/^1 of /);
    await settle();
    await app.user.dblClick(within(tour).getByRole("button", { name: "Next" }));
    expect(progress()).toMatch(/^2 of /);
    // Keys always act.
    within(tour).getByRole("button", { name: "Next" }).focus();
    await app.user.keyboard("{Enter}");
    expect(progress()).toMatch(/^3 of /);
    await app.user.keyboard("{Escape}");
    expect(document.querySelector(".ptour")).toBeNull();
    expect(localStorage.getItem("thoth.desktop.tour")).toBe("skipped");
  });
});

describe("tonight's moon", () => {
  it("coming back lists the space just left first, the team's workspaces, and asks for an address to connect", async () => {
    const platform = { recentVaults: async () => ["/notes/Work", "/notes/Home"] } as unknown as Platform;
    const onOpen = vi.fn();
    const user = userEvent.setup();
    render(<ProtoOnboarding platform={platform} busy={false} error={null} left="/notes/Home" onOpen={onOpen} />);
    expect(await screen.findByRole("heading", { name: "Where to next?" })).toBeTruthy();
    const rows = screen.getByRole("heading", { name: "On this computer" }).parentElement!.querySelectorAll(".pfr-row");
    expect([...rows].map((row) => row.querySelector("b")!.textContent)).toEqual(["Home", "Work"]);
    expect(rows[0]!.textContent).toContain("Just left");
    expect(screen.getByRole("region", { name: "Studio team, Connected" })).toBeTruthy();
    await user.click(rows[0] as HTMLElement);
    expect(onOpen).toHaveBeenCalledWith("/notes/Home");
    await user.click(screen.getByRole("button", { name: "Connect to a server" }));
    const dialog = await screen.findByRole("dialog", { name: "Connect to a server" });
    await user.click(within(dialog).getByRole("button", { name: "Connect" }));
    expect(within(dialog).getByRole("alert").textContent).toMatch(/Enter the server's address/);
  });

  it("knows a new and a full moon, and draws nothing at new moon", () => {
    // New moon 2024-01-11 11:57 UTC, full moon 2024-01-25 17:54 UTC.
    const atNew = moonPhase(new Date(Date.UTC(2024, 0, 11, 11, 57)));
    expect(Math.min(atNew, 1 - atNew)).toBeLessThan(0.01);
    expect(moonPhase(new Date(Date.UTC(2024, 0, 25, 17, 54)))).toBeCloseTo(0.5, 1);
    expect(litPath(0, 10)).toBe("");
    // Full: both halves are the outer circle.
    expect(litPath(0.5, 10)).toBe("M10 0A10 10 0 0 0 10 20A10.000 10 0 0 0 10 0Z");
    // Waxing: lit on the right (the outer arc sweeps clockwise).
    expect(litPath(0.1, 10)).toMatch(/^M10 0A10 10 0 0 1 10 20/);
  });
});
