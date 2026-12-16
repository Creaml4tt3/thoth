// @vitest-environment jsdom
// The Tasks view's date picker (0.18.0, spec 5.3): Today, Tomorrow, Next week, a month grid and Remove date.
import "../../../tests/helpers/jsdom-shims.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { DatePicker } from "../src/features/tasks/DatePicker.tsx";
import { axeViolations } from "../../../tests/helpers/axe.ts";

afterEach(cleanup);

function show(value: string | null, today = "2026-12-16") {
  const anchor = document.createElement("button");
  document.body.append(anchor);
  const onPick = vi.fn();
  const onClose = vi.fn();
  render(<DatePicker value={value} today={today} onPick={onPick} onClose={onClose} anchor={anchor} />);
  return { onPick, onClose, dialog: screen.getByRole("dialog", { name: "Choose a date" }) };
}

describe("the date picker", () => {
  it("Today, Tomorrow and Next week pick those days", async () => {
    const user = userEvent.setup();
    const { onPick, dialog } = show(null);
    await user.click(within(dialog).getByRole("button", { name: "Today" }));
    await user.click(within(dialog).getByRole("button", { name: "Tomorrow" }));
    await user.click(within(dialog).getByRole("button", { name: "Next week" }));
    expect(onPick.mock.calls).toEqual([["2026-12-16"], ["2026-12-17"], ["2026-12-23"]]);
  });

  it("Remove date shows only when there is a date", async () => {
    const user = userEvent.setup();
    let { dialog } = show(null);
    expect(within(dialog).queryByRole("button", { name: "Remove date" })).toBeNull();
    cleanup();
    const shown = show("2026-12-20");
    dialog = shown.dialog;
    await user.click(within(dialog).getByRole("button", { name: "Remove date" }));
    expect(shown.onPick).toHaveBeenCalledWith(null);
  });

  it("a grid day is a labelled button; focus starts on the date, else today", () => {
    const { dialog } = show("2026-12-20");
    const day = within(dialog).getByRole("button", { name: /20 December 2026|December 20, 2026/ });
    expect(document.activeElement).toBe(day);
    expect(day.getAttribute("aria-pressed")).toBe("true");
  });

  it("arrow keys move by day and week, PageUp and PageDown by month, Enter picks", async () => {
    const user = userEvent.setup();
    const { onPick } = show(null);
    const label = () => document.activeElement?.getAttribute("aria-label") ?? "";
    expect(label()).toMatch(/16/);
    await user.keyboard("{ArrowRight}");
    expect(label()).toMatch(/17/);
    await user.keyboard("{ArrowDown}");
    expect(label()).toMatch(/24/);
    await user.keyboard("{ArrowLeft}{ArrowUp}");
    expect(label()).toMatch(/16/);
    await user.keyboard("{PageDown}");
    expect(label()).toMatch(/January.*16|16.*January/);
    await user.keyboard("{PageUp}{PageUp}");
    expect(label()).toMatch(/November.*16|16.*November/);
    await user.keyboard("{Enter}");
    expect(onPick).toHaveBeenCalledWith("2026-11-16");
  });

  it("the month buttons page the grid", async () => {
    const user = userEvent.setup();
    const { dialog } = show(null);
    await user.click(within(dialog).getByRole("button", { name: "Next month" }));
    expect(within(dialog).getAllByRole("button", { name: /January.*2027/ })).toHaveLength(31);
  });

  it("Escape closes it", async () => {
    const user = userEvent.setup();
    const { onClose } = show(null);
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
  });

  it("has no axe violations", async () => {
    const { dialog } = show("2026-12-20");
    expect(await axeViolations(dialog)).toEqual([]);
  });
});
