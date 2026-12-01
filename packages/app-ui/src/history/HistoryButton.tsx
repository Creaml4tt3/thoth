import { IconButton } from "../ui/IconButton.tsx";
import { useStrings } from "../strings/index.ts";

/** The clock in a page's header that opens its History (ADR-0059). */
export function HistoryButton({ onClick }: { onClick(): void }) {
  return <IconButton icon="clock" label={useStrings().history.button} onClick={onClick} />;
}
