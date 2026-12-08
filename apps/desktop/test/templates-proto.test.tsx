// @vitest-environment jsdom
// The template picker mock-up (`pnpm proto`): its preview reads a template's Markdown, and it shows only in the
// prototype; with the flag off the picker is the app's.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TemplatePicker, type PickerItem } from "@thoth/app-ui/templates/TemplatePicker.tsx";
import { previewOf } from "../src/features/templates/proto/preview.ts";
import { STARTERS } from "../src/features/templates/starters.ts";

afterEach(() => cleanup());
Element.prototype.scrollIntoView ??= function () {};

describe("previewOf", () => {
  it("fills the title and date, and keeps tags, fields, headings, to-dos and labels", () => {
    const meeting = STARTERS.find((s) => s.id === "meeting")!.text.en;
    const p = previewOf(meeting, { now: new Date(2026, 11, 8, 9, 30), title: "Kickoff" });
    expect(p.tags).toEqual(["meeting"]);
    expect(p.fields.map((f) => f.name)).toEqual(["date"]);
    expect(p.lines[0]).toEqual({ kind: "h1", text: "Kickoff" });
    expect(p.lines).toContainEqual({ kind: "h2", text: "Agenda" });
    expect(p.lines).toContainEqual({ kind: "todo", text: "", done: false });
    expect(p.lines.find((l) => l.kind === "label")).toMatchObject({ label: "When" });
  });

  it("reads every starter in both languages", () => {
    for (const s of STARTERS) for (const lang of ["en", "th"] as const) expect(previewOf(s.text[lang], { now: new Date(), title: "T" }).lines.length).toBeGreaterThan(1);
  });
});

describe("the picker's mock-up slot", () => {
  const items: PickerItem[] = [{ id: "starter:meeting", name: "Meeting notes", group: "starters" }];
  const props = { items, startersHidden: false, onPick: vi.fn(), onEdit: vi.fn(), onToggleStarters: vi.fn(), onClose: vi.fn() };

  it("is absent without proto: no preview, no Use button", () => {
    render(<TemplatePicker {...props} />);
    expect(document.querySelector(".tplp-body")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Use / })).toBeNull();
  });

  it("with proto, shows the aside for the highlighted template and a Use button that picks it", () => {
    const onPick = vi.fn();
    render(<TemplatePicker {...props} onPick={onPick} proto={{ aside: (c) => <aside aria-label={`Preview of ${c?.name}`} />, use: (n) => `Use ${n}`, keys: "keys" }} />);
    expect(screen.getByRole("complementary", { name: "Preview of Meeting notes" })).toBeTruthy();
    screen.getByRole("button", { name: "Use Meeting notes" }).click();
    expect(onPick).toHaveBeenCalledWith("starter:meeting");
  });
});

describe("the starters' examples", () => {
  it("has a filled-in example and a good-for line for every starter, in both languages", async () => {
    const { exampleOf } = await import("../src/features/templates/proto/examples.ts");
    for (const s of STARTERS)
      for (const lang of ["en", "th"] as const) {
        const ex = exampleOf(s.id, lang);
        expect(ex.goodFor.length).toBeGreaterThan(10);
        const p = previewOf(ex.text, { now: new Date(), title: "T" });
        expect(p.lines.filter((l) => l.kind === "h2").length).toBeGreaterThanOrEqual(2);
      }
  });

  it("reads ticked to-dos and numbered lines", () => {
    const p = previewOf("- [x] done\n- [ ] open\n1. first", { now: new Date(), title: "T" });
    expect(p.lines).toEqual([
      { kind: "todo", text: "done", done: true },
      { kind: "todo", text: "open", done: false },
      { kind: "bullet", text: "first", n: "1" },
    ]);
  });
});

describe("New page requests", () => {
  it("carry a chosen template, so a New tab card makes the page from it without the picker", async () => {
    const { requestNewPage, usePendingNewFolder } = await import("@thoth/app-ui/order/new-folder-request.ts");
    const { renderHook, act } = await import("@testing-library/react");
    const { result } = renderHook(() => usePendingNewFolder());
    act(() => requestNewPage({ use: "starter:weekly" }));
    expect(result.current).toMatchObject({ kind: "page", use: "starter:weekly" });
    expect(result.current).not.toHaveProperty("template");
  });
});
