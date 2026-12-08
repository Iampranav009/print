import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { agentUpdateInfo, isOlderVersion, LATEST_AGENT_VERSION } from "@/lib/agent-release";

describe("agent release", () => {
  it("web and agent agree on the latest version", () => {
    const py = fs.readFileSync(path.resolve(__dirname, "../../agent/agent_version.py"), "utf8");
    expect(/AGENT_VERSION = "([\d.]+)"/.exec(py)?.[1]).toBe(LATEST_AGENT_VERSION);
  });

  it("both installers exist in public/downloads", () => {
    for (const f of ["HIMMER-Setup.exe", "HIMMER-Windows7-Setup.exe"]) {
      expect(fs.existsSync(path.resolve(__dirname, "../public/downloads", f))).toBe(true);
    }
  });

  it("compares versions numerically; unknown means outdated", () => {
    expect(isOlderVersion(null, "1.2.0")).toBe(true);
    expect(isOlderVersion("garbage", "1.2.0")).toBe(true);
    expect(isOlderVersion("1.1.9", "1.2.0")).toBe(true);
    expect(isOlderVersion("1.9.0", "1.10.0")).toBe(true);
    expect(isOlderVersion("1.2.0", "1.2.0")).toBe(false);
    expect(isOlderVersion("2.0", "1.2.0")).toBe(false);
  });

  it("flags only apps that have connected, and picks the right installer", () => {
    const seen = "2026-12-08T00:00:00Z";
    expect(agentUpdateInfo(null)).toBeNull();
    expect(agentUpdateInfo({ last_heartbeat: null })).toBeNull();
    expect(agentUpdateInfo({ last_heartbeat: seen, agent_version: "1.0.0", agent_variant: "linux" })).toBeNull();
    const win7 = agentUpdateInfo({ last_heartbeat: seen, agent_version: "1.0.0", agent_variant: "win7" });
    expect(win7).toMatchObject({ available: true, downloadUrl: "/downloads/HIMMER-Windows7-Setup.exe" });
    const old = agentUpdateInfo({ last_heartbeat: seen });
    expect(old).toMatchObject({ available: true, current: null, downloadUrl: null });
    const current = agentUpdateInfo({ last_heartbeat: seen, agent_version: LATEST_AGENT_VERSION, agent_variant: "windows" });
    expect(current?.available).toBe(false);
  });
});
