import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient, User } from "@supabase/supabase-js";

vi.mock("server-only", () => ({}));

const { createClientMock, adminMocks } = vi.hoisted(() => {
  const inviteUserByEmail = vi.fn();
  const getUserById = vi.fn();
  const updateUserById = vi.fn();
  const generateLink = vi.fn();
  const resetPasswordForEmail = vi.fn();
  const listUsers = vi.fn();
  const createClient = vi.fn(() => ({
    auth: {
      admin: {
        inviteUserByEmail,
        getUserById,
        updateUserById,
        generateLink,
        listUsers,
      },
      resetPasswordForEmail,
    },
  }));

  return {
    createClientMock: createClient,
    adminMocks: {
      inviteUserByEmail,
      getUserById,
      updateUserById,
      generateLink,
      resetPasswordForEmail,
      listUsers,
    },
  };
});

vi.mock("@supabase/supabase-js", async () => {
  const actual = await vi.importActual<typeof import("@supabase/supabase-js")>("@supabase/supabase-js");
  return {
    ...actual,
    createClient: createClientMock,
  };
});

import { AUTH_DISABLE_BAN_DURATION, evaluatePermission, inviteUser, resendUserInvite, sendUserPasswordReset, updateUserRole } from "@/lib/rbac/service";
import type { Database } from "@/lib/database.types";
import type { AppUserRoleRow } from "@/lib/rbac/types";

type DriverRow = Database["public"]["Tables"]["drivers"]["Row"];

type RoleState = {
  rows: AppUserRoleRow[];
  lastUpdatePatch: Record<string, unknown> | null;
  lastInsertPayload: Record<string, unknown> | null;
  updateError?: string | null;
};

type DriverState = {
  rows: DriverRow[];
  lastUpdatePatch: Record<string, unknown> | null;
  lastInsertPayload: Record<string, unknown> | null;
};

const makeRoleRow = (overrides: Partial<AppUserRoleRow>): AppUserRoleRow => ({
  user_id: "user-a",
  email: "user@example.com",
  display_name: "User One",
  role_key: "operator",
  is_active: true,
  created_at: "2026-08-12T00:00:00.000Z",
  updated_at: "2026-08-12T00:00:00.000Z",
  ...overrides,
});

const makeDriverRow = (overrides: Partial<DriverRow>): DriverRow => ({
  id: "driver-a",
  user_id: "user-a",
  display_name: "User One",
  phone: null,
  active: true,
  created_at: "2026-08-12T00:00:00.000Z",
  updated_at: "2026-08-12T00:00:00.000Z",
  ...overrides,
});

const makeAuthUser = (overrides: Partial<User>): User =>
  ({
    id: "33333333-3333-4333-8333-333333333333",
    app_metadata: {},
    user_metadata: { full_name: "Invited User" },
    aud: "authenticated",
    created_at: "2026-09-16T10:00:00.000Z",
    email: "invited@example.com",
    last_sign_in_at: null,
    identities: [],
    invited_at: "2026-09-16T10:00:00.000Z",
    email_confirmed_at: null,
    ...overrides,
  }) as User;

