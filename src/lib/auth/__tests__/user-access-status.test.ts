import { describe, expect, it } from "vitest";
import { canResendAuthInvite, deriveUserAccessStatus } from "@/lib/auth/user-access-status";

describe("deriveUserAccessStatus", () => {
  it("marks invited Auth users who have not confirmed or signed in", () => {
    expect(
      deriveUserAccessStatus({
        email: "invited@example.com",
        isActive: true,
        invitedAt: "2026-09-16T10:00:00.000Z",
        emailConfirmedAt: null,
        lastSignInAt: null,
      }),
    ).toBe("invited");
  });

  it("marks active profile plus usable Auth state as active", () => {
    expect(
      deriveUserAccessStatus({
        email: "active@example.com",
        isActive: true,
        emailConfirmedAt: "2026-09-16T10:00:00.000Z",
        lastSignInAt: "2026-09-16T11:00:00.000Z",
      }),
    ).toBe("active");
  });

  it("marks disabled when the application profile is inactive", () => {
    expect(
      deriveUserAccessStatus({
        email: "disabled@example.com",
        isActive: false,
        emailConfirmedAt: "2026-09-16T10:00:00.000Z",
        lastSignInAt: "2026-09-16T11:00:00.000Z",
      }),
    ).toBe("disabled");
  });

  it("marks disabled when Auth is banned even if the profile is still active", () => {
    expect(
      deriveUserAccessStatus(
        {
          email: "banned@example.com",
          isActive: true,
          bannedUntil: "2099-01-01T00:00:00.000Z",
        },
        Date.parse("2026-09-16T00:00:00.000Z"),
      ),
    ).toBe("disabled");
  });

  it("does not fake invited state from a missing app_user_roles row alone", () => {
    expect(
      deriveUserAccessStatus({
        email: "legacy@example.com",
        isActive: null,
        invitedAt: null,
        emailConfirmedAt: null,
        lastSignInAt: null,
      }),
    ).toBe("active");
  });
});

describe("canResendAuthInvite", () => {
  it("allows resend only for genuine pending invites", () => {
    expect(
      canResendAuthInvite({
        email: "invited@example.com",
        isActive: true,
        invitedAt: "2026-09-16T10:00:00.000Z",
        emailConfirmedAt: null,
        lastSignInAt: null,
      }),
    ).toBe(true);
  });

  it("rejects resend after the user has signed in", () => {
    expect(
      canResendAuthInvite({
        email: "active@example.com",
        isActive: true,
        invitedAt: "2026-09-16T10:00:00.000Z",
        emailConfirmedAt: "2026-09-16T12:00:00.000Z",
        lastSignInAt: "2026-09-16T12:00:00.000Z",
      }),
    ).toBe(false);
  });
});
