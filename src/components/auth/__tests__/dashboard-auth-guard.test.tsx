// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardAuthGuard } from "@/components/auth/dashboard-auth-guard";

const useCurrentUserMock = vi.hoisted(() => vi.fn());
const canAccessModuleMock = vi.hoisted(() => vi.fn());

type AuthSession = {
  access_token?: string;
  user?: { id: string };
} | null;

type AuthCallback = (event: string, session: AuthSession) => void;

const { replaceMock, refreshMock, getSessionMock, onAuthStateChangeMock, signOutMock, pathnameState, authListeners, unsubscribeMock } = vi.hoisted(() => ({
  replaceMock: vi.fn(),
  refreshMock: vi.fn(),
  getSessionMock: vi.fn(),
  onAuthStateChangeMock: vi.fn(),
  signOutMock: vi.fn(),
  pathnameState: { value: "/dashboard/driver" },
  authListeners: [] as AuthCallback[],
  unsubscribeMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: replaceMock,
    refresh: refreshMock,
  }),
  usePathname: () => pathnameState.value,
}));

vi.mock("@/lib/auth/use-current-user", () => ({
  useCurrentUser: () => useCurrentUserMock(),
}));

vi.mock("@/lib/auth/permissions", () => ({
  canAccessModule: canAccessModuleMock,
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: getSessionMock,
      onAuthStateChange: onAuthStateChangeMock,
      signOut: signOutMock,
    },
  },
}));

const validSession = {
  access_token: "token",
  user: { id: "driver-user" },
};

const emitAuthEvent = (event: string, session: AuthSession) => {
  for (const listener of authListeners) {
    listener(event, session);
  }
};

const renderGuard = () =>
  render(
    <DashboardAuthGuard>
      <div>Driver Content</div>
    </DashboardAuthGuard>,
  );

