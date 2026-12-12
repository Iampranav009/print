// The newest desktop app. Bump LATEST_AGENT_VERSION together with apps/agent/agent_version.py and
// the two exes in public/downloads. This file ships in the same Vercel deploy as the exes, so
// vendors see the "update available" notice exactly when the new files are live.
export const LATEST_AGENT_VERSION = "1.2.1";

export type AgentVariant = "windows" | "win7" | "linux";

export const AGENT_DOWNLOADS = {
  windows: "/downloads/HIMMER-Setup.exe",
  win7: "/downloads/HIMMER-Windows7-Setup.exe",
} as const;

export interface AgentUpdateInfo {
  available: boolean;
  current: string | null;
  latest: string;
  variant: AgentVariant | null;
  /** Direct installer for this shop's build, or null when the build is unknown (older apps). */
  downloadUrl: string | null;
}

/** True when a is older than b. Compares dotted numbers; anything unparsable counts as older. */
export function isOlderVersion(a: string | null | undefined, b: string): boolean {
  if (!a || !/^\d+(\.\d+){0,3}$/.test(a)) return true;
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d < 0;
  }
  return false;
}

export function cleanAgentVariant(v: unknown): AgentVariant | null {
  return v === "windows" || v === "win7" || v === "linux" ? v : null;
}

/** Only a shop whose app has connected before can be "out of date". */
export function agentUpdateInfo(
  agent: { agent_version?: string | null; agent_variant?: string | null; last_heartbeat?: string | null } | null
): AgentUpdateInfo | null {
  if (!agent?.last_heartbeat) return null;
  const current = agent.agent_version ?? null;
  const variant = cleanAgentVariant(agent.agent_variant);
  if (variant === "linux") return null; // the Raspberry Pi agent is updated by hand, not from these installers
  return {
    available: isOlderVersion(current, LATEST_AGENT_VERSION),
    current,
    latest: LATEST_AGENT_VERSION,
    variant,
    downloadUrl: variant ? AGENT_DOWNLOADS[variant] : null,
  };
}
