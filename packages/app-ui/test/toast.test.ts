// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dismissAllToasts, toast } from "../src/ui/toast.ts";

let hidden = false;
Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
const setHidden = (value: boolean) => {
  hidden = value;
  document.dispatchEvent(new Event("visibilitychange"));
};
const shown = () => [...document.querySelectorAll<HTMLElement>(".toast")];
const wait = (ms: number) => vi.advanceTimersByTime(ms);

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  dismissAllToasts();
  document.body.replaceChildren();
  hidden = false;
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("the paper toast (spec 5.12)", () => {
  it("waits in the panel's bottom slot when there is one, and at the window's bottom otherwise", () => {
    toast("Saved");
    expect(document.querySelector(".toast-viewport")!.parentElement).toBe(document.body);
    // The panel came (the window's Shell): the next toast moves the region into its bottom slot, above a card there.
    const stack = document.createElement("div");
    stack.className = "panel-stack";
    stack.setAttribute("data-panel-stack", "");
    stack.append(Object.assign(document.createElement("div"), { className: "card" }));
    document.body.append(stack);
    toast("Copied", { kind: "success" });
    const region = stack.querySelector(".toast-viewport")!;
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(within(region as HTMLElement).getByText("Copied")).toBeTruthy();
    expect(shown()).toHaveLength(2);
    // Its icon is a glyph in the soft circle, hidden from assistive technology.
    expect(shown()[1]!.querySelector(":scope > .toast-icon > svg[aria-hidden='true']")).toBeTruthy();
  });

  it("never takes focus or moves the caret", () => {
    const box = document.createElement("textarea");
    box.value = "Writing a line";
    document.body.append(box);
    box.focus();
    box.setSelectionRange(7, 7);
    toast("Theme set to Night", { kind: "success", actions: [{ label: "Undo", undo: true, onClick() {} }] });
    toast("Theme set to Light", { kind: "success", id: "x", actions: [{ label: "Undo", undo: true, onClick() {} }] });
    expect(document.activeElement).toBe(box);
    expect([box.selectionStart, box.selectionEnd]).toEqual([7, 7]);
  });
});

describe("the toast timer", () => {
  it("stops while the window is hidden and goes on with the time left", () => {
    toast("Copied", { kind: "success" }); // 4 s
    wait(1500);
    setHidden(true);
    wait(60_000);
    expect(screen.getByText("Copied")).toBeTruthy();
    setHidden(false);
    wait(2400); // 1.5 s + 2.4 s: not the full 4 s yet
    expect(screen.getByText("Copied")).toBeTruthy();
    wait(200);
    expect(screen.queryByText("Copied")).toBeNull();
  });

  it("a toast shown while the window is hidden starts its time when the window shows", () => {
    setHidden(true);
    toast("Backed up", { kind: "success" });
    wait(10_000);
    setHidden(false);
    wait(3900);
    expect(screen.getByText("Backed up")).toBeTruthy();
    wait(200);
    expect(screen.queryByText("Backed up")).toBeNull();
  });

  it("stops while the pointer is on it and goes on with the time left, not the full time", () => {
    toast("Moved to Archive", { kind: "success", actions: [{ label: "Undo", undo: true, onClick() {} }] }); // 8 s
    const el = shown()[0]!;
    wait(6000);
    fireEvent.mouseEnter(el);
    wait(30_000);
    fireEvent.mouseLeave(el);
    wait(1900);
    expect(screen.getByText("Moved to Archive")).toBeTruthy();
    wait(200);
    expect(screen.queryByText("Moved to Archive")).toBeNull();
  });

  it("a hidden window keeps a hovered toast held when it shows again", () => {
    toast("Copied", { kind: "success" });
    fireEvent.mouseEnter(shown()[0]!);
    setHidden(true);
    setHidden(false);
    wait(10_000);
    expect(screen.getByText("Copied")).toBeTruthy();
  });
});

