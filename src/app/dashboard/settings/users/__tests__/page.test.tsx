/* @vitest-environment jsdom */

import { fireEvent, render, screen, waitFor, cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SettingsUsersPage from "@/app/dashboard/settings/users/page";

vi.mock("@/components/auth/permission-guard", () => ({
  PermissionGuard: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/components/settings/settings-nav", () => ({
  SettingsNav: () => <div data-testid="settings-nav" />,
}));

vi.mock("@/lib/auth/use-current-user", () => ({
  useCurrentUser: () => ({
    roleKey: "administrator",
    isLoading: false,
    userId: "admin-a",
    email: "admin@example.com",
    fullName: "Admin One",
    isActive: true,
    loadError: null,
  }),
}));

const fetchRbacJsonMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/rbac/client-fetch", () => ({
  fetchRbacJson: fetchRbacJsonMock,
}));

const initialUsers = [
  {
    userId: "user-a",
    email: "driver@example.com",
    displayName: "Driver One",
    roleKey: null,
    isActive: null,
    lastSignInAt: "2026-08-12T00:00:00.000Z",
    driverLinked: false,
    status: "active",
    canResendInvite: false,
  },
];

const promotedUsers = [
  {
    userId: "user-a",
    email: "driver@example.com",
    displayName: "Driver One",
    roleKey: "driver",
    isActive: true,
    lastSignInAt: "2026-08-12T10:00:00.000Z",
    driverLinked: true,
    status: "active",
    canResendInvite: false,
  },
];