const createMockSupabase = (roleState: RoleState, driverState: DriverState) => {
  let currentRoleUserId: string | null = null;
  let currentDriverUserId: string | null = null;
  let currentDriverId: string | null = null;

  const appUserRoleSelectChain = {
    eq: vi.fn((column: string, value: unknown) => {
      if (column === "user_id") {
        currentRoleUserId = typeof value === "string" ? value : null;
      }
      return appUserRoleSelectChain;
    }),
    maybeSingle: vi.fn(async () => {
      const row = roleState.rows.find((item) => item.user_id === currentRoleUserId) ?? null;
      return { data: row, error: null };
    }),
  };

  const appUserRoleCountChain = {
    eq: vi.fn(() => appUserRoleCountChain),
    then: (resolve: (value: { count: number; error: null }) => unknown) => {
      const count = roleState.rows.filter((row) => row.role_key === "administrator" && row.is_active === true).length;
      return Promise.resolve(resolve({ count, error: null }));
    },
  };

  const appUserRoleUpdateChain = {
    eq: vi.fn((column: string, value: unknown) => {
      if (column === "user_id") {
        currentRoleUserId = typeof value === "string" ? value : null;
      }
      return appUserRoleUpdateChain;
    }),
    select: vi.fn(() => appUserRoleUpdateChain),
    single: vi.fn(async () => {
      if (roleState.updateError) {
        return { data: null, error: { message: roleState.updateError } };
      }

      const index = roleState.rows.findIndex((item) => item.user_id === currentRoleUserId);
      if (index === -1) {
        return { data: null, error: { message: "Role row not found" } };
      }

      roleState.rows[index] = {
        ...roleState.rows[index],
        ...(roleState.lastUpdatePatch ?? {}),
      } as AppUserRoleRow;

      return { data: roleState.rows[index], error: null };
    }),
  };

  const appUserRoleInsertChain = {
    select: vi.fn(() => appUserRoleInsertChain),
    single: vi.fn(async () => {
      const inserted = {
        ...(roleState.lastInsertPayload ?? {}),
        created_at: "2026-09-16T10:00:00.000Z",
        updated_at: "2026-09-16T10:00:00.000Z",
      } as AppUserRoleRow;
      roleState.rows = [...roleState.rows.filter((item) => item.user_id !== inserted.user_id), inserted];
      return { data: inserted, error: null };
    }),
  };

  const driversSelectChain = {
    eq: vi.fn((column: string, value: unknown) => {
      if (column === "user_id") {
        currentDriverUserId = typeof value === "string" ? value : null;
      }
      if (column === "id") {
        currentDriverId = typeof value === "string" ? value : null;
      }
      return driversSelectChain;
    }),
    maybeSingle: vi.fn(async () => {
      const row = driverState.rows.find((item) => item.user_id === currentDriverUserId) ?? null;
      return { data: row, error: null };
    }),
  };

  const driversUpdateChain = {
    eq: vi.fn((column: string, value: unknown) => {
      if (column === "id") {
        currentDriverId = typeof value === "string" ? value : null;
      }
      return driversUpdateChain;
    }),
    select: vi.fn(() => driversUpdateChain),
    single: vi.fn(async () => {
      const index = driverState.rows.findIndex((item) => item.id === currentDriverId);
      if (index === -1) {
        return { data: null, error: { message: "Driver row not found" } };
      }

      driverState.rows[index] = {
        ...driverState.rows[index],
        ...(driverState.lastUpdatePatch ?? {}),
      } as DriverRow;

      return { data: driverState.rows[index], error: null };
    }),
  };

  const driversInsertChain = {
    select: vi.fn(() => driversInsertChain),
    single: vi.fn(async () => {
      const inserted = {
        id: "driver-new",
        user_id: currentDriverUserId,
        display_name: String(driverState.lastInsertPayload?.display_name ?? "Driver"),
        phone: null,
        active: true,
        created_at: "2026-09-16T10:00:00.000Z",
        updated_at: "2026-09-16T10:00:00.000Z",
      } as DriverRow;
      driverState.rows = [...driverState.rows.filter((item) => item.user_id !== inserted.user_id), inserted];
      return { data: inserted, error: null };
    }),
  };

  const auditInsert = vi.fn(async () => ({ error: null }));

  const supabase = {
    from: vi.fn((table: string) => {
      if (table === "app_user_roles") {
        return {
          select: vi.fn((_columns?: string, options?: { count?: string; head?: boolean }) => {
            if (options?.head) {
              return appUserRoleCountChain;
            }

            return appUserRoleSelectChain;
          }),
          update: vi.fn((patch: Record<string, unknown>) => {
            roleState.lastUpdatePatch = patch;
            return appUserRoleUpdateChain;
          }),
          insert: vi.fn((payload: Record<string, unknown>) => {
            roleState.lastInsertPayload = payload;
            return appUserRoleInsertChain;
          }),
        };
      }

      if (table === "drivers") {
        return {
          select: vi.fn(() => driversSelectChain),
          update: vi.fn((patch: Record<string, unknown>) => {
            driverState.lastUpdatePatch = patch;
            return driversUpdateChain;
          }),
          insert: vi.fn((payload: Record<string, unknown>) => {
            driverState.lastInsertPayload = payload;
            currentDriverUserId = typeof payload.user_id === "string" ? payload.user_id : null;
            return driversInsertChain;
          }),
        };
      }

      if (table === "app_user_role_audit_log") {
        return {
          insert: auditInsert,
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    }),
  } as unknown as SupabaseClient<Database>;

  return { supabase, auditInsert };
};

describe("Users & Access service operations", () => {
  const originalServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const originalSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    adminMocks.getUserById.mockResolvedValue({ data: { user: makeAuthUser({}) }, error: null });
    adminMocks.updateUserById.mockResolvedValue({ data: { user: {} }, error: null });
    adminMocks.inviteUserByEmail.mockResolvedValue({ data: { user: makeAuthUser({}) }, error: null });
    adminMocks.generateLink.mockResolvedValue({
      data: {
        properties: {
          action_link: "https://example.supabase.co/invite-secret",
          hashed_token: "secret-token",
        },
      },
      error: null,
    });
    adminMocks.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null });
  });

  afterEach(() => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = originalServiceRoleKey;
    process.env.NEXT_PUBLIC_SUPABASE_URL = originalSupabaseUrl;
  });

  it("invites a user in Auth then creates app_user_roles with display_name", async () => {
    const roleState: RoleState = { rows: [], lastUpdatePatch: null, lastInsertPayload: null };
    const driverState: DriverState = { rows: [], lastUpdatePatch: null, lastInsertPayload: null };
    const { supabase, auditInsert } = createMockSupabase(roleState, driverState);

    const result = await inviteUser(supabase, {
      fullName: "Invited User",
      email: "invited@example.com",
      roleKey: "operator",
      changedBy: "11111111-1111-4111-8111-111111111111",
      redirectTo: "http://localhost:3000/auth/set-password",
    });

    expect(adminMocks.inviteUserByEmail).toHaveBeenCalledWith("invited@example.com", {
      data: { full_name: "Invited User" },
      redirectTo: "http://localhost:3000/auth/set-password",
    });
    expect(roleState.lastInsertPayload).toMatchObject({
      user_id: "33333333-3333-4333-8333-333333333333",
      email: "invited@example.com",
      display_name: "Invited User",
      role_key: "operator",
      is_active: true,
    });
    expect(result.auditEvent.changedBy).toBe("11111111-1111-4111-8111-111111111111");
    expect(auditInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        changed_by: "11111111-1111-4111-8111-111111111111",
      }),
    );
    expect(driverState.lastInsertPayload).toBeNull();
    expect(adminMocks.generateLink).not.toHaveBeenCalled();
  });

  it("provisions exactly one driver profile when inviting a driver", async () => {
    const roleState: RoleState = { rows: [], lastUpdatePatch: null, lastInsertPayload: null };
    const driverState: DriverState = { rows: [], lastUpdatePatch: null, lastInsertPayload: null };
    const { supabase } = createMockSupabase(roleState, driverState);

    await inviteUser(supabase, {
      fullName: "Invited Driver",
      email: "invited@example.com",
      roleKey: "driver",
      changedBy: "11111111-1111-4111-8111-111111111111",
    });

    expect(driverState.rows).toHaveLength(1);
    expect(driverState.lastInsertPayload).toMatchObject({
      user_id: "33333333-3333-4333-8333-333333333333",
      active: true,
    });
  });

  it("reuses an existing driver profile instead of creating a duplicate", async () => {
    const invitedId = "33333333-3333-4333-8333-333333333333";
    const roleState: RoleState = { rows: [], lastUpdatePatch: null, lastInsertPayload: null };
    const driverState: DriverState = {
      rows: [makeDriverRow({ user_id: invitedId, display_name: "Existing Driver" })],
      lastUpdatePatch: null,
      lastInsertPayload: null,
    };
    const { supabase } = createMockSupabase(roleState, driverState);

    await inviteUser(supabase, {
      fullName: "Invited Driver",
      email: "invited@example.com",
      roleKey: "driver",
      changedBy: "11111111-1111-4111-8111-111111111111",
    });

    expect(driverState.lastInsertPayload).toBeNull();
    expect(driverState.rows).toHaveLength(1);
    expect(driverState.rows[0]?.display_name).toBe("Existing Driver");
  });

  it("updates full name on app_user_roles as the source of truth", async () => {
    const roleState: RoleState = { rows: [makeRoleRow({ user_id: "user-a", display_name: "Old Name" })], lastUpdatePatch: null, lastInsertPayload: null };
    const driverState: DriverState = { rows: [], lastUpdatePatch: null, lastInsertPayload: null };
    const { supabase } = createMockSupabase(roleState, driverState);

    const result = await updateUserRole(supabase, {
      userId: "user-a",
      roleKey: "operator",
      displayName: "Diogo Ferreira",
      changedBy: "11111111-1111-4111-8111-111111111111",
    });

    expect(roleState.lastUpdatePatch).toMatchObject({ display_name: "Diogo Ferreira" });
    expect(result.user.display_name).toBe("Diogo Ferreira");
  });

  it("sends a password reset email and never returns a password or token", async () => {
    const result = await sendUserPasswordReset("33333333-3333-4333-8333-333333333333", "http://localhost:3000/auth/set-password");

    expect(adminMocks.resetPasswordForEmail).toHaveBeenCalledWith("invited@example.com", { redirectTo: "http://localhost:3000/auth/set-password" });
    expect(result).toEqual({ ok: true, emailSent: true });
    expect(result).not.toHaveProperty("password");
    expect(result).not.toHaveProperty("action_link");
    expect(result).not.toHaveProperty("hashed_token");
  });

  it("disables the application profile after blocking Auth", async () => {
    const roleState: RoleState = {
      rows: [
        makeRoleRow({ user_id: "user-a", role_key: "operator", is_active: true }),
        makeRoleRow({ user_id: "admin-b", role_key: "administrator", is_active: true }),
      ],
      lastUpdatePatch: null,
      lastInsertPayload: null,
    };
    const driverState: DriverState = { rows: [], lastUpdatePatch: null, lastInsertPayload: null };
    const { supabase, auditInsert } = createMockSupabase(roleState, driverState);

    const result = await updateUserRole(supabase, {
      userId: "user-a",
      roleKey: "operator",
      isActive: false,
      changedBy: "11111111-1111-4111-8111-111111111111",
    });

    expect(adminMocks.updateUserById).toHaveBeenCalledWith("user-a", { ban_duration: AUTH_DISABLE_BAN_DURATION });
    expect(roleState.lastUpdatePatch).toMatchObject({ is_active: false });
    expect(result.user.is_active).toBe(false);
    expect(auditInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        previous_is_active: true,
        new_is_active: false,
        changed_by: "11111111-1111-4111-8111-111111111111",
      }),
    );
  });

  it("does not report disable success if the profile write fails after Auth is blocked", async () => {
    const roleState: RoleState = {
      rows: [makeRoleRow({ user_id: "user-a", role_key: "operator", is_active: true })],
      lastUpdatePatch: null,
      lastInsertPayload: null,
      updateError: "write failed",
    };
    const driverState: DriverState = { rows: [], lastUpdatePatch: null, lastInsertPayload: null };
    const { supabase } = createMockSupabase(roleState, driverState);

    await expect(
      updateUserRole(supabase, {
        userId: "user-a",
        roleKey: "operator",
        isActive: false,
        changedBy: "11111111-1111-4111-8111-111111111111",
      }),
    ).rejects.toThrow(/Auth account was blocked/);

    expect(adminMocks.updateUserById).toHaveBeenCalledWith("user-a", { ban_duration: AUTH_DISABLE_BAN_DURATION });
  });

  it("enables the application profile before unbanning Auth", async () => {
    const roleState: RoleState = {
      rows: [makeRoleRow({ user_id: "user-a", role_key: "operator", is_active: false })],
      lastUpdatePatch: null,
      lastInsertPayload: null,
    };
    const driverState: DriverState = { rows: [], lastUpdatePatch: null, lastInsertPayload: null };
    const { supabase } = createMockSupabase(roleState, driverState);
    const callOrder: string[] = [];

    adminMocks.updateUserById.mockImplementation(async () => {
      callOrder.push("auth-unban");
      return { data: { user: {} }, error: null };
    });

    const result = await updateUserRole(supabase, {
      userId: "user-a",
      roleKey: "operator",
      isActive: true,
      changedBy: "11111111-1111-4111-8111-111111111111",
    });

    expect(result.user.is_active).toBe(true);
    expect(roleState.lastUpdatePatch).toMatchObject({ is_active: true });
    expect(callOrder).toEqual(["auth-unban"]);
    expect(adminMocks.updateUserById).toHaveBeenCalledWith("user-a", { ban_duration: "none" });
  });

  it("resends an invite by asking Auth to email, not by generating a discarded link", async () => {
    const roleState: RoleState = {
      rows: [
        makeRoleRow({
          user_id: "33333333-3333-4333-8333-333333333333",
          display_name: "Invited User",
          is_active: true,
        }),
      ],
      lastUpdatePatch: null,
      lastInsertPayload: null,
    };
    const driverState: DriverState = { rows: [], lastUpdatePatch: null, lastInsertPayload: null };
    const { supabase } = createMockSupabase(roleState, driverState);

    const result = await resendUserInvite(supabase, {
      userId: "33333333-3333-4333-8333-333333333333",
      redirectTo: "http://localhost:3000/auth/set-password",
    });

    expect(adminMocks.inviteUserByEmail).toHaveBeenCalledWith("invited@example.com", {
      data: { full_name: "Invited User" },
      redirectTo: "http://localhost:3000/auth/set-password",
    });
    expect(adminMocks.generateLink).not.toHaveBeenCalled();
    expect(result).toEqual({ ok: true, emailSent: true });
    expect(result).not.toHaveProperty("action_link");
    expect(result).not.toHaveProperty("hashed_token");
    expect(result).not.toHaveProperty("email_otp");
    expect(result).not.toHaveProperty("password");
    expect(result).not.toHaveProperty("token");
    expect(JSON.stringify(result)).not.toContain("invite-secret");
    expect(JSON.stringify(result)).not.toContain("secret-token");
  });

  it("refuses to resend an invite after the user has signed in", async () => {
    adminMocks.getUserById.mockResolvedValueOnce({
      data: {
        user: makeAuthUser({
          last_sign_in_at: "2026-09-16T12:00:00.000Z",
          email_confirmed_at: "2026-09-16T12:00:00.000Z",
        }),
      },
      error: null,
    });
    const roleState: RoleState = {
      rows: [makeRoleRow({ user_id: "33333333-3333-4333-8333-333333333333", is_active: true })],
      lastUpdatePatch: null,
      lastInsertPayload: null,
    };
    const { supabase } = createMockSupabase(roleState, { rows: [], lastUpdatePatch: null, lastInsertPayload: null });

    await expect(resendUserInvite(supabase, { userId: "33333333-3333-4333-8333-333333333333" })).rejects.toThrow(
      "Invite can only be resent for users who have not yet accepted their invitation.",
    );
    expect(adminMocks.inviteUserByEmail).not.toHaveBeenCalled();
    expect(adminMocks.generateLink).not.toHaveBeenCalled();
  });

  it("refuses to resend an invite for a confirmed Auth user", async () => {
    adminMocks.getUserById.mockResolvedValueOnce({
      data: {
        user: makeAuthUser({
          email_confirmed_at: "2026-09-16T12:00:00.000Z",
        }),
      },
      error: null,
    });
    const roleState: RoleState = {
      rows: [makeRoleRow({ user_id: "33333333-3333-4333-8333-333333333333", is_active: true })],
      lastUpdatePatch: null,
      lastInsertPayload: null,
    };
    const { supabase } = createMockSupabase(roleState, { rows: [], lastUpdatePatch: null, lastInsertPayload: null });

    await expect(resendUserInvite(supabase, { userId: "33333333-3333-4333-8333-333333333333" })).rejects.toThrow(
      "Invite can only be resent for users who have not yet accepted their invitation.",
    );
    expect(adminMocks.inviteUserByEmail).not.toHaveBeenCalled();
  });

  it("refuses to resend an invite for a disabled user", async () => {
    const roleState: RoleState = {
      rows: [makeRoleRow({ user_id: "33333333-3333-4333-8333-333333333333", is_active: false })],
      lastUpdatePatch: null,
      lastInsertPayload: null,
    };
    const { supabase } = createMockSupabase(roleState, { rows: [], lastUpdatePatch: null, lastInsertPayload: null });

    await expect(resendUserInvite(supabase, { userId: "33333333-3333-4333-8333-333333333333" })).rejects.toThrow(
      "Invite can only be resent for users who have not yet accepted their invitation.",
    );
    expect(adminMocks.inviteUserByEmail).not.toHaveBeenCalled();
  });

  it("does not report success when Auth says the email is already registered", async () => {
    adminMocks.inviteUserByEmail.mockResolvedValueOnce({
      data: { user: null },
      error: { message: "A user with this email address has already been registered" },
    });
    const roleState: RoleState = {
      rows: [makeRoleRow({ user_id: "33333333-3333-4333-8333-333333333333", is_active: true })],
      lastUpdatePatch: null,
      lastInsertPayload: null,
    };
    const { supabase } = createMockSupabase(roleState, { rows: [], lastUpdatePatch: null, lastInsertPayload: null });

    await expect(resendUserInvite(supabase, { userId: "33333333-3333-4333-8333-333333333333" })).rejects.toThrow(
      "A user with this email address has already been registered",
    );
  });

  it("does not report success when the Auth mailer fails", async () => {
    adminMocks.inviteUserByEmail.mockResolvedValueOnce({
      data: { user: null },
      error: { message: "Error sending invite email" },
    });
    const roleState: RoleState = {
      rows: [makeRoleRow({ user_id: "33333333-3333-4333-8333-333333333333", is_active: true })],
      lastUpdatePatch: null,
      lastInsertPayload: null,
    };
    const { supabase } = createMockSupabase(roleState, { rows: [], lastUpdatePatch: null, lastInsertPayload: null });

    await expect(resendUserInvite(supabase, { userId: "33333333-3333-4333-8333-333333333333" })).rejects.toThrow(
      "Error sending invite email",
    );
  });

  it("rejects a disabled user from protected permission checks", async () => {
    const roleState: RoleState = {
      rows: [makeRoleRow({ user_id: "user-a", role_key: "operator", is_active: false })],
      lastUpdatePatch: null,
      lastInsertPayload: null,
    };
    const { supabase } = createMockSupabase(roleState, { rows: [], lastUpdatePatch: null, lastInsertPayload: null });

    await expect(evaluatePermission(supabase, "user-a", "dashboard", "view")).resolves.toEqual({
      allowed: false,
      reason: "PROFILE_INACTIVE",
    });
  });
});
