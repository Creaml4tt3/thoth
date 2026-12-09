/**
 * Undo after Apply (spec 5.8, DECISIONS.md "Agent cards"): takes back only the lines an agent or a connected app added,
 * found by their text wherever they are now, and puts the lines it removed back next to their old neighbours. Lines are
 * compared after NFC, so Thai typed or saved in another order of marks still matches. A line the person edited since is
 * left alone and counted as kept; their own typing is never removed. The write is compare-and-swap against the page as
 * Undo read it, as Apply's is (apply.ts): a page that changed in between is left as it is.
 */
import { diffArrays } from "diff";
import { ConflictError, type Vault, type Writer } from "@thoth/local-store";
import { currentPage } from "./apply.ts";

/** A change that was applied: the page before (null: there was none) and as written (null: it was deleted). */
export interface AppliedEdit {
  path: string;
  before: string | null;
  after: string | null;
}

export interface UndoOutcome {
  /** Pages taken back. */
  undone: string[];
  /** Added lines the person edited since, left as they are. */
  kept: number;
  /** Pages that changed while Undo ran (or a page is back where one was deleted): left as they are. */
  refused: string[];
}

const key = (line: string) => line.normalize("NFC");
const blank = (line: string) => line.trim() === "";

interface Alignment {
  /** For each line of `a`, its index in `b` when unchanged. */
  toB: (number | null)[];
  /** Lines of `b` that are not from `a`. */
  fresh: boolean[];
  /** Each run of changed lines: the `a` lines it drops and the `b` lines it brings. */
  hunks: { a: number[]; b: number[] }[];
}

function align(a: readonly string[], b: readonly string[]): Alignment {
  const toB: (number | null)[] = a.map(() => null);
  const fresh = b.map(() => false);
  const hunks: Alignment["hunks"] = [];
  let hunk: Alignment["hunks"][number] | null = null;
  let i = 0;
  let j = 0;
  for (const part of diffArrays(a as string[], b as string[])) {
    const n = part.value.length;
    if (!part.added && !part.removed) {
      if (hunk) hunks.push(hunk);
      hunk = null;
      for (let k = 0; k < n; k++) toB[i++] = j++;
      continue;
    }
    hunk ??= { a: [], b: [] };
    for (let k = 0; k < n; k++) {
      if (part.added) {
        fresh[j] = true;
        hunk.b.push(j++);
      } else hunk.a.push(i++);
    }
  }
  if (hunk) hunks.push(hunk);
  return { toB, fresh, hunks };
}

/**
 * `now` with what the change from `before` to `after` added taken out and what it removed put back. `kept`: added
 * lines the person edited since (a run of the agent's lines gone where new lines of theirs stand).
 */
export function takeBack(before: string, after: string, now: string): { text: string; kept: number } {
  const A = after.split("\n");
  const N = now.split("\n");
  const ak = A.map(key);
  const nk = N.map(key);
  const ba = align(before.split("\n").map(key), ak);
  const added = ak.map((_, i) => ba.fresh[i]!);
  const B = before.split("\n");

  // What was removed, with its old neighbours as indexes in `after` (-1 and A.length: the start and the end).
  const blocks = ba.hunks
    .filter((h) => h.a.length > 0)
    .map((h) => {
      const first = h.a[0]!;
      const last = h.a[h.a.length - 1]!;
      return { lines: h.a.map((i) => B[i]!), above: first === 0 ? -1 : ba.toB[first - 1]!, below: last + 1 >= B.length ? A.length : ba.toB[last + 1]! };
    });

  const an = align(ak, nk);
  /** Where line `i` of `after` would be now: just under the nearest line above it that is still there. */
  const near = (i: number) => {
    for (let k = i - 1; k >= 0; k--) if (an.toB[k] !== null) return an.toB[k]! + 1;
    return 0;
  };
  const remove = new Set<number>();
  const moved = new Set<number>();
  for (let i = 0; i < A.length; i++) if (added[i] && an.toB[i] !== null) remove.add(an.toB[i]!);
  // An added line no longer where it was: the same text among the lines that are new now (moved there), nearest first.
  // Each is taken once, so repeated identical lines lose only as many as were added.
  for (let i = 0; i < A.length; i++) {
    if (!added[i] || an.toB[i] !== null || blank(A[i]!)) continue;
    const at = near(i);
    let best = -1;
    for (let j = 0; j < N.length; j++) {
      if (!an.fresh[j] || remove.has(j) || nk[j] !== ak[i]) continue;
      if (best < 0 || Math.abs(j - at) < Math.abs(best - at)) best = j;
    }
    if (best >= 0) {
      remove.add(best);
      moved.add(i);
    }
  }
  let kept = 0;
  for (const h of an.hunks) {
    const gone = h.a.filter((i) => added[i] && !moved.has(i) && !blank(A[i]!)).length;
    const theirs = h.b.filter((j) => !remove.has(j) && !blank(N[j]!)).length;
    kept += Math.min(gone, theirs);
  }

  const inserts = new Map<number, string[]>();
  for (const block of blocks) {
    const above = block.above >= 0 ? an.toB[block.above] : null;
    const below = block.below < A.length ? an.toB[block.below] : null;
    const at = above != null ? above + 1 : below != null ? below : block.above < 0 ? 0 : block.below >= A.length ? N.length : near(block.above + 1);
    // Put back already (typed again where it was): not twice.
    const there = block.lines.every((line, k) => an.fresh[at + k] === true && !remove.has(at + k) && nk[at + k] === key(line));
    if (!there) inserts.set(at, [...(inserts.get(at) ?? []), ...block.lines]);
  }
  const out: string[] = [];
  for (let j = 0; j <= N.length; j++) {
    out.push(...(inserts.get(j) ?? []));
    if (j < N.length && !remove.has(j)) out.push(N[j]!);
  }
  return { text: out.join("\n"), kept };
}

const YOU: { by: Writer } = { by: { kind: "you" } };

/** Takes back each applied change in the page as it is now, each written only over the version Undo read. */
export async function undoEdits(vault: Vault, edits: readonly AppliedEdit[]): Promise<UndoOutcome> {
  const outcome: UndoOutcome = { undone: [], kept: 0, refused: [] };
  for (const edit of edits) {
    try {
      if (edit.after === null) {
        // Deleted: back as it was, only where no file stands now.
        if (edit.before === null) continue;
        await vault.writePage(edit.path, edit.before, { expectedHash: null, ...YOU });
        outcome.undone.push(edit.path);
        continue;
      }
      const now = await currentPage(vault, edit.path);
      if (!now) continue; // deleted since: nothing of the change is left to take back
      const back = takeBack(edit.before ?? "", edit.after, now.source);
      outcome.kept += back.kept;
      if (back.text === now.source) continue;
      // A new page that holds nothing but what was added goes, as it came.
      if (edit.before === null && blank(back.text) && back.kept === 0) await vault.deleteFileAtomic(edit.path, { expectedHash: now.hash, ...YOU });
      else await vault.writePage(edit.path, back.text, { expectedHash: now.hash, ...YOU });
      outcome.undone.push(edit.path);
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
      outcome.refused.push(edit.path);
    }
  }
  return outcome;
}
