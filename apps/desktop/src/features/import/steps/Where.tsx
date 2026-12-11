import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { useDesktopStrings } from "../../../strings/index.ts";
import type { Guard } from "../guard.ts";

export type DestKind = "folder" | "space";

/** Where the import goes, as checked against what is there: null while the check runs. */
export type FinalName = { ok: true; root: string; want: string } | { ok: false; reason: "needName" | "reserved" | "invalid" | "notEmpty" | "none" } | null;

/** The last part of a vault path or a folder on disk (either slash), for a name in a sentence. */
export const tail = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;
/** A vault path as it reads in a sentence: "Imports / Recipes (2)". */
export const spaced = (path: string) => path.split("/").join(" / ");

/**
 * Step 3, Where: a new folder in this Private Space or a new Private Space, never one that has something in it (spec
 * 6.4). The final name ("Recipes (2)") shows before Import, on the button too. Per-file Keep both and Skip are gone:
 * nothing merges, so nothing clashes with what is there.
 */
export function Where({ spaceLabel, dest, onDest, name, onName, final, spaceRoot, onPickSpace, identity, onIdentity, busy, error, onBack, onStart, guard }: {
  spaceLabel: string;
  dest: DestKind;
  onDest(dest: DestKind): void;
  name: string;
  onName(name: string): void;
  final: FinalName;
  spaceRoot: string | null;
  onPickSpace(): void;
  identity: boolean;
  onIdentity(on: boolean): void;
  busy: boolean;
  error: string | null;
  onBack(): void;
  onStart(): void;
  guard: Guard;
}) {
  const w = useDesktopStrings().wizard;
  const t = w.where;
  const message =
    final === null
      ? t.checking
      : final.ok
        ? dest === "space"
          ? t.spaceAt(final.root)
          : final.root === final.want
            ? t.goesTo(spaced(final.root))
            : t.taken(tail(final.want), tail(final.root))
        : final.reason === "none"
          ? t.spaceNone
          : t[final.reason];
  return (
    <div className="wz-step">
      <fieldset className="wz-choices" disabled={busy}>
        <legend className="sr-only">{t.question}</legend>
        {(["folder", "space"] as const).map((id) => (
          <label key={id} className="wz-choice" data-selected={dest === id}>
            <input type="radio" name="dest" value={id} checked={dest === id} onChange={() => onDest(id)} />
            <span>
              <b>{id === "folder" ? t.folder.title(spaceLabel) : t.space.title}</b>
              <span className="muted">{t[id].hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {dest === "folder" ? (
        <label className="field">
          <span>{t.name}</span>
          <input className="input" value={name} disabled={busy} autoComplete="off" spellCheck={false} onChange={(e) => onName(e.target.value)} aria-invalid={final !== null && !final.ok} aria-describedby="wz-final" />
        </label>
      ) : (
        <div className="wz-actions wz-actions-start">
          <Button variant="ghost" disabled={busy} onClick={guard(onPickSpace)}>
            {spaceRoot ? t.pickAnother : t.pickSpace}
          </Button>
        </div>
      )}
      <p id="wz-final" className={final === null || final.ok || final.reason === "none" ? "wz-final" : "wz-final alert alert-danger"} role={final !== null && !final.ok && final.reason !== "none" ? "alert" : "status"}>
        {message}
      </p>
      <label className="wz-choice wz-check" data-selected={identity}>
        <input type="checkbox" checked={identity} disabled={busy} onChange={(e) => onIdentity(e.target.checked)} />
        <span>
          <b>{t.identity}</b>
          <span className="muted">{t.identityHint}</span>
        </span>
      </label>
      {error && (
        <p role="alert" className="alert alert-danger">
          {error}
        </p>
      )}
      <div className="wz-actions">
        <Button variant="quiet" onClick={guard(onBack)} disabled={busy}>
          {w.back}
        </Button>
        <Button variant="primary" onClick={guard(onStart)} disabled={busy || final === null || !final.ok}>
          {busy ? t.preparing : final?.ok ? t.start(tail(final.root)) : t.startPlain}
        </Button>
      </div>
    </div>
  );
}
