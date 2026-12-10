// @vitest-environment jsdom
// Home (ADR-0029, spec 5.5, re-laid out with the owner 2026-12-08): one column in three parts. A greeting by the local
// clock with tonight's Moon under it and Timeline at its end; what starts a page (the desktop's slot); then Recent and
// Favorites side by side, Favorites only when it has pages. Rows say where a page is only when it isn't here.
import { cleanup, render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { axeViolations } from "../../../tests/helpers/axe.ts";
import { greetingAt, HomeView, type HomeRow } from "../src/home/HomeView.tsx";
import { StringsContext, th } from "../src/strings/index.ts";

afterEach(() => cleanup());

const at = (hour: number) => () => new Date(2026, 11, 10, hour, 30);
const row = (id: string, title: string, extra: Partial<HomeRow> = {}): HomeRow => ({ id, title, space: "Local", local: true, open: vi.fn(), ...extra });

describe("Home", () => {
  it("greets by the local clock: morning until noon, afternoon until six, then evening", () => {
    expect([0, 11, 12, 17, 18, 23].map(greetingAt)).toEqual(["morning", "morning", "afternoon", "afternoon", "evening", "evening"]);
    render(<HomeView recent={[]} favorites={[]} clock={at(9)} />);
    expect(screen.getByRole("heading", { level: 1, name: "Good morning" })).toBeTruthy();
    cleanup();
    render(<HomeView recent={[]} favorites={[]} clock={at(20)} />);
    expect(screen.getByRole("heading", { level: 1, name: "Good evening" })).toBeTruthy();
  });

  it("names tonight's Moon under the greeting, its drawing hidden, and Timeline is a quiet button at the end", async () => {
    const onTimeline = vi.fn();
    render(<HomeView recent={[]} favorites={[]} onTimeline={onTimeline} now={new Date(2026, 11, 10)} clock={at(9)} />);
    const head = document.querySelector<HTMLElement>(".home-head")!;
    const tonight = head.querySelector(".home-tonight")!;
    expect(tonight.textContent).toMatch(/^(New moon|Waxing crescent|First quarter|Waxing gibbous|Full moon|Waning gibbous|Last quarter|Waning crescent) tonight$/);
    expect(tonight.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    const timeline = within(head).getByRole("button", { name: "Timeline" });
    expect(timeline.className).not.toContain("sec-link"); // a button, so no pointing hand
    await userEvent.click(timeline);
    expect(onTimeline).toHaveBeenCalledOnce();
  });

  it("puts what starts a page between the greeting and Recent", () => {
    render(<HomeView recent={[]} favorites={[]} start={<p data-testid="start" />} clock={at(9)} />);
    const inner = document.querySelector(".home-inner")!;
    expect([...inner.children].map((el) => el.className || el.getAttribute("data-testid"))).toEqual(["home-head", "start", "home-continue"]);
  });

  it("shows Favorites only when it has pages, beside Recent", () => {
    render(<HomeView recent={[row("a", "Alpha")]} favorites={[]} clock={at(9)} />);
    expect(screen.queryByRole("heading", { name: "Favorites" })).toBeNull();
    expect(document.querySelector(".home-continue")!.hasAttribute("data-two")).toBe(false);
    cleanup();
    render(<HomeView recent={[row("a", "Alpha")]} favorites={[row("b", "Beta")]} clock={at(9)} />);
    expect(screen.getByRole("list", { name: "Favorites" })).toBeTruthy();
    expect(document.querySelector(".home-continue")!.hasAttribute("data-two")).toBe(true);
  });

  it("says where a page is only when it isn't this Private Space, then its folder", () => {
    render(<HomeView recent={[row("a", "Alpha"), row("b", "Beta", { folder: "Docs" }), row("c", "Plan", { local: false, space: "Design", folder: "Q1" })]} favorites={[]} clock={at(9)} />);
    const metas = [...screen.getByRole("list", { name: "Recent" }).querySelectorAll(".home-row")].map((el) => el.querySelector(".home-row-meta")?.textContent ?? null);
    expect(metas).toEqual([null, "Docs", "Design · Q1"]);
  });

  it("says Recent is empty, and has no Today card of its own (the desktop's start has it)", () => {
    render(<HomeView recent={[]} favorites={[]} clock={at(9)} />);
    expect(screen.getByText("Pages you open show here.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /today's page/ })).toBeNull();
  });

  it("speaks Thai", () => {
    render(
      <StringsContext.Provider value={th}>
        <HomeView recent={[]} favorites={[]} clock={at(14)} />
      </StringsContext.Provider>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "สวัสดีตอนบ่าย" })).toBeTruthy();
  });

  it("has no axe violations", async () => {
    render(<HomeView recent={[row("a", "Alpha", { at: Date.now() })]} favorites={[row("b", "Beta")]} onTimeline={() => {}} clock={at(9)} />);
    expect(await axeViolations(document.body)).toEqual([]);
  });
});
