/**
 * The Assistant button in the sidebar footer (spec 5.11): Thoth's head and "Assistant". It is where Thoth lives. A
 * click opens the Ask box at once, with its task field focused, and Thoth comes out onto the page beside it (Mascot.tsx
 * runs the flight and the fades); a second click closes the box. While Thoth is out the head here is an empty ring, and
 * while a run works a filling moon sits on the head's corner. It works the same with "Show the mascot" off: the box
 * opens and Thoth stays home.
 *
 * Its name says the state, as the mascot's does ("Assistant, working"), so the state is never only a picture.
 * Nothing on the web and nothing where agents cannot run: then the footer's slot stays empty.
 */
import { useSyncExternalStore } from "react";
import { tip } from "@thoth/app-ui/ui/Tooltip.tsx";
import { useShortcutHint } from "@thoth/app-ui/keyboard/hints.ts";
import { useSession } from "../../app/context.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import type { AgentsService } from "../agents/service.ts";
import type { AssistantController } from "./controller.ts";
import { WorkingMoon } from "@thoth/app-ui/ui/WorkingMoon.tsx";
import { headArt } from "./MascotArt.tsx";
import { useMascotState } from "./hooks.ts";
import "./assistant.css";

function Button({ agents, assistant }: { agents: AgentsService; assistant: AssistantController }) {
  const t = useDesktopStrings().mascot;
  const view = useSyncExternalStore(assistant.subscribe, assistant.get);
  const prefs = useSyncExternalStore(assistant.prefs.subscribe, assistant.prefs.get);
  const state = useMascotState(agents, view.bubble);
  const askKeys = useShortcutHint("assistant.ask");
  const review = state === "review";
  return (
    <button
      type="button"
      className="assistant-btn"
      data-assistant-button=""
      data-testid="assistant"
      data-state={state}
      data-out={view.out && prefs.show ? "" : undefined}
      aria-label={`${t.button}, ${t.states[state]}`}
      aria-haspopup={review ? undefined : "dialog"}
      aria-expanded={review ? undefined : view.bubble}
      aria-controls={view.bubble ? "mascot-bubble" : undefined}
      {...(askKeys ? { "aria-keyshortcuts": askKeys.aria } : {})}
      {...tip(t.button, askKeys?.keys, view.out ? t.outHint : review ? t.reviewHint : t.buttonHint)}
      onClick={(event) => {
        // A click from Enter or Space has no detail: a key never flies. Closing from here is an explicit close: with
        // Doze when quiet off, that is what sends Thoth home.
        if (assistant.get().bubble) assistant.closeBubble(!prefs.doze);
        else assistant.ask(event.detail === 0 ? "keyboard" : "pointer");
      }}
    >
      <span className="assistant-face">
        <img src={headArt(state)} alt="" draggable={false} />
        {/* On the head's corner, so the label never moves when a run starts. */}
        {state === "working" && <WorkingMoon />}
      </span>
      <span className="assistant-label">{t.button}</span>
    </button>
  );
}

/** Mount in the sidebar footer's slot. */
export function AssistantButton() {
  const { agents, assistant } = useSession();
  if (!agents || !assistant) return null;
  return <Button agents={agents} assistant={assistant} />;
}
