import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { assertPrivateGmailTestRecipient, decidePrivateGmailTestLock, PRIVATE_GMAIL_TEST_RECIPIENT } from "@/lib/reports/private-gmail-test";

const getRouteBearerTokenMock = vi.fn();
const createAuthenticatedRouteSupabaseClientMock = vi.fn();
const requireAuthenticatedRouteUserMock = vi.fn();
const bootstrapCurrentUserRoleMock = vi.fn();
const requireRbacPermissionMock = vi.fn();
const isGmailConfiguredMock = vi.fn();
const sendEmailMock = vi.fn();
const recordDamageReportTestSendMock = vi.fn();
const claimPrivateGmailTestLockMock = vi.fn();
const recordPrivateGmailTestLockResultMock = vi.fn();
const releasePrivateGmailTestLockMock = vi.fn();
const preservePrivateGmailTestProviderIdMock = vi.fn();

class SupabaseRouteAuthError extends Error {
  status: number;

  constructor(message: string, status = 401) {
    super(message);
    this.status = status;
  }
}

class RbacPermissionError extends Error {
  status: number;

  constructor(message: string, status = 403) {
    super(message);
    this.status = status;
  }
}

class EmailProviderError extends Error {
  status: number;
  kind: "configuration" | "provider";
  code: string;
  submission: "not_submitted" | "uncertain";
  httpStatus: number | null;

  constructor(
    message: string,
    status: number,
    kind: "configuration" | "provider",
    code: string,
    submission: "not_submitted" | "uncertain" = "not_submitted",
    httpStatus: number | null = null,
  ) {
    super(message);
    this.status = status;
    this.kind = kind;
    this.code = code;
    this.submission = submission;
    this.httpStatus = httpStatus;
  }
}

class DamageReportLogError extends Error {
  status = 412;

  constructor(message = "Unable to record the test send.") {
    super(message);
    this.name = "DamageReportLogError";
  }
}

class PrivateGmailTestRepeatError extends Error {
  status = 409;

  constructor() {
    super("A private test was already submitted. Another email will not be sent.");
    this.name = "PrivateGmailTestRepeatError";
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

vi.mock("@/lib/email/gmail-provider", () => ({
  EmailProviderError,
  isGmailConfigured: isGmailConfiguredMock,
  isUncertainEmailSubmission: (error: unknown) => error instanceof EmailProviderError && error.submission === "uncertain",
  sendEmail: sendEmailMock,
  toPublicEmailErrorCode: (error: unknown) => (error instanceof EmailProviderError ? error.code : "provider"),
}));

vi.mock("@/lib/reports/automatic-damage-report", () => ({
  recordDamageReportTestSend: recordDamageReportTestSendMock,
  DamageReportLogError,
}));

vi.mock("@/lib/reports/private-gmail-test-guard", () => ({
  PrivateGmailTestRepeatError,
  claimPrivateGmailTestLock: claimPrivateGmailTestLockMock,
  recordPrivateGmailTestLockResult: recordPrivateGmailTestLockResultMock,
  releasePrivateGmailTestLock: releasePrivateGmailTestLockMock,
  preservePrivateGmailTestProviderId: preservePrivateGmailTestProviderIdMock,
}));

const routeSource = readFileSync(
  path.resolve(process.cwd(), "src/app/api/settings/automatic-reports/damage-private-test-send/route.ts"),
  "utf8",
);
const helperSource = readFileSync(
  path.resolve(process.cwd(), "src/lib/reports/private-gmail-test.ts"),
  "utf8",
);
const pageSource = readFileSync(
  path.resolve(process.cwd(), "src/app/dashboard/settings/automatic-reports/page.tsx"),
  "utf8",
);
const existingTestSource = readFileSync(
  path.resolve(process.cwd(), "src/app/api/settings/automatic-reports/damage-test-send/route.ts"),
  "utf8",
);

const confirmedRequest = () => new Request("http://localhost/api/settings/automatic-reports/damage-private-test-send", {
  method: "POST",
  body: JSON.stringify({ confirmPrivateRecipient: true }),
});

const uncertainSendError = () => new EmailProviderError(
  "The email outcome could not be confirmed. Please check before trying again.",
  502,
  "provider",
  "provider",
  "uncertain",
);

describe("private Gmail diagnostic test", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getRouteBearerTokenMock.mockReturnValue("test-token");
    createAuthenticatedRouteSupabaseClientMock.mockReturnValue({ from: vi.fn() });
    requireAuthenticatedRouteUserMock.mockResolvedValue({ id: "admin-1", email: "admin@example.com" });
    bootstrapCurrentUserRoleMock.mockResolvedValue(undefined);
    requireRbacPermissionMock.mockResolvedValue(undefined);
    isGmailConfiguredMock.mockReturnValue(true);
    claimPrivateGmailTestLockMock.mockResolvedValue({ id: "lock-1" });
    recordPrivateGmailTestLockResultMock.mockResolvedValue(undefined);
    releasePrivateGmailTestLockMock.mockResolvedValue(undefined);
    preservePrivateGmailTestProviderIdMock.mockResolvedValue(undefined);
    recordDamageReportTestSendMock.mockImplementation(async (input: { status: string; existingId?: string }) => ({
      id: input.existingId ?? "private-log-1",
    }));
    sendEmailMock.mockResolvedValue({
      providerMessageId: "gmail-private",
      recipients: ["other@example.com"],
      cc: ["copied@example.com"],
      subject: "[PRIVATE TEST] Ferryspeed TrailerHub Gmail diagnostic",
    });
  });

