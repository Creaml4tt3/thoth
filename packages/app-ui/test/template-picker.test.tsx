// @vitest-environment jsdom
// The template picker (spec 2026-12-03 §4.3, §5): a combobox over grouped options, the keyboard on equal terms with
// the mouse, the filter in Thai and English, and "Edit" outside the options.
import { cleanup, render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { axeViolations } from "../../../tests/helpers/axe.ts";
import { TemplatePicker, type PickerItem } from "../src/templates/TemplatePicker.tsx";
import { StringsContext } from "../src/strings/index.ts";
import { th } from "../src/strings/th.ts";

afterEach(() => cleanup());
// jsdom has no scrollIntoView; the picker calls it on the highlighted option.
Element.prototype.scrollIntoView ??= function () {};

const ITEMS: PickerItem[] = [
  { id: "page:Templates/Retro.md", name: "Retro", group: "yours", folder: "Work" },
  { id: "starter:meeting", name: "Meeting notes", group: "starters", description: "Agenda, notes, decisions and action items" },
  { id: "starter:daily", name: "Daily note", group: "starters", description: "Plan, notes and what got done" },
];

function setup(items = ITEMS, hidden = false) {
  const on = { pick: vi.fn(), edit: vi.fn(), toggle: vi.fn(), close: vi.fn() };
  render(<TemplatePicker items={items} startersHidden={hidden} onPick={on.pick} onEdit={on.edit} onToggleStarters={on.toggle} onClose={on.close} />);
  return on;
}

const box = () => screen.getByRole("combobox", { name: "Find a template" });
const activeName = () => document.getElementById(box().getAttribute("aria-activedescendant")!)?.querySelector(".result-title")?.textContent;

describe("TemplatePicker", () => {
  it("moves the highlight with Up, Down, Home and End, and Enter uses it", async () => {
    const on = setup();
    expect(document.activeElement).toBe(box());
    expect(activeName()).toBe("Retro");
    await userEvent.keyboard("{ArrowDown}");
    expect(activeName()).toBe("Meeting notes");
    await userEvent.keyboard("{End}");
    expect(activeName()).toBe("Daily note");
    await userEvent.keyboard("{ArrowDown}");
    expect(activeName()).toBe("Daily note");
    await userEvent.keyboard("{Home}{ArrowUp}");
    expect(activeName()).toBe("Retro");
    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(on.pick).toHaveBeenCalledWith("starter:meeting");
    expect(screen.getByRole("option", { name: "Meeting notes" }).getAttribute("aria-selected")).toBe("true");
  });

  it("scrolls the highlighted option into view as it moves", async () => {
    const seen: string[] = [];
    const spy = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
      seen.push(this.querySelector(".result-title")?.textContent ?? "");
    });
    setup();
    await userEvent.keyboard("{End}");
    expect(seen.at(-1)).toBe("Daily note");
    await userEvent.keyboard("{ArrowUp}");
    expect(seen.at(-1)).toBe("Meeting notes");
    spy.mockRestore();
  });

  it("Escape closes and does nothing else", async () => {
    const on = setup();
    await userEvent.keyboard("{Escape}");
    expect(on.close).toHaveBeenCalledOnce();
    expect(on.pick).not.toHaveBeenCalled();
  });

  it("names its groups by their headings and describes starters", () => {
    setup();
    screen.getByRole("group", { name: "Your templates" });
    const starters = screen.getByRole("group", { name: "Thoth's starter templates" });
    const option = within(starters).getByRole("option", { name: "Meeting notes" });
    expect(document.getElementById(option.getAttribute("aria-describedby")!)?.textContent).toBe("Agenda, notes, decisions and action items");
    screen.getByRole("option", { name: /^Retro,\s*Work$/ });
  });

  it("filters by name, in Thai too", async () => {
    cleanup();
    render(
      <StringsContext value={th}>
        <TemplatePicker items={[...ITEMS, { id: "starter:th", name: "บันทึกการประชุม", group: "starters" }]} startersHidden={false} onPick={() => {}} onEdit={() => {}} onToggleStarters={() => {}} onClose={() => {}} />
      </StringsContext>,
    );
    await userEvent.type(screen.getByRole("combobox", { name: "ค้นหาแม่แบบ" }), "ประชุม");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["บันทึกการประชุม"]);
  });

  it("reaches Edit for the highlighted template and the starters switch with Tab", async () => {
    const on = setup();
    await userEvent.keyboard("{ArrowDown}{Tab}");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Edit Meeting notes" }));
    await userEvent.keyboard("{Enter}");
    expect(on.edit).toHaveBeenCalledWith("starter:meeting");
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Hide starter templates" }));
    await userEvent.keyboard("{Enter}");
    expect(on.toggle).toHaveBeenCalledOnce();
  });

  it("says when nothing matches, and when there are no templates at all", async () => {
    setup();
    await userEvent.type(box(), "zzz");
    screen.getByText("No templates match.");
    expect(screen.queryByRole("button", { name: /^Edit/ })).toBeNull();
    cleanup();
    setup([], true);
    screen.getByText("No templates yet. Add a page to the Templates folder, or show Thoth's starters.");
    screen.getByRole("button", { name: "Show Thoth's starter templates" });
  });

  it("shows why an action failed, in the dialog", () => {
    render(<TemplatePicker items={ITEMS} startersHidden={false} onPick={() => {}} onEdit={() => {}} onToggleStarters={() => {}} onClose={() => {}} error="Templates is a file" />);
    expect(within(screen.getByRole("dialog")).getByRole("alert").textContent).toBe("Templates is a file");
  });

  it("has no axe violations", async () => {
    const { container } = render(<div />);
    setup();
    expect(await axeViolations(container.ownerDocument.body)).toEqual([]);
  });
});