describe("DashboardAuthGuard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authListeners.length = 0;
    pathnameState.value = "/dashboard/driver";
    window.localStorage.clear();
    window.sessionStorage.clear();

    useCurrentUserMock.mockReturnValue({
      userId: "driver-user",
      roleKey: "driver",
      loadError: null,
      isLoading: false,
      isActive: true,
    });

    canAccessModuleMock.mockReturnValue(true);

    getSessionMock.mockResolvedValue({
      data: {
        session: validSession,
      },
      error: null,
    });

    onAuthStateChangeMock.mockImplementation((callback: AuthCallback) => {
      authListeners.push(callback);
      return {
        data: {
          subscription: {
            unsubscribe: unsubscribeMock,
          },
        },
      };
    });

    signOutMock.mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
  });

  it("allows a correctly authorized driver to reach dashboard driver route", async () => {
    renderGuard();

    await waitFor(() => {
      expect(screen.getByText("Driver Content")).toBeInTheDocument();
    });

    expect(canAccessModuleMock).toHaveBeenCalledWith("driver", "driver_mobile");
  });

  it("renders access denied when route permission check fails on the role home", async () => {
    canAccessModuleMock.mockReturnValue(false);

    renderGuard();

    await waitFor(() => {
      expect(screen.getByText("Access denied")).toBeInTheDocument();
    });

    expect(screen.queryByText("Driver Content")).not.toBeInTheDocument();
    expect(replaceMock).not.toHaveBeenCalledWith("/dashboard/driver");
  });

  it("redirects a Driver off Master Mobile onto Driver Mobile instead of Access Denied", async () => {
    pathnameState.value = "/dashboard/mobile";
    canAccessModuleMock.mockImplementation((roleKey: string, moduleKey: string) => roleKey === "driver" && moduleKey === "driver_mobile");

    render(
      <DashboardAuthGuard>
        <div>Master Mobile</div>
      </DashboardAuthGuard>,
    );

    await waitFor(() => {
      expect(screen.getByText("Opening your workspace")).toBeInTheDocument();
    });

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith("/dashboard/driver");
    });

    expect(screen.queryByText("Access denied")).not.toBeInTheDocument();
    expect(screen.queryByText("Master Mobile")).not.toBeInTheDocument();
  });

  it("keeps sign out visible in denied state and signs out to login", async () => {
    canAccessModuleMock.mockReturnValue(false);

    renderGuard();

    const signOutButton = await screen.findByRole("button", { name: "Sign Out" });
    fireEvent.click(signOutButton);

    await waitFor(() => {
      expect(signOutMock).toHaveBeenCalledTimes(1);
      expect(signOutMock).toHaveBeenCalledWith();
      expect(replaceMock).toHaveBeenCalledWith("/login");
      expect(refreshMock).toHaveBeenCalledTimes(1);
    });
  });

  it("keeps Master Mobile content available through the shared inactivity guard", async () => {
    pathnameState.value = "/dashboard/mobile";
    useCurrentUserMock.mockReturnValue({
      userId: "ops-user",
      roleKey: "supervisor",
      loadError: null,
      isLoading: false,
      isActive: true,
    });

    render(
      <DashboardAuthGuard>
        <div>Master Mobile Content</div>
      </DashboardAuthGuard>,
    );

    expect(await screen.findByText("Master Mobile Content")).toBeInTheDocument();
    expect(signOutMock).not.toHaveBeenCalled();
  });

  it("redirects an inactivity sign-out to the inactivity login reason", async () => {
    pathnameState.value = "/dashboard";
    useCurrentUserMock.mockReturnValue({
      userId: "ops-user",
      roleKey: "administrator",
      loadError: null,
      isLoading: false,
      isActive: true,
    });
    window.sessionStorage.setItem("trailerhub.auth.inactivity-logout", "1");

    render(
      <DashboardAuthGuard>
        <div>Dashboard Content</div>
      </DashboardAuthGuard>,
    );

    await screen.findByText("Dashboard Content");

    await act(async () => {
      emitAuthEvent("SIGNED_OUT", null);
    });

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith("/login?reason=inactivity");
    });
    expect(replaceMock).not.toHaveBeenCalledWith("/login?returnTo=%2Fdashboard");
  });

  it("lets the guard own the redirect when signOut emits SIGNED_OUT before it resolves", async () => {
    pathnameState.value = "/dashboard";
    useCurrentUserMock.mockReturnValue({
      userId: "ops-user",
      roleKey: "administrator",
      loadError: null,
      isLoading: false,
      isActive: true,
    });
    window.localStorage.setItem("trailerhub.auth.last-activity.v1", String(Date.now() - 10 * 60 * 1000));

    let resolveSignOut: ((value: { error: null }) => void) | undefined;
    signOutMock.mockImplementation(() => new Promise((resolve) => {
      emitAuthEvent("SIGNED_OUT", null);
      resolveSignOut = resolve;
    }));

    render(
      <DashboardAuthGuard>
        <div>Dashboard Content</div>
      </DashboardAuthGuard>,
    );

    expect(await screen.findByText("Dashboard Content")).toBeInTheDocument();

    await waitFor(() => {
      expect(signOutMock).toHaveBeenCalledTimes(1);
      expect(signOutMock).toHaveBeenCalledWith({ scope: "local" });
      expect(replaceMock).toHaveBeenCalledTimes(1);
      expect(replaceMock).toHaveBeenCalledWith("/login?reason=inactivity");
    });
    expect(refreshMock).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem("trailerhub.auth.inactivity-logout")).toBeNull();

    await act(async () => {
      resolveSignOut?.({ error: null });
    });

    expect(replaceMock).toHaveBeenCalledTimes(1);
    expect(refreshMock).not.toHaveBeenCalled();
    expect(screen.getByText("Dashboard Content")).toBeInTheDocument();
  });

  it("does not redirect when getSession and INITIAL_SESSION both have a valid session", async () => {
    renderGuard();

    await waitFor(() => {
      expect(screen.getByText("Driver Content")).toBeInTheDocument();
    });

    await act(async () => {
      emitAuthEvent("INITIAL_SESSION", validSession);
      emitAuthEvent("SIGNED_IN", validSession);
      emitAuthEvent("TOKEN_REFRESHED", validSession);
    });

    expect(replaceMock).not.toHaveBeenCalled();
  });

  it("does not redirect when INITIAL_SESSION is null before getSession restores a valid session", async () => {
    let resolveSession: ((value: { data: { session: typeof validSession }; error: null }) => void) | undefined;
    getSessionMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSession = resolve;
        }),
    );

    renderGuard();

    await waitFor(() => {
      expect(authListeners.length).toBe(1);
    });

    await act(async () => {
      emitAuthEvent("INITIAL_SESSION", null);
    });

    expect(replaceMock).not.toHaveBeenCalled();
    expect(screen.getByText("Checking Session")).toBeInTheDocument();

    await act(async () => {
      resolveSession?.({
        data: { session: validSession },
        error: null,
      });
    });

    await waitFor(() => {
      expect(screen.getByText("Driver Content")).toBeInTheDocument();
    });

    expect(replaceMock).not.toHaveBeenCalled();
  });

  it("redirects to login on SIGNED_OUT", async () => {
    pathnameState.value = "/dashboard";
    useCurrentUserMock.mockReturnValue({
      userId: "ops-user",
      roleKey: "administrator",
      loadError: null,
      isLoading: false,
    });

    render(
      <DashboardAuthGuard>
        <div>Dashboard Content</div>
      </DashboardAuthGuard>,
    );

    await waitFor(() => {
      expect(screen.getByText("Dashboard Content")).toBeInTheDocument();
    });

    await act(async () => {
      emitAuthEvent("SIGNED_OUT", null);
    });

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith("/login?returnTo=%2Fdashboard");
    });
  });

  it("redirects to login when initial getSession resolves with no session", async () => {
    pathnameState.value = "/dashboard";
    getSessionMock.mockResolvedValue({
      data: { session: null },
      error: null,
    });

    render(
      <DashboardAuthGuard>
        <div>Dashboard Content</div>
      </DashboardAuthGuard>,
    );

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith("/login?returnTo=%2Fdashboard");
    });
  });

  it("redirects to login when getSession fails or times out", async () => {
    pathnameState.value = "/dashboard";
    getSessionMock.mockRejectedValue(new Error("Supabase auth.getSession timed out."));

    render(
      <DashboardAuthGuard>
        <div>Dashboard Content</div>
      </DashboardAuthGuard>,
    );

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith("/login?returnTo=%2Fdashboard");
    });
  });

  it("does not resubscribe to auth state when the dashboard pathname changes", async () => {
    pathnameState.value = "/dashboard";
    useCurrentUserMock.mockReturnValue({
      userId: "ops-user",
      roleKey: "administrator",
      loadError: null,
      isLoading: false,
    });

    const view = render(
      <DashboardAuthGuard>
        <div>Dashboard Content</div>
      </DashboardAuthGuard>,
    );

    await waitFor(() => {
      expect(screen.getByText("Dashboard Content")).toBeInTheDocument();
    });

    expect(onAuthStateChangeMock).toHaveBeenCalledTimes(1);

    pathnameState.value = "/dashboard/reports/operational-summary";
    view.rerender(
      <DashboardAuthGuard>
        <div>Dashboard Content</div>
      </DashboardAuthGuard>,
    );

    await waitFor(() => {
      expect(screen.getByText("Dashboard Content")).toBeInTheDocument();
    });

    expect(onAuthStateChangeMock).toHaveBeenCalledTimes(1);
    expect(unsubscribeMock).not.toHaveBeenCalled();
  });

  it("uses the latest pathname in returnTo when SIGNED_OUT fires after navigation", async () => {
    pathnameState.value = "/dashboard";
    useCurrentUserMock.mockReturnValue({
      userId: "ops-user",
      roleKey: "administrator",
      loadError: null,
      isLoading: false,
    });

    const view = render(
      <DashboardAuthGuard>
        <div>Dashboard Content</div>
      </DashboardAuthGuard>,
    );

    await waitFor(() => {
      expect(screen.getByText("Dashboard Content")).toBeInTheDocument();
    });

    pathnameState.value = "/dashboard/reports/operational-summary";
    view.rerender(
      <DashboardAuthGuard>
        <div>Dashboard Content</div>
      </DashboardAuthGuard>,
    );

    await act(async () => {
      emitAuthEvent("SIGNED_OUT", null);
    });

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith("/login?returnTo=%2Fdashboard%2Freports%2Foperational-summary");
    });
  });

  it("unsubscribes the auth listener exactly once on unmount", async () => {
    const view = renderGuard();

    await waitFor(() => {
      expect(onAuthStateChangeMock).toHaveBeenCalledTimes(1);
    });

    view.unmount();

    expect(unsubscribeMock).toHaveBeenCalledTimes(1);
  });

  it("blocks an authenticated inactive user from the dashboard and offers sign out", async () => {
    useCurrentUserMock.mockReturnValue({
      userId: "driver-user",
      roleKey: "driver",
      loadError: null,
      isLoading: false,
      isActive: false,
    });

    renderGuard();

    await waitFor(() => {
      expect(screen.getByText("Access disabled")).toBeInTheDocument();
    });

    expect(screen.queryByText("Driver Content")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));

    await waitFor(() => {
      expect(signOutMock).toHaveBeenCalledTimes(1);
      expect(replaceMock).toHaveBeenCalledWith("/login");
    });
  });
});