  it("rejects unauthorized requests before claiming or sending", async () => {
    const { POST } = await import("@/app/api/settings/automatic-reports/damage-private-test-send/route");
    requireAuthenticatedRouteUserMock.mockRejectedValueOnce(new SupabaseRouteAuthError("Missing Authorization header.", 401));
    const unauthenticated = await POST(confirmedRequest());
    expect(unauthenticated.status).toBe(401);
    expect(await unauthenticated.json()).toEqual({ error: "Missing Authorization header." });

    requireRbacPermissionMock.mockRejectedValueOnce(new RbacPermissionError("You do not have permission to perform this action.", 403));
    const denied = await POST(confirmedRequest());
    expect(denied.status).toBe(403);
    expect(claimPrivateGmailTestLockMock).not.toHaveBeenCalled();
    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(requireRbacPermissionMock).toHaveBeenCalledWith(expect.anything(), "admin-1", "settings", "manage_settings");
  });

  it("rejects recipient override attempts", async () => {
    const { POST } = await import("@/app/api/settings/automatic-reports/damage-private-test-send/route");
    const rejected = await POST(new Request("http://localhost/api/settings/automatic-reports/damage-private-test-send", {
      method: "POST",
      body: JSON.stringify({
        confirmPrivateRecipient: true,
        to: "attacker@example.com",
        cc: ["copied@example.com"],
        bcc: ["hidden@example.com"],
        recipients: ["attacker@example.com"],
      }),
    }));
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toEqual({ error: "Private test does not accept recipient overrides." });
    expect(claimPrivateGmailTestLockMock).not.toHaveBeenCalled();
    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(recordDamageReportTestSendMock).not.toHaveBeenCalled();

    const unconfirmed = await POST(new Request("http://localhost/api/settings/automatic-reports/damage-private-test-send", {
      method: "POST",
      body: JSON.stringify({}),
    }));
    expect(unconfirmed.status).toBe(400);
    expect(assertPrivateGmailTestRecipient(PRIVATE_GMAIL_TEST_RECIPIENT)).toBe("diogofx.04@gmail.com");
    expect(() => assertPrivateGmailTestRecipient("attacker@example.com")).toThrow(/allowlisted/);
  });

  it("blocks a repeated submission after Gmail acceptance", async () => {
    const { POST } = await import("@/app/api/settings/automatic-reports/damage-private-test-send/route");
    const accepted = await POST(confirmedRequest());
    expect(accepted.status).toBe(200);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(releasePrivateGmailTestLockMock).not.toHaveBeenCalled();
    expect(recordPrivateGmailTestLockResultMock).toHaveBeenCalledWith({
      id: "lock-1",
      status: "sent",
      providerMessageId: "gmail-private",
      errorCode: null,
    });

    claimPrivateGmailTestLockMock.mockRejectedValueOnce(new PrivateGmailTestRepeatError());
    const repeated = await POST(confirmedRequest());
    expect(repeated.status).toBe(409);
    expect(await repeated.json()).toEqual({ error: "A private test was already submitted. Another email will not be sent." });
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(claimPrivateGmailTestLockMock.mock.invocationCallOrder[0]).toBeLessThan(sendEmailMock.mock.invocationCallOrder[0]);
  });

  it("records a Gmail failure without a second send", async () => {
    const { POST } = await import("@/app/api/settings/automatic-reports/damage-private-test-send/route");
    isGmailConfiguredMock.mockReturnValueOnce(false);
    const unconfigured = await POST(confirmedRequest());
    expect(unconfigured.status).toBe(412);
    expect(await unconfigured.json()).toEqual({ error: "Email delivery is not configured yet." });
    expect(claimPrivateGmailTestLockMock).not.toHaveBeenCalled();
    expect(sendEmailMock).not.toHaveBeenCalled();

    isGmailConfiguredMock.mockReturnValue(true);
    sendEmailMock.mockRejectedValueOnce(new EmailProviderError("Email delivery is not configured yet.", 412, "configuration", "oauth_invalid_grant"));
    const failed = await POST(confirmedRequest());
    expect(failed.status).toBe(412);
    expect(await failed.json()).toEqual({ error: "Email delivery is not configured yet." });
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(recordDamageReportTestSendMock.mock.calls.at(-1)?.[0].status).toBe("failed");
    expect(releasePrivateGmailTestLockMock).toHaveBeenCalledWith("lock-1");
    expect(recordPrivateGmailTestLockResultMock).not.toHaveBeenCalled();

    sendEmailMock.mockReset();
    releasePrivateGmailTestLockMock.mockClear();
    recordDamageReportTestSendMock.mockRejectedValueOnce(new DamageReportLogError());
    const logFailed = await POST(confirmedRequest());
    expect(logFailed.status).toBe(412);
    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(releasePrivateGmailTestLockMock).toHaveBeenCalledWith("lock-1");
  });

