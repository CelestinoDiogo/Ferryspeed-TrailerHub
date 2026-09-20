import { beforeEach, describe, expect, it, vi } from "vitest";

const getRouteBearerTokenMock = vi.fn();
const createAuthenticatedRouteSupabaseClientMock = vi.fn();
const requireAuthenticatedRouteUserMock = vi.fn();
const bootstrapCurrentUserRoleMock = vi.fn();
const requireRbacPermissionMock = vi.fn();
const listUsersWithRolesMock = vi.fn();
const updateUserRoleMock = vi.fn();
const inviteUserMock = vi.fn();
const sendUserPasswordResetMock = vi.fn();
const resendUserInviteMock = vi.fn();

class SupabaseRouteAuthError extends Error {
  status: number;

  constructor(message: string, status = 401) {
    super(message);
    this.status = status;
  }
}

class RbacPermissionError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 403, code = "RBAC_PERMISSION_DENIED") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

vi.mock("@/lib/supabase-route-client", () => ({
  SupabaseRouteAuthError,
  getRouteBearerToken: getRouteBearerTokenMock,
  createAuthenticatedRouteSupabaseClient: createAuthenticatedRouteSupabaseClientMock,
  requireAuthenticatedRouteUser: requireAuthenticatedRouteUserMock,
}));

vi.mock("@/lib/rbac/route", () => ({
  RbacPermissionError,
  bootstrapCurrentUserRole: bootstrapCurrentUserRoleMock,
  requireRbacPermission: requireRbacPermissionMock,
}));

vi.mock("@/lib/rbac/service", () => ({
  listUsersWithRoles: listUsersWithRolesMock,
  updateUserRole: updateUserRoleMock,
  inviteUser: inviteUserMock,
  sendUserPasswordReset: sendUserPasswordResetMock,
  resendUserInvite: resendUserInviteMock,
}));

const importRoute = async () => import("@/app/api/settings/users/route");

const makeRequest = (method: "GET" | "PATCH" | "POST", body?: unknown) =>
  new Request("http://localhost/api/settings/users", {
    method,
    headers: {
      Authorization: "Bearer test-token",
      Origin: "http://localhost:3000",
      ...(method === "GET" ? {} : { "Content-Type": "application/json" }),
    },
    body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
  });

