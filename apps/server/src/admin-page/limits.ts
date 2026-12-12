import { limitsFrom, SWITCHES, TRIAL_PROFILE, type Limits, type ServerConfig, type StoredSetting } from "../config.ts";

/** Where a stored setting's current value comes from (ADR-0065 rule 9): saved in the page, the environment, the trial profile, or nothing set (the server default). */
export type LimitSource = "saved" | "env" | "trial" | "none";

export type LimitGroup = "Sizes" | "Quotas" | "Rate limits" | "Share links" | "Invite links" | "Switches";

interface LimitInfo {
  group: LimitGroup;
  label: string;
  /** The value in effect, from `limitsFrom`'s result; `undefined` = no limit. */
  read: (l: Limits) => number | boolean | undefined;
  /** Bytes, shown with a readable size next to the number. */
  bytes?: boolean;
  /** The trial profile fills this one in (ADR-0014). */
  trial?: keyof typeof TRIAL_PROFILE;
}

const sw = (name: keyof typeof SWITCHES, label: string): LimitInfo => ({ group: "Switches", label, read: (l) => l.switches[SWITCHES[name]] === true });

/** Every key of STORED_SETTINGS, with its group and label for the Limits section. */
export const LIMITS: Readonly<Record<StoredSetting, LimitInfo>> = {
  MAX_MARKDOWN_BYTES: { group: "Sizes", label: "Markdown per page", read: (l) => l.maxMarkdownBytes, bytes: true, trial: "maxMarkdownBytes" },
  MAX_ATTACHMENT_BYTES: { group: "Sizes", label: "Attachment size", read: (l) => l.maxAttachmentBytes, bytes: true, trial: "maxAttachmentBytes" },
  MAX_TRANSFER_BYTES: { group: "Sizes", label: "Transfer size", read: (l) => l.maxTransferBytes, bytes: true, trial: "maxTransferBytes" },
  MAX_WORKSPACES_PER_ACCOUNT: { group: "Quotas", label: "Workspaces an account owns", read: (l) => l.maxWorkspacesPerAccount, trial: "maxWorkspacesPerAccount" },
  MAX_WORKSPACE_CREATIONS_PER_DAY: { group: "Quotas", label: "Workspaces an account creates per day", read: (l) => l.maxWorkspaceCreationsPerDay, trial: "maxWorkspaceCreationsPerDay" },
  MAX_MEMBERS_PER_WORKSPACE: { group: "Quotas", label: "Members per workspace", read: (l) => l.maxMembersPerWorkspace, trial: "maxMembersPerWorkspace" },
  MAX_PAGES_PER_WORKSPACE: { group: "Quotas", label: "Pages per workspace", read: (l) => l.maxPagesPerWorkspace, trial: "maxPagesPerWorkspace" },
  MAX_WORKSPACE_ATTACHMENT_BYTES: { group: "Quotas", label: "Attachment bytes per workspace", read: (l) => l.maxWorkspaceAttachmentBytes, bytes: true, trial: "maxWorkspaceAttachmentBytes" },
  MAX_TOTAL_ATTACHMENT_BYTES: { group: "Quotas", label: "Attachment bytes on the server", read: (l) => l.maxTotalAttachmentBytes, bytes: true, trial: "maxTotalAttachmentBytes" },
  MAX_ACCOUNTS: { group: "Quotas", label: "Accounts", read: (l) => l.maxAccounts, trial: "maxAccounts" },
  REVISION_RETENTION_DAYS: { group: "Quotas", label: "Days old revisions are kept", read: (l) => l.revisionRetentionDays, trial: "revisionRetentionDays" },
  INACTIVE_ACCOUNT_DAYS: { group: "Quotas", label: "Days before an unused account is deleted", read: (l) => l.inactiveAccountDays, trial: "inactiveAccountDays" },
  RATE_LIMIT_PER_ACCOUNT: { group: "Rate limits", label: "API requests per account per window", read: (l) => l.rateLimit.perAccount, trial: "rateLimitPerAccount" },
  RATE_LIMIT_PER_IP: { group: "Rate limits", label: "API requests per IP per window", read: (l) => l.rateLimit.perIp, trial: "rateLimitPerIp" },
  RATE_LIMIT_WINDOW_SECONDS: { group: "Rate limits", label: "Window, in seconds", read: (l) => l.rateLimit.windowSeconds },
  SIGNUP_LIMIT_PER_IP: { group: "Rate limits", label: "New accounts per IP per 24 hours", read: (l) => l.signupLimitPerIp, trial: "signupLimitPerIp" },
  MAX_SHARE_LINKS_PER_WORKSPACE: { group: "Share links", label: "Active share links per workspace", read: (l) => l.share.maxLinksPerWorkspace, trial: "maxShareLinksPerWorkspace" },
  SHARE_VIEWS_PER_LINK: { group: "Share links", label: "Views per link per window", read: (l) => l.share.viewsPerLink, trial: "shareViewsPerLink" },
  SHARE_VIEWS_PER_IP: { group: "Share links", label: "Views per IP per window", read: (l) => l.share.viewsPerIp, trial: "shareViewsPerIp" },
  MAX_INVITE_LINKS_PER_WORKSPACE: { group: "Invite links", label: "Active invite links per workspace", read: (l) => l.invite.maxLinksPerWorkspace, trial: "maxInviteLinksPerWorkspace" },
  INVITE_OPENS_PER_IP: { group: "Invite links", label: "Invite pages opened per IP per window", read: (l) => l.invite.opensPerIp, trial: "inviteOpensPerIp" },
  INVITE_ACCEPTS_PER_IP: { group: "Invite links", label: "Joins per IP per window", read: (l) => l.invite.acceptsPerIp, trial: "inviteAcceptsPerIp" },
  PUBLIC_SHARE: sw("PUBLIC_SHARE", "Public share links"),
  INVITE_LINKS: sw("INVITE_LINKS", "Invite links"),
  WORKSPACE_MANAGEMENT: sw("WORKSPACE_MANAGEMENT", "Workspace management from the apps"),
  FEEDBACK: sw("FEEDBACK", "Feedback from the apps and website"),
};