describe("SettingsUsersPage", () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.clearAllMocks();

    let getUsersCallCount = 0;
    fetchRbacJsonMock.mockImplementation(async (input: string, init?: RequestInit) => {
      if (input === "/api/settings/users" && (!init || init.method === undefined || init.method === "GET")) {
        getUsersCallCount += 1;
        return { users: getUsersCallCount > 1 ? promotedUsers : initialUsers };
      }

      if (input === "/api/settings/users" && init?.method === "PATCH") {
        return {
          user: promotedUsers[0],
          auditEvent: {
            userId: "user-a",
            previousRole: "operator",
            newRole: "driver",
            previousIsActive: true,
            newIsActive: true,
            changedBy: "admin-a",
            changedAt: "2026-08-12T10:00:00.000Z",
          },
        };
      }

      if (input === "/api/settings/users" && init?.method === "POST") {
        return {
          user: promotedUsers[0],
          auditEvent: { changedBy: "admin-a" },
          ok: true,
          emailSent: true,
        };
      }

      throw new Error(`Unexpected request: ${input}`);
    });
  });

  it("refreshes and shows a promoted driver role after assigning an unassigned user", async () => {
    render(<SettingsUsersPage />);

    expect((await screen.findByRole("combobox") as HTMLSelectElement).value).toBe("");

    fireEvent.change(screen.getByRole("combobox"), { target: { value: "driver" } });

    await waitFor(() => {
      expect(screen.queryByText("User role updated successfully.")).not.toBeNull();
    });

    await waitFor(() => {
      expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe("driver");
    });

    expect(fetchRbacJsonMock).toHaveBeenCalledWith("/api/settings/users");
    expect(fetchRbacJsonMock).toHaveBeenCalledWith(
      "/api/settings/users",
      expect.objectContaining({ method: "PATCH" }),
    );
  });

  it("allows explicit driver profile linking for existing Driver role assignments", async () => {
    fetchRbacJsonMock.mockImplementation(async (input: string, init?: RequestInit) => {
      if (input === "/api/settings/users" && (!init || init.method === undefined || init.method === "GET")) {
        return {
          users: [
            {
              userId: "user-driver",
              email: "driver@example.com",
              displayName: "Driver",
              roleKey: "driver",
              isActive: true,
              lastSignInAt: "2026-08-12T00:00:00.000Z",
              driverLinked: false,
              status: "active",
              canResendInvite: false,
            },
          ],
        };
      }

      if (input === "/api/settings/users" && init?.method === "PATCH") {
        return {
          user: {
            user_id: "user-driver",
            role_key: "driver",
            is_active: true,
          },
          auditEvent: {
            userId: "user-driver",
            previousRole: "driver",
            newRole: "driver",
            previousIsActive: true,
            newIsActive: true,
            changedBy: "admin-a",
            changedAt: "2026-08-12T10:00:00.000Z",
          },
        };
      }

      throw new Error(`Unexpected request: ${input}`);
    });

    render(<SettingsUsersPage />);

    const linkButton = await screen.findByRole("button", { name: "Link profile" });
    fireEvent.click(linkButton);

    await waitFor(() => {
      expect(screen.queryByText("Driver profile linked successfully.")).not.toBeNull();
    });

    expect(fetchRbacJsonMock).toHaveBeenCalledWith(
      "/api/settings/users",
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({
          userId: "user-driver",
          roleKey: "driver",
          linkDriverProfile: true,
        }),
      }),
    );
  });

  it("prefers full name over email and invites a user from the existing page", async () => {
    render(<SettingsUsersPage />);

    expect(await screen.findByRole("heading", { name: "Users & Access" })).toBeTruthy();
    expect(await screen.findByText("Driver One")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Invite User" }));
    fireEvent.change(screen.getByLabelText("Full Name *"), { target: { value: "New Operator" } });
    fireEvent.change(screen.getByLabelText("Email *"), { target: { value: "new.operator@example.com" } });
    fireEvent.change(screen.getByLabelText("Role *"), { target: { value: "operator" } });
    fireEvent.click(screen.getByRole("button", { name: "Send Invitation" }));

    await waitFor(() => {
      expect(screen.queryByText("Invitation sent. The user will receive an email to create their password.")).not.toBeNull();
    });

    expect(fetchRbacJsonMock).toHaveBeenCalledWith(
      "/api/settings/users",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          action: "invite",
          fullName: "New Operator",
          email: "new.operator@example.com",
          roleKey: "operator",
        }),
      }),
    );
  });

  it("edits full name through the existing user-management API", async () => {
    fetchRbacJsonMock.mockImplementation(async (input: string, init?: RequestInit) => {
      if (input === "/api/settings/users" && (!init || init.method === undefined || init.method === "GET")) {
        return { users: promotedUsers };
      }

      if (input === "/api/settings/users" && init?.method === "PATCH") {
        return { user: promotedUsers[0], auditEvent: { changedBy: "admin-a" } };
      }

      throw new Error(`Unexpected request: ${input}`);
    });

    render(<SettingsUsersPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Edit Full Name" }));
    fireEvent.change(screen.getByLabelText("Full Name *"), { target: { value: "Driver One Updated" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.queryByText("Full Name updated successfully.")).not.toBeNull();
    });

    expect(fetchRbacJsonMock).toHaveBeenCalledWith(
      "/api/settings/users",
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({
          userId: "user-a",
          roleKey: "driver",
          displayName: "Driver One Updated",
        }),
      }),
    );
  });

  it("confirms a password reset email without exposing a password", async () => {
    fetchRbacJsonMock.mockImplementation(async (input: string, init?: RequestInit) => {
      if (input === "/api/settings/users" && (!init || init.method === undefined || init.method === "GET")) {
        return { users: promotedUsers };
      }

      if (input === "/api/settings/users" && init?.method === "POST") {
        return { ok: true, emailSent: true, message: "Password reset email sent. The user will choose a new password." };
      }

      throw new Error(`Unexpected request: ${input}`);
    });

    render(<SettingsUsersPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Reset Password" }));
    fireEvent.click(screen.getByRole("button", { name: "Send reset email" }));

    await waitFor(() => {
      expect(
        screen.queryByText("Password reset email sent. The user will choose a new password. You will not see or set their password."),
      ).not.toBeNull();
    });

    expect(fetchRbacJsonMock).toHaveBeenCalledWith(
      "/api/settings/users",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          action: "reset_password",
          userId: "user-a",
        }),
      }),
    );
    expect(screen.queryByText(/hashed_token|action_link/i)).toBeNull();
  });

  it("shows derived invited status and resend invite for pending Auth invites", async () => {
    fetchRbacJsonMock.mockImplementation(async (input: string, init?: RequestInit) => {
      if (input === "/api/settings/users" && (!init || init.method === undefined || init.method === "GET")) {
        return {
          users: [
            {
              userId: "user-invited",
              email: "invited@example.com",
              displayName: "Invited User",
              roleKey: "operator",
              isActive: true,
              lastSignInAt: null,
              driverLinked: false,
              status: "invited",
              canResendInvite: true,
            },
          ],
        };
      }

      if (input === "/api/settings/users" && init?.method === "POST") {
        return { ok: true, emailSent: true };
      }

      throw new Error(`Unexpected request: ${input}`);
    });

    render(<SettingsUsersPage />);

    expect(await screen.findByText("Invited")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Resend Invite" }));

    await waitFor(() => {
      expect(screen.queryByText("Invitation email resent.")).not.toBeNull();
    });

    expect(fetchRbacJsonMock).toHaveBeenCalledWith(
      "/api/settings/users",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          action: "resend_invite",
          userId: "user-invited",
        }),
      }),
    );
  });
});
