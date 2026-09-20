/* @vitest-environment jsdom */

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SetPasswordPage from "@/app/auth/set-password/page";
import { PASSWORD_SETUP_PENDING_KEY } from "@/lib/auth/password-setup";

const { replaceMock, refreshMock, getSessionMock, getUserMock, updateUserMock, maybeSingleMock, authListeners } = vi.hoisted(() => ({
  replaceMock: vi.fn(),
  refreshMock: vi.fn(),
  getSessionMock: vi.fn(),
  getUserMock: vi.fn(),
  updateUserMock: vi.fn(),
  maybeSingleMock: vi.fn(),
  authListeners: [] as Array<(event: string, session: { access_token?: string } | null) => void>,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: replaceMock,
    refresh: refreshMock,
  }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: getSessionMock,
      getUser: getUserMock,
      updateUser: updateUserMock,
      onAuthStateChange: (callback: (event: string, session: { access_token?: string } | null) => void) => {
        authListeners.push(callback);
        return {
          data: {
            subscription: {
              unsubscribe: vi.fn(),
            },
          },
        };
      },
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: maybeSingleMock,
        }),
      }),
    }),
  },
}));

describe("SetPasswordPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authListeners.length = 0;
    window.sessionStorage.clear();
    window.history.replaceState({}, "", "/auth/set-password");
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockReturnValue({ matches: false }),
    });

    getSessionMock.mockResolvedValue({
      data: { session: null },
      error: null,
    });
    getUserMock.mockResolvedValue({
      data: { user: { id: "user-a" } },
      error: null,
    });
    maybeSingleMock.mockResolvedValue({
      data: { role_key: "operator", is_active: true },
      error: null,
    });
    updateUserMock.mockResolvedValue({ data: { user: { id: "user-a" } }, error: null });
  });

  afterEach(() => {
    cleanup();
  });

  it("lets a valid invite/recovery session reach password setup", async () => {
    window.history.replaceState({}, "", "/auth/set-password#type=recovery&access_token=test-token");
    window.sessionStorage.setItem(PASSWORD_SETUP_PENDING_KEY, String(Date.now()));
    getSessionMock.mockResolvedValue({
      data: { session: { access_token: "test-token" } },
      error: null,
    });

    render(<SetPasswordPage />);

    expect(await screen.findByRole("heading", { name: "Set your password" })).toBeInTheDocument();
    expect(screen.getByLabelText("New Password")).toBeInTheDocument();
    expect(screen.getByLabelText("Confirm Password")).toBeInTheDocument();
  });

  it("rejects mismatched passwords without calling Auth", async () => {
    window.history.replaceState({}, "", "/auth/set-password#type=invite&access_token=test-token");
    window.sessionStorage.setItem(PASSWORD_SETUP_PENDING_KEY, String(Date.now()));
    getSessionMock.mockResolvedValue({
      data: { session: { access_token: "test-token" } },
      error: null,
    });

    render(<SetPasswordPage />);
    await screen.findByRole("button", { name: "Set Password" });

    fireEvent.change(screen.getByLabelText("New Password"), { target: { value: "secret-password" } });
    fireEvent.change(screen.getByLabelText("Confirm Password"), { target: { value: "other-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Set Password" }));

    expect(await screen.findByText("Passwords do not match.")).toBeInTheDocument();
    expect(updateUserMock).not.toHaveBeenCalled();
  });

  it("rejects an empty or short password", async () => {
    window.history.replaceState({}, "", "/auth/set-password#type=recovery&access_token=test-token");
    window.sessionStorage.setItem(PASSWORD_SETUP_PENDING_KEY, String(Date.now()));
    getSessionMock.mockResolvedValue({
      data: { session: { access_token: "test-token" } },
      error: null,
    });

    render(<SetPasswordPage />);
    await screen.findByRole("button", { name: "Set Password" });

    fireEvent.change(screen.getByLabelText("New Password"), { target: { value: "short" } });
    fireEvent.change(screen.getByLabelText("Confirm Password"), { target: { value: "short" } });
    fireEvent.click(screen.getByRole("button", { name: "Set Password" }));

    expect(await screen.findByText("Password must be at least 8 characters.")).toBeInTheDocument();
    expect(updateUserMock).not.toHaveBeenCalled();
  });

  it("updates the password through Supabase Auth and shows success", async () => {
    window.history.replaceState({}, "", "/auth/set-password#type=recovery&access_token=test-token");
    window.sessionStorage.setItem(PASSWORD_SETUP_PENDING_KEY, String(Date.now()));
    getSessionMock.mockResolvedValue({
      data: { session: { access_token: "test-token" } },
      error: null,
    });

    render(<SetPasswordPage />);
    await screen.findByRole("button", { name: "Set Password" });

    fireEvent.change(screen.getByLabelText("New Password"), { target: { value: "secret-password" } });
    fireEvent.change(screen.getByLabelText("Confirm Password"), { target: { value: "secret-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Set Password" }));

    await waitFor(() => {
      expect(updateUserMock).toHaveBeenCalledWith({ password: "secret-password" });
    });
    expect(await screen.findByRole("heading", { name: "Password updated successfully" })).toBeInTheDocument();
    expect(screen.getByText("Password updated successfully.")).toBeInTheDocument();
    expect(window.sessionStorage.getItem(PASSWORD_SETUP_PENDING_KEY)).toBeNull();
  });

  it("handles an invalid or expired recovery session safely", async () => {
    window.history.replaceState({}, "", "/auth/set-password");

    render(<SetPasswordPage />);

    expect(await screen.findByText(/invalid or has expired/i)).toBeInTheDocument();
    expect(screen.queryByLabelText("New Password")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Go to Sign In" })).toBeInTheDocument();
    expect(updateUserMock).not.toHaveBeenCalled();
  });
});