describe("/api/settings/users", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    getRouteBearerTokenMock.mockReturnValue("test-token");
    createAuthenticatedRouteSupabaseClientMock.mockReturnValue({});
    requireAuthenticatedRouteUserMock.mockResolvedValue({
      id: "11111111-1111-4111-8111-111111111111",
      email: "admin@example.com",
      user_metadata: { full_name: "Admin One" },
    });
    bootstrapCurrentUserRoleMock.mockResolvedValue(undefined);
    requireRbacPermissionMock.mockResolvedValue(undefined);
    listUsersWithRolesMock.mockResolvedValue([
      {
        userId: "22222222-2222-4222-8222-222222222222",
        email: "driver@example.com",
        displayName: "Driver One",
        roleKey: "driver",
        isActive: true,
        lastSignInAt: "2026-08-12T10:00:00.000Z",
        driverLinked: true,
        status: "active",
        canResendInvite: false,
      },
    ]);
    updateUserRoleMock.mockResolvedValue({
      user: {
        user_id: "22222222-2222-4222-8222-222222222222",
        email: "driver@example.com",
        display_name: "Driver One",
        role_key: "driver",
        is_active: true,
        created_at: "2026-08-12T10:00:00.000Z",
        updated_at: "2026-08-12T10:00:00.000Z",
      },
      auditEvent: {
        userId: "22222222-2222-4222-8222-222222222222",
        previousRole: "operator",
        newRole: "driver",
        previousIsActive: true,
        newIsActive: true,
        changedBy: "11111111-1111-4111-8111-111111111111",
        changedAt: "2026-08-12T10:00:00.000Z",
      },
    });
    inviteUserMock.mockResolvedValue({
      user: {
        user_id: "33333333-3333-4333-8333-333333333333",
        email: "new.user@example.com",
        display_name: "New User",
        role_key: "operator",
        is_active: true,
      },
      auditEvent: {
        userId: "33333333-3333-4333-8333-333333333333",
        previousRole: "operator",
        newRole: "operator",
        previousIsActive: false,
        newIsActive: true,
        changedBy: "11111111-1111-4111-8111-111111111111",
        changedAt: "2026-08-12T10:00:00.000Z",
      },
    });
    sendUserPasswordResetMock.mockResolvedValue({ ok: true, emailSent: true });
    resendUserInviteMock.mockResolvedValue({ ok: true, emailSent: true });
  });

  it("rejects unauthenticated role promotion requests", async () => {
    getRouteBearerTokenMock.mockImplementationOnce(() => {
      throw new SupabaseRouteAuthError("Missing Authorization header.", 401);
    });

    const { PATCH } = await importRoute();
    const response = await PATCH(makeRequest("PATCH", { userId: "22222222-2222-4222-8222-222222222222", roleKey: "driver" }));

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "Missing Authorization header.", code: "UNAUTHENTICATED" });
  });

  it("rejects unauthenticated list requests", async () => {
    getRouteBearerTokenMock.mockImplementationOnce(() => {
      throw new SupabaseRouteAuthError("Missing Authorization header.", 401);
    });

    const { GET } = await importRoute();
    const response = await GET(makeRequest("GET"));

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "Missing Authorization header.", code: "UNAUTHENTICATED" });
  });

  it("rejects non-admin list requests", async () => {
    requireRbacPermissionMock.mockImplementationOnce(() => {
      throw new RbacPermissionError("You do not have permission to perform this action.", 403);
    });

    const { GET } = await importRoute();
    const response = await GET(makeRequest("GET"));

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: "You do not have permission to perform this action.", code: "RBAC_PERMISSION_DENIED" });
  });

  it("returns structured inactive-profile response", async () => {
    requireRbacPermissionMock.mockImplementationOnce(() => {
      throw new RbacPermissionError("Your application profile is inactive.", 403, "RBAC_PROFILE_INACTIVE");
    });

    const { GET } = await importRoute();
    const response = await GET(makeRequest("GET"));

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: "Your application profile is inactive.", code: "RBAC_PROFILE_INACTIVE" });
  });

  it("returns merged users list for authorized callers", async () => {
    const { GET } = await importRoute();
    const response = await GET(makeRequest("GET"));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      users: [
        {
          userId: "22222222-2222-4222-8222-222222222222",
          email: "driver@example.com",
          displayName: "Driver One",
          roleKey: "driver",
          isActive: true,
          lastSignInAt: "2026-08-12T10:00:00.000Z",
          driverLinked: true,
          status: "active",
          canResendInvite: false,
        },
      ],
    });
    expect(listUsersWithRolesMock).toHaveBeenCalledWith({});
  });

  it("rejects non-admin callers", async () => {
    requireRbacPermissionMock.mockImplementationOnce(() => {
      throw new RbacPermissionError("You do not have permission to perform this action.", 403);
    });

    const { PATCH } = await importRoute();
    const response = await PATCH(makeRequest("PATCH", { userId: "22222222-2222-4222-8222-222222222222", roleKey: "driver" }));

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: "You do not have permission to perform this action.", code: "RBAC_PERMISSION_DENIED" });
  });

  it("strips spoofed identity fields from the incoming payload", async () => {
    const { PATCH } = await importRoute();
    const response = await PATCH(
      makeRequest("PATCH", {
        userId: "22222222-2222-4222-8222-222222222222",
        roleKey: "driver",
        email: "spoof@example.com",
        changedBy: "00000000-0000-4000-8000-000000000000",
        displayName: "Spoofed Name",
      }),
    );

    expect(response.status).toBe(200);
    expect(updateUserRoleMock).toHaveBeenCalledWith(
      {},
      {
        userId: "22222222-2222-4222-8222-222222222222",
        roleKey: "driver",
        displayName: "Spoofed Name",
        changedBy: "11111111-1111-4111-8111-111111111111",
      },
    );
  });

  it("returns the updated role payload after successful promotion", async () => {
    const { PATCH } = await importRoute();
    const response = await PATCH(makeRequest("PATCH", { userId: "22222222-2222-4222-8222-222222222222", roleKey: "driver" }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      user: { user_id: "22222222-2222-4222-8222-222222222222", role_key: "driver" },
      auditEvent: { newRole: "driver" },
    });
  });

  it("passes explicit driver-link requests through the validated payload", async () => {
    const { PATCH } = await importRoute();
    const response = await PATCH(
      makeRequest("PATCH", {
        userId: "22222222-2222-4222-8222-222222222222",
        roleKey: "administrator",
        linkDriverProfile: true,
      }),
    );

    expect(response.status).toBe(200);
    expect(updateUserRoleMock).toHaveBeenCalledWith(
      {},
      {
        userId: "22222222-2222-4222-8222-222222222222",
        roleKey: "administrator",
        linkDriverProfile: true,
        changedBy: "11111111-1111-4111-8111-111111111111",
      },
    );
  });

  it("surfaces provisioning failures as clear API errors", async () => {
    updateUserRoleMock.mockRejectedValueOnce(new Error("Unable to provision driver profile."));

    const { PATCH } = await importRoute();
    const response = await PATCH(makeRequest("PATCH", { userId: "22222222-2222-4222-8222-222222222222", roleKey: "driver" }));

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: "Unable to provision driver profile." });
  });

  it("rejects unauthenticated invite requests", async () => {
    getRouteBearerTokenMock.mockImplementationOnce(() => {
      throw new SupabaseRouteAuthError("Missing Authorization header.", 401);
    });

    const { POST } = await importRoute();
    const response = await POST(
      makeRequest("POST", { action: "invite", fullName: "New User", email: "new.user@example.com", roleKey: "operator" }),
    );

    expect(response.status).toBe(401);
    expect(inviteUserMock).not.toHaveBeenCalled();
  });

  it.each(["supervisor", "operator", "driver"] as const)("rejects %s callers from managing users", async () => {
    requireRbacPermissionMock.mockImplementationOnce(() => {
      throw new RbacPermissionError("You do not have permission to perform this action.", 403);
    });

    const { POST } = await importRoute();
    const response = await POST(
      makeRequest("POST", { action: "invite", fullName: "New User", email: "new.user@example.com", roleKey: "operator" }),
    );

    expect(response.status).toBe(403);
    expect(inviteUserMock).not.toHaveBeenCalled();
  });

  it("invites a user for an administrator and keeps changed_by as the caller UUID", async () => {
    const { POST } = await importRoute();
    const response = await POST(
      makeRequest("POST", { action: "invite", fullName: "New User", email: "new.user@example.com", roleKey: "operator" }),
    );

    expect(response.status).toBe(200);
    expect(inviteUserMock).toHaveBeenCalledWith(
      {},
      {
        fullName: "New User",
        email: "new.user@example.com",
        roleKey: "operator",
        changedBy: "11111111-1111-4111-8111-111111111111",
        redirectTo: "http://localhost:3000/auth/set-password",
      },
    );
    await expect(response.json()).resolves.toMatchObject({
      user: { display_name: "New User", role_key: "operator" },
      auditEvent: { changedBy: "11111111-1111-4111-8111-111111111111" },
    });
  });

  it("requires a full name when inviting", async () => {
    const { POST } = await importRoute();
    const response = await POST(makeRequest("POST", { action: "invite", fullName: "  ", email: "new.user@example.com", roleKey: "operator" }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "Full Name is required." });
    expect(inviteUserMock).not.toHaveBeenCalled();
  });

  it("validates invite email server-side", async () => {
    const { POST } = await importRoute();
    const response = await POST(makeRequest("POST", { action: "invite", fullName: "New User", email: "not-an-email", roleKey: "operator" }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "A valid email is required." });
    expect(inviteUserMock).not.toHaveBeenCalled();
  });

  it("rejects unknown invite roles server-side", async () => {
    const { POST } = await importRoute();
    const response = await POST(
      makeRequest("POST", { action: "invite", fullName: "New User", email: "new.user@example.com", roleKey: "read_only" }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "A valid role is required." });
    expect(inviteUserMock).not.toHaveBeenCalled();
  });

  it("updates full name through the existing user-management payload", async () => {
    const { PATCH } = await importRoute();
    const response = await PATCH(
      makeRequest("PATCH", {
        userId: "22222222-2222-4222-8222-222222222222",
        roleKey: "driver",
        displayName: "Driver One Updated",
      }),
    );

    expect(response.status).toBe(200);
    expect(updateUserRoleMock).toHaveBeenCalledWith(
      {},
      {
        userId: "22222222-2222-4222-8222-222222222222",
        roleKey: "driver",
        displayName: "Driver One Updated",
        changedBy: "11111111-1111-4111-8111-111111111111",
      },
    );
  });

  it("sends a password reset without returning a password or token", async () => {
    const { POST } = await importRoute();
    const response = await POST(
      makeRequest("POST", { action: "reset_password", userId: "22222222-2222-4222-8222-222222222222" }),
    );

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload).toEqual({
      ok: true,
      emailSent: true,
      message: "Password reset email sent. The user will choose a new password.",
    });
    expect(payload).not.toHaveProperty("password");
    expect(payload).not.toHaveProperty("hashed_token");
    expect(payload).not.toHaveProperty("action_link");
    expect(sendUserPasswordResetMock).toHaveBeenCalledWith("22222222-2222-4222-8222-222222222222", "http://localhost:3000/auth/set-password");
  });

  it("resends an invite for eligible users only after server validation", async () => {
    const { POST } = await importRoute();
    const response = await POST(
      makeRequest("POST", { action: "resend_invite", userId: "22222222-2222-4222-8222-222222222222" }),
    );

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload).toEqual({
      ok: true,
      emailSent: true,
      message: "Invitation email resent.",
    });
    expect(payload).not.toHaveProperty("action_link");
    expect(payload).not.toHaveProperty("hashed_token");
    expect(payload).not.toHaveProperty("email_otp");
    expect(payload).not.toHaveProperty("password");
    expect(payload).not.toHaveProperty("token");
    expect(resendUserInviteMock).toHaveBeenCalledWith(
      {},
      { userId: "22222222-2222-4222-8222-222222222222", redirectTo: "http://localhost:3000/auth/set-password" },
    );
  });

  it("rejects password reset from a supervisor", async () => {
    requireRbacPermissionMock.mockImplementationOnce(() => {
      throw new RbacPermissionError("You do not have permission to perform this action.", 403);
    });

    const { POST } = await importRoute();
    const response = await POST(
      makeRequest("POST", { action: "reset_password", userId: "22222222-2222-4222-8222-222222222222" }),
    );

    expect(response.status).toBe(403);
    expect(sendUserPasswordResetMock).not.toHaveBeenCalled();
  });

  it("uses the request origin for invite/reset password-setup redirects", async () => {
    const { POST } = await importRoute();
    const request = new Request("http://localhost/api/settings/users", {
      method: "POST",
      headers: {
        Authorization: "Bearer test-token",
        Origin: "https://trailerhub.example",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ action: "invite", fullName: "New User", email: "new.user@example.com", roleKey: "operator" }),
    });

    const response = await POST(request);

    expect(response.status).toBe(200);
    expect(inviteUserMock).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        redirectTo: "https://trailerhub.example/auth/set-password",
      }),
    );
  });
});