  it("reports Gmail acceptance without calling it inbox delivery", async () => {
    const { POST } = await import("@/app/api/settings/automatic-reports/damage-private-test-send/route");
    const accepted = await POST(confirmedRequest());
    const payload = await accepted.json();
    expect(accepted.status).toBe(200);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(sendEmailMock.mock.calls[0]?.[0]).toMatchObject({
      to: ["diogofx.04@gmail.com"],
      cc: [],
      bcc: [],
    });
    expect(sendEmailMock.mock.calls[0]?.[0].subject.startsWith("[PRIVATE TEST]")).toBe(true);
    expect(sendEmailMock.mock.calls[0]?.[0].text).toContain("No vessel inspection");
    expect(payload.recipients).toEqual([PRIVATE_GMAIL_TEST_RECIPIENT]);
    expect(payload.recipients).not.toContain("other@example.com");
    expect(payload.message).toContain("Gmail accepted the private test.");
    expect(payload.message).toContain("Inbox delivery was not confirmed.");
    expect(payload.message.toLowerCase()).not.toContain("delivered");
    expect(payload.occurrenceKey.startsWith("test:private:")).toBe(true);
    expect(payload.occurrenceKey.includes("vessel_trailer:")).toBe(false);
    expect(payload.sendKind).toBe("test");
    expect(recordDamageReportTestSendMock.mock.calls[0]?.[0].status).toBe("claimed");
    expect(recordDamageReportTestSendMock.mock.calls[1]?.[0].status).toBe("sent");
    expect(recordDamageReportTestSendMock.mock.calls[1]?.[0].providerMessageId).toBe("gmail-private");
  });

