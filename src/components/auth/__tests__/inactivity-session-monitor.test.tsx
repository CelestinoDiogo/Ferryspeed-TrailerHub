// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InactivitySessionMonitor } from "@/components/auth/inactivity-session-monitor";
import {
  INACTIVITY_LOGOUT_MS,
  INACTIVITY_WARNING_MS,
  LAST_ACTIVITY_STORAGE_KEY,
} from "@/lib/auth/inactivity-session";

const { replaceMock, refreshMock, signOutMock } = vi.hoisted(() => ({
  replaceMock: vi.fn(),
  refreshMock: vi.fn(),
  signOutMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: replaceMock,
    refresh: refreshMock,
  }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      signOut: signOutMock,
    },
  },
}));

const capturedActivity = new Map<string, EventListener>();

const emitToActivityListener = (type: string, isTrusted: boolean) => {
  const listener = capturedActivity.get(type) ?? capturedActivity.get("pointerdown");
  if (!listener) {
    throw new Error("Activity listener was not registered.");
  }

  listener({ type, isTrusted } as Event);
};

const renderMonitor = () =>
  render(
    <InactivitySessionMonitor>
      <div>Operational content</div>
    </InactivitySessionMonitor>,
  );

describe("InactivitySessionMonitor", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedActivity.clear();
    window.localStorage.clear();
    window.sessionStorage.clear();
    signOutMock.mockResolvedValue({ error: null });
    const originalAddEventListener = window.addEventListener.bind(window);
    vi.spyOn(window, "addEventListener").mockImplementation((type, listener, options) => {
      if (options === true && typeof listener === "function") {
        capturedActivity.set(String(type), listener as EventListener);
      }
      originalAddEventListener(type, listener as EventListener, options);
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("resets activity on trusted pointerdown and keydown", async () => {
    const stale = Date.now() - 2 * 60 * 1000;
    window.localStorage.setItem(LAST_ACTIVITY_STORAGE_KEY, String(stale));

    renderMonitor();

    expect(await screen.findByText("Operational content")).toBeInTheDocument();

    emitToActivityListener("pointerdown", true);
    const afterPointer = Number(window.localStorage.getItem(LAST_ACTIVITY_STORAGE_KEY));
    expect(afterPointer).toBeGreaterThan(stale);

    window.localStorage.setItem(LAST_ACTIVITY_STORAGE_KEY, String(stale));
    emitToActivityListener("keydown", true);
    const afterKey = Number(window.localStorage.getItem(LAST_ACTIVITY_STORAGE_KEY));
    expect(afterKey).toBeGreaterThan(stale);
  });

  it("ignores untrusted pointer and keyboard events", async () => {
    const stale = Date.now() - 2 * 60 * 1000;
    window.localStorage.setItem(LAST_ACTIVITY_STORAGE_KEY, String(stale));
    renderMonitor();
    expect(await screen.findByText("Operational content")).toBeInTheDocument();

    window.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    window.dispatchEvent(new Event("keydown", { bubbles: true }));

    expect(window.localStorage.getItem(LAST_ACTIVITY_STORAGE_KEY)).toBe(String(stale));
  });

  it("ignores wheel, scroll, and mousemove even when trusted", async () => {
    const stale = Date.now() - 2 * 60 * 1000;
    window.localStorage.setItem(LAST_ACTIVITY_STORAGE_KEY, String(stale));
    renderMonitor();
    expect(await screen.findByText("Operational content")).toBeInTheDocument();

    emitToActivityListener("wheel", true);
    emitToActivityListener("scroll", true);
    emitToActivityListener("mousemove", true);

    expect(window.localStorage.getItem(LAST_ACTIVITY_STORAGE_KEY)).toBe(String(stale));
    expect(signOutMock).not.toHaveBeenCalled();
  });

  it("does not reset activity for background auth refresh events", async () => {
    const stale = Date.now() - 2 * 60 * 1000;
    window.localStorage.setItem(LAST_ACTIVITY_STORAGE_KEY, String(stale));
    renderMonitor();
    expect(await screen.findByText("Operational content")).toBeInTheDocument();

    emitToActivityListener("TOKEN_REFRESHED", true);
    window.dispatchEvent(new Event("online"));

    expect(window.localStorage.getItem(LAST_ACTIVITY_STORAGE_KEY)).toBe(String(stale));
  });

  it("shows the warning at 9 minutes and keeps the operational screen available", async () => {
    window.localStorage.setItem(LAST_ACTIVITY_STORAGE_KEY, String(Date.now() - INACTIVITY_WARNING_MS));
    renderMonitor();

    expect(await screen.findByRole("dialog")).toHaveTextContent(
      "Your session will expire in 1 minute due to inactivity.",
    );
    expect(screen.getByRole("button", { name: "Stay signed in" })).toBeInTheDocument();
    expect(screen.getByText("Operational content")).toBeInTheDocument();
    expect(signOutMock).not.toHaveBeenCalled();
  });

  it("resets the timer and closes the warning from Stay signed in", async () => {
    const stale = Date.now() - INACTIVITY_WARNING_MS;
    window.localStorage.setItem(LAST_ACTIVITY_STORAGE_KEY, String(stale));
    renderMonitor();

    fireEvent.click(await screen.findByRole("button", { name: "Stay signed in" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(Number(window.localStorage.getItem(LAST_ACTIVITY_STORAGE_KEY))).toBeGreaterThan(stale);
    expect(signOutMock).not.toHaveBeenCalled();
  });

  it("closes the warning after trusted activity", async () => {
    const stale = Date.now() - INACTIVITY_WARNING_MS;
    window.localStorage.setItem(LAST_ACTIVITY_STORAGE_KEY, String(stale));
    renderMonitor();
    expect(await screen.findByRole("dialog")).toBeInTheDocument();

    emitToActivityListener("pointerdown", true);

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(Number(window.localStorage.getItem(LAST_ACTIVITY_STORAGE_KEY))).toBeGreaterThan(stale);
  });

  it("starts local sign-out at 10 minutes without navigating itself", async () => {
    window.localStorage.setItem(LAST_ACTIVITY_STORAGE_KEY, String(Date.now() - INACTIVITY_LOGOUT_MS));
    renderMonitor();

    expect(await screen.findByText("Operational content")).toBeInTheDocument();
    await waitFor(() => {
      expect(signOutMock).toHaveBeenCalledWith({ scope: "local" });
    });
    expect(window.sessionStorage.getItem("trailerhub.auth.inactivity-logout")).toBe("1");
    expect(window.localStorage.getItem(LAST_ACTIVITY_STORAGE_KEY)).toBeNull();
    expect(replaceMock).not.toHaveBeenCalled();
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it("uses a hard navigation when signOut throws before SIGNED_OUT", async () => {
    const assign = vi.fn();
    const locationSpy = vi.spyOn(window, "location", "get").mockReturnValue({
      ...window.location,
      assign,
    } as Location);
    signOutMock.mockRejectedValue(new Error("network down"));
    window.localStorage.setItem(LAST_ACTIVITY_STORAGE_KEY, String(Date.now() - INACTIVITY_LOGOUT_MS));
    renderMonitor();

    expect(await screen.findByText("Operational content")).toBeInTheDocument();
    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith("/login?reason=inactivity");
    });
    expect(replaceMock).not.toHaveBeenCalled();
    expect(refreshMock).not.toHaveBeenCalled();
    locationSpy.mockRestore();
  });

  it("expires a visible session when Date.now jumps forward", async () => {
    const start = 1_700_000_000_000;
    vi.useFakeTimers();
    vi.setSystemTime(start);
    window.localStorage.setItem(LAST_ACTIVITY_STORAGE_KEY, String(start));

    renderMonitor();

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByText("Operational content")).toBeInTheDocument();

    await act(async () => {
      vi.setSystemTime(start + 11 * 60 * 60 * 1000);
      window.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
    });

    expect(signOutMock).toHaveBeenCalledWith({ scope: "local" });
    expect(replaceMock).not.toHaveBeenCalled();
    expect(refreshMock).not.toHaveBeenCalled();
    expect(screen.getByText("Operational content")).toBeInTheDocument();
  });

  it("rechecks visibility, pageshow, and focus without resetting the timestamp", async () => {
    const stale = Date.now() - 60_000;
    window.localStorage.setItem(LAST_ACTIVITY_STORAGE_KEY, String(stale));
    renderMonitor();
    expect(await screen.findByText("Operational content")).toBeInTheDocument();

    window.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("pageshow"));
    window.dispatchEvent(new Event("focus"));

    expect(window.localStorage.getItem(LAST_ACTIVITY_STORAGE_KEY)).toBe(String(stale));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(signOutMock).not.toHaveBeenCalled();
  });

  it("continues a reopened session when the persisted timestamp is under 10 minutes", async () => {
    const stale = Date.now() - 5 * 60 * 1000;
    window.localStorage.setItem(LAST_ACTIVITY_STORAGE_KEY, String(stale));
    renderMonitor();

    expect(await screen.findByText("Operational content")).toBeInTheDocument();
    expect(window.localStorage.getItem(LAST_ACTIVITY_STORAGE_KEY)).toBe(String(stale));
    expect(signOutMock).not.toHaveBeenCalled();
  });

  it("initializes a missing timestamp without logging out", async () => {
    const before = Date.now();
    renderMonitor();

    expect(await screen.findByText("Operational content")).toBeInTheDocument();
    const stored = Number(window.localStorage.getItem(LAST_ACTIVITY_STORAGE_KEY));
    expect(stored).toBeGreaterThanOrEqual(before);
    expect(stored).toBeLessThanOrEqual(Date.now());
    expect(signOutMock).not.toHaveBeenCalled();
  });

  it("initializes a future timestamp to now without logging out", async () => {
    window.localStorage.setItem(LAST_ACTIVITY_STORAGE_KEY, String(Date.now() + 60 * 60 * 1000));
    const before = Date.now();
    renderMonitor();

    expect(await screen.findByText("Operational content")).toBeInTheDocument();
    const stored = Number(window.localStorage.getItem(LAST_ACTIVITY_STORAGE_KEY));
    expect(stored).toBeGreaterThanOrEqual(before);
    expect(stored).toBeLessThanOrEqual(Date.now());
    expect(signOutMock).not.toHaveBeenCalled();
  });

  it("applies a newer timestamp from another tab and closes the warning", async () => {
    const stale = Date.now() - INACTIVITY_WARNING_MS;
    window.localStorage.setItem(LAST_ACTIVITY_STORAGE_KEY, String(stale));
    renderMonitor();
    expect(await screen.findByRole("dialog")).toBeInTheDocument();

    const next = Date.now();
    window.localStorage.setItem(LAST_ACTIVITY_STORAGE_KEY, String(next));
    window.dispatchEvent(new StorageEvent("storage", { key: LAST_ACTIVITY_STORAGE_KEY, newValue: String(next) }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(window.localStorage.getItem(LAST_ACTIVITY_STORAGE_KEY)).toBe(String(next));
    expect(signOutMock).not.toHaveBeenCalled();
  });
});
