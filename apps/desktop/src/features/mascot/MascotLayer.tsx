import { lazy, Suspense } from "react";
import { useSession } from "../../app/context.ts";

// The mascot's drawing and bubble load after the app, not with it: they are not on screen before the Private Space is.
const MascotShown = lazy(() => import("./Mascot.tsx").then((m) => ({ default: m.MascotShown })));

/**
 * Mount once in the shell. Nothing on the web and nothing where agents cannot run. It is mounted while Thoth is home in
 * the footer too, and with "Show the mascot" off: the Ask box, its state's announcements and the answers to the
 * shortcut live here (Mascot.tsx).
 */
export function MascotLayer() {
  const { agents, assistant } = useSession();
  if (!agents || !assistant) return null;
  return (
    <Suspense fallback={null}>
      <MascotShown agents={agents} assistant={assistant} />
    </Suspense>
  );
}
