// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDelayed } from "../src/ui/delayed.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const at = (ms: number) => act(() => vi.advanceTimersByTime(ms));

describe("useDelayed: the loading skeleton", () => {
  it("never shows for a 150ms load", () => {
    const { result, rerender } = renderHook(({ loading }) => useDelayed(loading), { initialProps: { loading: true } });
    at(150);
    expect(result.current).toBe(false);
    rerender({ loading: false });
    at(1000);
    expect(result.current).toBe(false);
  });

  it("shows a 250ms load from 200ms to 600ms", () => {
    const { result, rerender } = renderHook(({ loading }) => useDelayed(loading), { initialProps: { loading: true } });
    at(199);
    expect(result.current).toBe(false);
    at(1); // 200ms
    expect(result.current).toBe(true);
    at(50); // 250ms: the load ends
    rerender({ loading: false });
    expect(result.current).toBe(true);
    at(349); // 599ms
    expect(result.current).toBe(true);
    at(1); // 600ms
    expect(result.current).toBe(false);
  });

  it("stays shown when loading starts again before it hides", () => {
    const { result, rerender } = renderHook(({ loading }) => useDelayed(loading), { initialProps: { loading: true } });
    at(250);
    rerender({ loading: false });
    at(100);
    rerender({ loading: true });
    at(1000);
    expect(result.current).toBe(true);
  });
});