describe("Undo on toasts (DECISIONS.md, Settings)", () => {
  it("two choices about one setting: the first toast closes and its Undo is gone", () => {
    const first = vi.fn();
    const second = vi.fn();
    toast("Theme set to Night", { id: "setting:theme", kind: "success", actions: [{ label: "Undo", undo: true, onClick: first }] });
    const oldUndo = screen.getByRole("button", { name: "Undo" });
    toast("Theme set to Light", { id: "setting:theme", kind: "success", actions: [{ label: "Undo", undo: true, onClick: second }] });
    expect(shown()).toHaveLength(1);
    expect(screen.queryByText("Theme set to Night")).toBeNull();
    expect(oldUndo.isConnected).toBe(false);
    // Even a click that still reaches the old button (one already on its way) takes nothing back.
    oldUndo.click();
    expect(first).not.toHaveBeenCalled();
    expect(screen.getAllByRole("button", { name: "Undo" })).toHaveLength(1);
    screen.getByRole("button", { name: "Undo" }).click();
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    expect(shown()).toHaveLength(0);
  });

  it("a newer choice with nothing to take back leaves no Undo of the older one", () => {
    const first = vi.fn();
    toast("Sound on", { id: "setting:sound", kind: "success", actions: [{ label: "Undo", undo: true, onClick: first }] });
    toast("Sound is already off in this window", { id: "setting:sound" });
    expect(shown()).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("a choice about another thing keeps its own Undo", () => {
    toast("Theme set to Night", { id: "setting:theme", kind: "success", actions: [{ label: "Undo", undo: true, onClick() {} }] });
    toast("Sound on", { id: "setting:sound", kind: "success", actions: [{ label: "Undo", undo: true, onClick() {} }] });
    expect(screen.getAllByRole("button", { name: "Undo" })).toHaveLength(2);
  });

  it("an info toast with Undo throws in development", () => {
    expect(() => toast("Opens Browse Private Spaces", { actions: [{ label: "Undo", undo: true, onClick() {} }] })).toThrow(/info toast cannot offer Undo/);
    expect(shown()).toHaveLength(0);
  });

  it("an info toast drops its Undo in production, and leaves in 4 s as a toast with no button", () => {
    vi.stubEnv("DEV", false);
    const undo = vi.fn();
    toast("Opens Browse Private Spaces", { kind: "info", actions: [{ label: "Undo", undo: true, onClick: undo }] });
    expect(screen.getByText("Opens Browse Private Spaces")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    wait(4000);
    expect(shown()).toHaveLength(0);
    expect(undo).not.toHaveBeenCalled();
  });

  it("says once when its Undo can no longer run: on leaving, on close, or when a newer choice takes its id", () => {
    const retired = vi.fn();
    toast("Declined", { id: "a", kind: "success", actions: [{ label: "Undo", undo: true, onClick() {} }], onRetire: () => retired("timed out") });
    wait(7999);
    expect(retired).not.toHaveBeenCalled();
    // Paused while the pointer is on it: still not.
    fireEvent.mouseEnter(shown()[0]!);
    wait(60_000);
    expect(retired).not.toHaveBeenCalled();
    fireEvent.mouseLeave(shown()[0]!);
    wait(1);
    expect(retired).toHaveBeenCalledTimes(1);

    toast("Declined", { id: "b", kind: "success", actions: [{ label: "Undo", undo: true, onClick() {} }], onRetire: () => retired("closed") });
    within(shown().at(-1)!).getByRole("button", { name: "Close" }).click();
    expect(retired).toHaveBeenLastCalledWith("closed");

    toast("Declined", { id: "c", kind: "success", actions: [{ label: "Undo", undo: true, onClick() {} }], onRetire: () => retired("replaced") });
    toast("Declined again", { id: "c", kind: "success" });
    expect(retired).toHaveBeenLastCalledWith("replaced");
    expect(retired).toHaveBeenCalledTimes(3);
    dismissAllToasts();
    expect(retired).toHaveBeenCalledTimes(3);
  });

  it("an info toast keeps a button that is not an Undo", () => {
    const retry = vi.fn();
    toast("No text found in this image", { kind: "info", actions: [{ label: "Try the other model", onClick: retry }] });
    screen.getByRole("button", { name: "Try the other model" }).click();
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
