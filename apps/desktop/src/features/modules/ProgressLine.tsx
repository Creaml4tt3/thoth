import { useRef } from "react";

/**
 * A background job's progress: a labelled bar and the line the person reads, with a polite announcement that moves only
 * when the job passes another tenth, so a screen reader hears ten updates, not one per batch.
 */
export function ProgressLine({ done, total, text }: { done: number; total: number; text: string }) {
  const tenth = total > 0 ? Math.min(10, Math.floor((done * 10) / total)) : 0;
  const said = useRef({ tenth: -1, text: "" });
  if (said.current.tenth !== tenth) said.current = { tenth, text };
  if (total <= 0) return null; // nothing to do yet: "0 of 0" says nothing
  return (
    <div className="update-progress-row">
      <progress className="update-progress" aria-label={text} max={Math.max(total, 1)} value={done} />
      <span className="update-progress-text" aria-hidden="true">
        {text}
      </span>
      <span className="sr-only" role="status" data-testid="progress-live">
        {said.current.text}
      </span>
    </div>
  );
}
