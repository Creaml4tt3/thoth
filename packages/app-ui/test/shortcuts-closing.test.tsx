// @vitest-environment jsdom
// While the window is closing (locked with `inert`, ADR-0019), its shortcuts do nothing: no tab opens or closes behind
// the save.
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useShortcuts } from "../src/keyboard/useShortcuts.ts";

afterEach(() => {
  cleanup();
  document.body.removeAttribute("inert");
});

function Keys({ onClose }: { onClose(): void }) {
  useShortcuts("desktop", { "tab.close": onClose }, "other");
  return null;
}

describe("shortcuts while the window is closing", () => {
  it("do nothing while the window is locked, and work again once it is not", () => {
    const onClose = vi.fn();
    render(<Keys onClose={onClose} />);
    document.body.setAttribute("inert", "");
    fireEvent.keyDown(window, { key: "w", ctrlKey: true });
    expect(onClose).not.toHaveBeenCalled();
    document.body.removeAttribute("inert");
    fireEvent.keyDown(window, { key: "w", ctrlKey: true });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
