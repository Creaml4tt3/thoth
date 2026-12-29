import type { ConnectedApps } from "@thoth/platform";
import { MAIN_WINDOW } from "../../app/windows.ts";

/**
 * Whether this window shows the system notification for what every window hears of (ADR-0018): one of them does, the main
 * one when it is open. `root`: only windows on this Private Space show it.
 */
export async function tellsSystem(apps: ConnectedApps, windowId: string, root?: string): Promise<boolean> {
  const { windows = [] } = await apps.settings();
  const ids = windows.filter((w) => root === undefined || w.root === root).map((w) => w.id).sort();
  const teller = ids.includes(MAIN_WINDOW) ? MAIN_WINDOW : ids[0];
  return teller === undefined || teller === windowId;
}