  it("keeps an unknown Gmail outcome claimed and does not send again", async () => {
    const { POST } = await import("@/app/api/settings/automatic-reports/damage-private-test-send/route");
    sendEmailMock.mockRejectedValueOnce(uncertainSendError());
    const uncertain = await POST(confirmedRequest());
    const uncertainPayload = await uncertain.json();
    expect(uncertain.status).toBe(502);
    expect(uncertainPayload.error).toContain("could not be confirmed");
    expect(uncertainPayload.error).not.toContain("accepted");
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(recordDamageReportTestSendMock.mock.calls.at(-1)?.[0].status).toBe("claimed");
    expect(recordDamageReportTestSendMock.mock.calls.at(-1)?.[0].providerMessageId).toBeNull();
    expect(recordPrivateGmailTestLockResultMock).toHaveBeenCalledWith({
      id: "lock-1",
      status: "claimed",
      providerMessageId: null,
      errorCode: "provider",
    });
    expect(releasePrivateGmailTestLockMock).not.toHaveBeenCalled();

    claimPrivateGmailTestLockMock.mockRejectedValueOnce(new PrivateGmailTestRepeatError());
    const repeated = await POST(confirmedRequest());
    expect(repeated.status).toBe(409);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(routeSource.match(/sendEmail\(/g)).toHaveLength(1);
    expect(routeSource.indexOf("claimPrivateGmailTestLock(")).toBeLessThan(routeSource.indexOf("sendEmail("));
    expect(routeSource).not.toContain("decideFailedClaimRetry");
  });

  it("keeps the lock after Gmail 5xx, 429, and timeout, and blocks a duplicate send", async () => {
    const { POST } = await import("@/app/api/settings/automatic-reports/damage-private-test-send/route");
    expect(decidePrivateGmailTestLock({ httpStatus: 503, submission: "not_submitted" })).toBe("keep");
    expect(decidePrivateGmailTestLock({ httpStatus: 429, submission: "not_submitted" })).toBe("keep");
    expect(decidePrivateGmailTestLock({ name: "TimeoutError" })).toBe("keep");
    expect(decidePrivateGmailTestLock({ httpStatus: 400, submission: "not_submitted" })).toBe("release");
    expect(decidePrivateGmailTestLock({ kind: "configuration", submission: "not_submitted" })).toBe("release");

    const cases = [
      new EmailProviderError("The email could not be sent. Please try again.", 502, "provider", "provider", "not_submitted", 503),
      new EmailProviderError("The email could not be sent. Please try again.", 502, "provider", "provider", "not_submitted", 429),
      Object.assign(new Error("timed out"), { name: "TimeoutError" }),
    ];

    for (const sendError of cases) {
      vi.clearAllMocks();
      getRouteBearerTokenMock.mockReturnValue("test-token");
      createAuthenticatedRouteSupabaseClientMock.mockReturnValue({ from: vi.fn() });
      requireAuthenticatedRouteUserMock.mockResolvedValue({ id: "admin-1", email: "admin@example.com" });
      bootstrapCurrentUserRoleMock.mockResolvedValue(undefined);
      requireRbacPermissionMock.mockResolvedValue(undefined);
      isGmailConfiguredMock.mockReturnValue(true);
      claimPrivateGmailTestLockMock.mockResolvedValue({ id: "lock-1" });
      recordPrivateGmailTestLockResultMock.mockResolvedValue(undefined);
      releasePrivateGmailTestLockMock.mockResolvedValue(undefined);
      preservePrivateGmailTestProviderIdMock.mockResolvedValue(undefined);
      recordDamageReportTestSendMock.mockImplementation(async (input: { status: string; existingId?: string }) => ({
        id: input.existingId ?? "private-log-1",
      }));
      sendEmailMock.mockRejectedValueOnce(sendError);

      const response = await POST(confirmedRequest());
      expect(response.status).toBe(502);
      expect(await response.json()).toEqual({ error: "The email outcome could not be confirmed. Please check before trying again." });
      expect(sendEmailMock).toHaveBeenCalledTimes(1);
      expect(releasePrivateGmailTestLockMock).not.toHaveBeenCalled();
      expect(recordPrivateGmailTestLockResultMock).toHaveBeenCalledWith({
        id: "lock-1",
        status: "claimed",
        providerMessageId: null,
        errorCode: "provider",
      });
      expect(recordDamageReportTestSendMock.mock.calls.at(-1)?.[0].status).toBe("claimed");

      claimPrivateGmailTestLockMock.mockRejectedValueOnce(new PrivateGmailTestRepeatError());
      const repeated = await POST(confirmedRequest());
      expect(repeated.status).toBe(409);
      expect(sendEmailMock).toHaveBeenCalledTimes(1);
    }
  });

  it("keeps the acceptance id when the lock update fails and blocks a duplicate send", async () => {
    const { POST } = await import("@/app/api/settings/automatic-reports/damage-private-test-send/route");
    recordPrivateGmailTestLockResultMock.mockRejectedValueOnce(new Error("database update failed"));
    const accepted = await POST(confirmedRequest());
    const payload = await accepted.json();
    expect(accepted.status).toBe(200);
    expect(payload.message).toContain("Gmail accepted the private test.");
    expect(payload.message).toContain("Inbox delivery was not confirmed.");
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(preservePrivateGmailTestProviderIdMock).toHaveBeenCalledWith("lock-1", "gmail-private");
    expect(releasePrivateGmailTestLockMock).not.toHaveBeenCalled();

    claimPrivateGmailTestLockMock.mockRejectedValueOnce(new PrivateGmailTestRepeatError());
    const repeated = await POST(confirmedRequest());
    expect(repeated.status).toBe(409);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
  });

  it("does not write operational records or change the configured-recipient test", () => {
    expect(routeSource).not.toContain("operational_email_send_history");
    expect(routeSource).not.toContain("vessel_trailer");
    expect(routeSource).not.toContain("dispatchAutomaticDamageReport");
    expect(routeSource).not.toContain("DAMAGE_REPORT_TO_EMAIL");
    expect(routeSource).not.toContain("DAMAGE_REPORT_RECIPIENT");
    expect(routeSource).not.toContain("DAMAGE_REPORT_AUTO_ENABLED");
    expect(routeSource).not.toContain("readDamageReportAutoConfig");
    expect(helperSource.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi)).toEqual([
      "diogofx.04@gmail.com",
      "diogofx.04@gmail.com",
      "diogofx.04@gmail.com",
      "diogofx.04@gmail.com",
    ]);
    expect(existingTestSource).toContain("config.recipients");
    expect(existingTestSource).not.toContain("PRIVATE_GMAIL_TEST_RECIPIENT");
    expect(pageSource).toContain("Send Test sends to all configured recipients.");
    expect(pageSource).toContain("confirmPrivateRecipient: true");
    expect(pageSource).toContain("PRIVATE_GMAIL_TEST_RECIPIENT");
    expect(pageSource).toContain("Confirm private test");
    expect(pageSource).toContain("Another private test is refused");
    expect(pageSource).toContain("Gmail acceptance does not confirm inbox delivery.");
  });
});
