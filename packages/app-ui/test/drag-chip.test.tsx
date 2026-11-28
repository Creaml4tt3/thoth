// @vitest-environment jsdom
// The chip by the pointer during a drag (0.12.4): an icon, a colour and words per action; refused drops say why.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DragChip } from "../src/order/DragChip.tsx";
import { SpaceDragBadge } from "../src/order/SpaceDragBadge.tsx";
import { endSpaceDrag, setSpaceHover } from "../src/order/space-drag.ts";

afterEach(() => {
  cleanup();
  endSpaceDrag();
});

describe("DragChip", () => {
  it("a move across Spaces says where and offers the copy key", () => {
    const { container } = render(<DragChip kind="move" text="Move to Studio…" x={0} y={0} copyKey />);
    const chip = container.querySelector('.drag-chip[data-kind="move"]');
    expect(chip?.textContent).toContain("Move to Studio…");
    expect(chip?.querySelector("kbd")).not.toBeNull();
  });

  it("a move that cannot copy (within one Space, a tab) has no key hint", () => {
    const { container } = render(<DragChip kind="move" text="Move here" x={0} y={0} />);
    expect(container.querySelector(".drag-chip kbd")).toBeNull();
  });

  it("a copy has no key hint", () => {
    const { container } = render(<DragChip kind="copy" text="Copy to Studio…" x={0} y={0} />);
    expect(container.querySelector('.drag-chip[data-kind="copy"] kbd')).toBeNull();
  });

  it("a refused drop is marked refused", () => {
    const { container } = render(<DragChip kind="refused" text="Can't" x={0} y={0} />);
    expect(container.querySelector('.drag-chip[data-kind="refused"]')).not.toBeNull();
  });
});

describe("SpaceDragBadge", () => {
  it("draws the refused chip and says the reason to screen readers", () => {
    const { container } = render(<SpaceDragBadge />);
    act(() => setSpaceHover({ owner: "a", x: 1, y: 2, text: "You are a viewer in Studio.", to: null, kind: "refused" }));
    const chips = container.querySelectorAll('.drag-chip[data-kind="refused"]');
    expect(chips).toHaveLength(1);
    expect(chips[0]!.textContent).toContain("You are a viewer in Studio.");
    expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe("You are a viewer in Studio.");
  });
});
