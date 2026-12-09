/**
 * The working state (spec 5.11, the Motion note's rule 8): a small moon that fills once over the expected wait, instead
 * of a spinner. The lit disc slides in over the dark one and stays full; nothing loops. Under reduced motion it is full
 * at once (its duration token is 0), and the words beside it say that work is going on.
 */
import "./assistant.css";

export function FillingMoon() {
  return <span className="filling-moon" aria-hidden="true" />;
}
