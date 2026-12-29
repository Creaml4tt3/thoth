import { useSyncExternalStore } from "react";
import { WAITING_KINDS, type NotificationKind } from "@thoth/app-ui/notifications/core.ts";
import { Icon } from "@thoth/app-ui/ui/Icon.tsx";
import { SettingRow } from "@thoth/app-ui/ui/SettingsLayout.tsx";
import { useSession } from "../../app/context.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import "./notifications.css";

// The new-version kind is not here: it has no system notification (ADR-0022), so it has its own switch below.
const GROUPS: { id: "agent" | "transfer" | "import" | "editor"; kinds: NotificationKind[]; agents?: true }[] = [
  { id: "agent", kinds: ["agentReview", "agentFinished", "agentFailed", "agentLimit"], agents: true },
  { id: "transfer", kinds: ["transferDone", "transferFailed"] },
  { id: "import", kinds: ["importDone", "importFailed"] },
  { id: "editor", kinds: ["saveConflict"] },
];

/**
 * Settings → Notifications (ADR-0018): system notifications on or off, and per kind. The user's own settings. What waits
 * for an answer cannot be turned off (spec 6.1): the list under the bell always has it, and changes ready for review
 * always get a system notification while those are on.
 */
export function NotificationSettings() {
  const { notificationPrefs: store, agents, platform } = useSession();
  const t = useDesktopStrings().notifications;
  const prefs = useSyncExternalStore(store.subscribe, store.get);
  return (
    <section aria-labelledby="set-notifications" className="set-section notif-settings" data-testid="notification-settings">
      <h2 id="set-notifications">{t.title}</h2>
      <SettingRow name={t.bellList} hint={t.bellListHint}>
        <span className="notif-always">
          <Icon name="done" />
          {t.alwaysOn}
        </span>
      </SettingRow>
      <div className="set-toggle">
        <input id="notif-system" type="checkbox" role="switch" checked={prefs.system} onChange={(e) => store.setSystem(e.target.checked)} aria-describedby="notif-system-hint" />
        <label htmlFor="notif-system">{t.system}</label>
        <small id="notif-system-hint" className="muted">
          {t.systemHint}
        </small>
      </div>
      {prefs.system && (
        <div className="set-toggle">
          <input id="notif-sound" type="checkbox" role="switch" checked={prefs.sound} onChange={(e) => store.setSound(e.target.checked)} />
          <label htmlFor="notif-sound">{t.sound}</label>
        </div>
      )}
      <fieldset className="notif-kinds" disabled={!prefs.system}>
        <legend>{t.kinds}</legend>
        {/* The assistant's kinds are offered only where agents can run (they never happen elsewhere). */}
        {GROUPS.filter((g) => !g.agents || agents).map((group) => (
          <fieldset key={group.id} className="notif-group">
            <legend className="label">{t.groups[group.id]}</legend>
            {group.kinds.map((kind) =>
              WAITING_KINDS.includes(kind) ? (
                <div key={kind}>
                  <label className="notif-kind">
                    <input type="checkbox" checked disabled aria-describedby={`notif-${kind}-why`} />
                    <span>{t.kind[kind]}</span>
                  </label>
                  <small id={`notif-${kind}-why`} className="muted notif-why">
                    {t.waits}
                  </small>
                </div>
              ) : (
                <label key={kind} className="notif-kind">
                  <input type="checkbox" checked={prefs.kinds[kind]} onChange={(e) => store.setKind(kind, e.target.checked)} />
                  <span>{t.kind[kind]}</span>
                </label>
              ),
            )}
          </fieldset>
        ))}
        {platform.connectedApps && (
          <fieldset className="notif-group">
            <legend className="label">{t.connectedApps}</legend>
            <label className="notif-kind">
              <input type="checkbox" checked disabled aria-describedby="notif-apps-why" />
              <span>{t.connectedAppsAsk}</span>
            </label>
            <small id="notif-apps-why" className="muted notif-why">
              {t.waits}
            </small>
          </fieldset>
        )}
      </fieldset>
      {/* A new version is told in the app only, never as a system notification, so this switch is not about those. */}
      <label className="notif-kind notif-update">
        <input type="checkbox" checked={prefs.kinds.update} onChange={(e) => store.setKind("update", e.target.checked)} />
        <span>{t.updateEntry}</span>
      </label>
      {platform.connectedApps && (
        <label className="notif-kind notif-update">
          <input type="checkbox" checked={prefs.kinds.memories} onChange={(e) => store.setKind("memories", e.target.checked)} />
          <span>{t.memoriesEntry}</span>
        </label>
      )}
      <p className="muted small">{t.privacy}</p>
      <p className="muted small">{t.click}</p>
    </section>
  );
}
