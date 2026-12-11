import { useCallback, useEffect, useRef } from "react";
import { armAfter } from "@thoth/app-ui/ui/guards.ts";

export type Guard = <E extends { detail: number }>(act: (event: E) => void) => (event: E) => void;

/**
 * Repeated input never takes a second step (DECISIONS.md, Import; ui/guards.ts). Each new step's buttons ignore the
 * second click of a double-click, and a pointer click for 500 ms and until the pointer has left the spot of the press
 * that brought the step: the slow second click of the press before. Keys act at once; focus moves to the step's
 * heading, never to a button, so a second Enter has nothing to press.
 */
export function useStepGuard(step: unknown): Guard {
  const armed = useRef<ReturnType<typeof armAfter> | null>(null);
  useEffect(() => {
    const guard = (armed.current = armAfter());
    return () => guard.stop();
  }, [step]);
  return useCallback(
    (act) => (event) => {
      if (event.detail > 1 || (armed.current && !armed.current.accepts(event))) return;
      act(event);
    },
    [],
  );
}