export const LIMIT_GROUPS: readonly LimitGroup[] = ["Sizes", "Quotas", "Rate limits", "Share links", "Invite links", "Switches"];

export interface LimitRow {
  key: StoredSetting;
  group: LimitGroup;
  label: string;
  /** Switches: `on`/`off`. Others: the number, or `unlimited`. */
  value: string;
  bytes: boolean;
  isSwitch: boolean;
  source: LimitSource;
}

/**
 * The Limits section's rows: each stored setting's value in effect and where it comes from, computed the way `Settings`
 * applies them (saved over environment over profile default). Only stored settings, none of them secret.
 */
export function limitRows(config: Pick<ServerConfig, "storedEnv" | "profile">, saved: ReadonlyMap<StoredSetting, string>): LimitRow[] {
  const limits = limitsFrom({ ...config.storedEnv, ...Object.fromEntries(saved) }, config.profile);
  return (Object.entries(LIMITS) as [StoredSetting, LimitInfo][]).map(([key, info]) => {
    const value = info.read(limits);
    const source: LimitSource = saved.has(key) ? "saved" : config.storedEnv[key] !== undefined ? "env" : config.profile === "trial" && info.trial !== undefined ? "trial" : "none";
    return { key, group: info.group, label: info.label, value: typeof value === "boolean" ? (value ? "on" : "off") : value === undefined ? "unlimited" : String(value), bytes: info.bytes === true, isSwitch: info.group === "Switches", source };
  });
}

/** `1048576` → `1 MiB`: a readable size for byte limits. */
export function readableBytes(n: number): string {
  const units = ["bytes", "KiB", "MiB", "GiB", "TiB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${Number.isInteger(v) ? v : v.toFixed(1)} ${units[i]}`;
}
