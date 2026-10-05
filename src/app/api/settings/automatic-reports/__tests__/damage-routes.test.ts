import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const getRouteBearerTokenMock = vi.fn();
const createAuthenticatedRouteSupabaseClientMock = vi.fn();
const requireAuthenticatedRouteUserMock = vi.fn();
const bootstrapCurrentUserRoleMock = vi.fn();
const requireRbacPermissionMock = vi.fn();
const readDamageReportAutoConfigMock = vi.fn();
const sendEmailMock = vi.fn();
const recordDamageReportTestSendMock = vi.fn();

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
  status = 502;
  kind = "provider" as const;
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

vi.mock("@/lib/reports/damage-report-auto-config", () => ({
  readDamageReportAutoConfig: readDamageReportAutoConfigMock,
}));

vi.mock("@/lib/email/gmail-provider", () => ({
  sendEmail: sendEmailMock,
  EmailProviderError,
}));

vi.mock("@/lib/reports/automatic-damage-report", () => ({
  recordDamageReportTestSend: recordDamageReportTestSendMock,
  DamageReportLogError: class DamageReportLogError extends Error {
    status = 412;
  },
}));

const previewSource = readFileSync(
  path.resolve(process.cwd(), "src/app/api/settings/automatic-reports/damage-preview/route.ts"),
  "utf8",
);

describe("Automatic Damage Report settings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getRouteBearerTokenMock.mockReturnValue("test-token");
    createAuthenticatedRouteSupabaseClientMock.mockReturnValue({ from: vi.fn() });
    requireAuthenticatedRouteUserMock.mockResolvedValue({ id: "admin-1", email: "admin@example.com" });
    bootstrapCurrentUserRoleMock.mockResolvedValue(undefined);
    requireRbacPermissionMock.mockResolvedValue(undefined);
    readDamageReportAutoConfigMock.mockReturnValue({
      enabled: false,
      recipients: ["claims@example.com"],
      recipientsError: null,
      gmailConfigured: true,
    });
    recordDamageReportTestSendMock.mockImplementation(async (input: { status: string; existingId?: string }) => ({
      id: input.existingId ?? "test-log-1",
    }));
    sendEmailMock.mockResolvedValue({
      providerMessageId: "gmail-test",
      recipients: ["claims@example.com"],
      cc: [],
      subject: "[TEST] Damage Report — TEST — TEST",
    });
  });

  it("shows enabled state, recipients, and Gmail readiness without sending", async () => {
    expect(previewSource).not.toContain("sendEmail");
    const { GET } = await import("@/app/api/settings/automatic-reports/damage-preview/route");
    const response = await GET(new Request("http://localhost/api/settings/automatic-reports/damage-preview"));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(requireRbacPermissionMock).toHaveBeenCalledWith(expect.anything(), "admin-1", "settings", "manage_settings");
    expect(payload.enabled).toBe(false);
    expect(payload.recipients).toEqual(["claims@example.com"]);
    expect(payload.gmailConfigured).toBe(true);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("rejects an arbitrary test recipient and sends only to the configured address", async () => {
    const { POST } = await import("@/app/api/settings/automatic-reports/damage-test-send/route");
    const rejected = await POST(new Request("http://localhost/api/settings/automatic-reports/damage-test-send", {
      method: "POST",
      body: JSON.stringify({ recipients: ["attacker@example.com"], to: "attacker@example.com" }),
    }));
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toEqual({ error: "Test send does not accept recipient overrides." });
    expect(sendEmailMock).not.toHaveBeenCalled();

    const accepted = await POST(new Request("http://localhost/api/settings/automatic-reports/damage-test-send", {
      method: "POST",
      body: JSON.stringify({}),
    }));
    const payload = await accepted.json();
    expect(accepted.status).toBe(200);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(sendEmailMock.mock.calls[0]?.[0].to).toEqual(["claims@example.com"]);
    expect(sendEmailMock.mock.calls[0]?.[0].subject.startsWith("[TEST]")).toBe(true);
    expect(sendEmailMock.mock.calls[0]?.[0].text).toContain("THIS IS A TEST EMAIL");
    expect(payload.sendKind).toBe("test");
    expect(payload.occurrenceKey.startsWith("test:")).toBe(true);
    expect(payload.occurrenceKey.includes("vessel_trailer:")).toBe(false);
    expect(recordDamageReportTestSendMock.mock.calls[0]?.[0].occurrenceKey.startsWith("test:")).toBe(true);
    expect(recordDamageReportTestSendMock.mock.calls[0]?.[0].status).toBe("claimed");
  });
});
