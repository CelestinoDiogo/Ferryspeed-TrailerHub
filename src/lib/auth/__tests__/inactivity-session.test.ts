import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  INACTIVITY_LOGOUT_MS,
  INACTIVITY_WARNING_MS,
  LAST_ACTIVITY_STORAGE_KEY,
  isTrustedUserActivity,
  readInactivityDecision,
  resolveInactivityPhase,
} from "@/lib/auth/inactivity-session";

const NOW = 1_700_000_000_000;

describe("inactivity session decisions", () => {
  it("treats elapsed time under 9 minutes as active", () => {
    expect(resolveInactivityPhase(NOW - (INACTIVITY_WARNING_MS - 1), NOW)).toBe("active");
  });

  it("starts the warning at 9 minutes", () => {
    expect(resolveInactivityPhase(NOW - INACTIVITY_WARNING_MS, NOW)).toBe("warning");
    expect(resolveInactivityPhase(NOW - (INACTIVITY_LOGOUT_MS - 1), NOW)).toBe("warning");
  });

  it("expires at 10 minutes or more", () => {
    expect(resolveInactivityPhase(NOW - INACTIVITY_LOGOUT_MS, NOW)).toBe("expired");
    expect(resolveInactivityPhase(NOW - INACTIVITY_LOGOUT_MS - 60_000, NOW)).toBe("expired");
  });

  it("initializes a missing timestamp to now", () => {
    expect(readInactivityDecision(null, NOW, true)).toEqual({
      phase: "active",
      timestamp: NOW,
      persist: true,
    });
    expect(readInactivityDecision("   ", NOW, true).persist).toBe(true);
    expect(readInactivityDecision("not-a-time", NOW, true).persist).toBe(true);
  });

  it("initializes a future timestamp to now", () => {
    expect(readInactivityDecision(String(NOW + 60_000), NOW, true)).toEqual({
      phase: "active",
      timestamp: NOW,
      persist: true,
    });
  });

  it("keeps a persisted timestamp under 10 minutes", () => {
    const timestamp = NOW - 5 * 60 * 1000;
    expect(readInactivityDecision(String(timestamp), NOW, true)).toEqual({
      phase: "active",
      timestamp,
      persist: false,
    });
  });

  it("expires a persisted timestamp of 10 minutes or more", () => {
    const timestamp = NOW - INACTIVITY_LOGOUT_MS;
    expect(readInactivityDecision(String(timestamp), NOW, false)).toEqual({
      phase: "expired",
      timestamp,
      persist: false,
    });
  });

  it("does not extend a cleared timestamp during a recheck", () => {
    expect(readInactivityDecision(null, NOW, false).phase).toBe("expired");
  });

  it("accepts only trusted pointerdown and keydown as activity", () => {
    expect(isTrustedUserActivity({ type: "pointerdown", isTrusted: true })).toBe(true);
    expect(isTrustedUserActivity({ type: "keydown", isTrusted: true })).toBe(true);
    expect(isTrustedUserActivity({ type: "pointerdown", isTrusted: false })).toBe(false);
    expect(isTrustedUserActivity({ type: "keydown", isTrusted: false })).toBe(false);
    expect(isTrustedUserActivity({ type: "mousemove", isTrusted: true })).toBe(false);
    expect(isTrustedUserActivity({ type: "wheel", isTrusted: true })).toBe(false);
    expect(isTrustedUserActivity({ type: "scroll", isTrusted: true })).toBe(false);
    expect(isTrustedUserActivity({ type: "focus", isTrusted: true })).toBe(false);
    expect(isTrustedUserActivity({ type: "visibilitychange", isTrusted: true })).toBe(false);
    expect(isTrustedUserActivity({ type: "pageshow", isTrusted: true })).toBe(false);
    expect(isTrustedUserActivity({ type: "TOKEN_REFRESHED", isTrusted: true })).toBe(false);
  });
});

describe("inactivity integration boundaries", () => {
  const readSource = (path: string) => readFileSync(path, "utf8");

  it("mounts the monitor only from the dashboard auth guard", () => {
    const guard = readSource("src/components/auth/dashboard-auth-guard.tsx");
    const layout = readSource("src/app/dashboard/layout.tsx");

    expect(layout).toContain("DashboardAuthGuard");
    expect(guard).toContain("InactivitySessionMonitor");
    expect(guard).toContain("canAccessModule");
    expect(readSource("src/app/page.tsx")).not.toContain("InactivitySessionMonitor");
    expect(readSource("src/app/login/page.tsx")).not.toContain("InactivitySessionMonitor");
    expect(readSource("src/app/auth/set-password/page.tsx")).not.toContain("InactivitySessionMonitor");
    expect(readSource("src/app/offline/page.tsx")).not.toContain("InactivitySessionMonitor");
    expect(readSource("src/components/auth/inactivity-session-monitor.tsx")).not.toContain("canAccessModule");
  });

  it("keeps manual sign-out calls unchanged", () => {
    expect(readSource("src/components/layout/sidebar.tsx")).toContain("await supabase.auth.signOut();");
    expect(readSource("src/components/auth/dashboard-auth-guard.tsx")).toContain("await supabase.auth.signOut();");
    expect(readSource("src/components/mobile/driver-mobile-jobs-dashboard.tsx")).toContain("await supabase.auth.signOut();");
    expect(readSource("src/components/mobile/driver-mobile-dashboard.tsx")).toContain("await supabase.auth.signOut();");
    expect(readSource("src/components/auth/inactivity-session-monitor.tsx")).toContain('signOut({ scope: "local" })');
  });

  it("covers Driver Mobile and Master Mobile through the dashboard layout", () => {
    expect(readSource("src/app/dashboard/layout.tsx")).toContain("<DashboardAuthGuard>");
    expect(readSource("src/app/dashboard/driver/page.tsx")).toContain("DriverMobileEntry");
    expect(readSource("src/app/dashboard/mobile/page.tsx")).toContain("SupervisorMobileDashboard");
    expect(LAST_ACTIVITY_STORAGE_KEY).toBe("trailerhub.auth.last-activity.v1");
  });
});
