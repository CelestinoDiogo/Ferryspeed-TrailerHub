import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const getRouteBearerTokenMock = vi.fn();
const createAuthenticatedRouteSupabaseClientMock = vi.fn();
const requireAuthenticatedRouteUserMock = vi.fn();
const bootstrapCurrentUserRoleMock = vi.fn();
const requireRbacPermissionMock = vi.fn();
const loadDailyOperationsReportMock = vi.fn();
const readDailyOperationsConfigMock = vi.fn();
const sendEmailMock = vi.fn();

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

vi.mock("@/lib/reports/daily-operations-report-query", () => ({
  loadDailyOperationsReport: loadDailyOperationsReportMock,
}));

vi.mock("@/lib/reports/daily-operations-config", () => ({
  readDailyOperationsConfig: readDailyOperationsConfigMock,
  formatDailyOperationsHour: (hour: number | null) => (hour === null ? "Not configured" : `${String(hour).padStart(2, "0")}:00 Europe/Guernsey`),
}));

vi.mock("@/lib/email/gmail-provider", () => ({
  sendEmail: sendEmailMock,
  EmailProviderError: class EmailProviderError extends Error {
    status = 502;
  },
}));

const report = {
  reportDate: "2026-10-04",
  arrivals: 1,
  departures: 0,
  deliveries: 0,
  outstandingCollections: 0,
  compoundOccupied: 1,
  compoundCapacity: 80,
  compoundOccupancyPercent: 1,
  availableEmpty: 1,
  loaded: 0,
  maintenance: 0,
  awaitingPosition: 0,
  stoppedMoreThanThreeDays: 0,
  vesselOperations: [],
};

const previewSource = readFileSync(
  path.resolve(process.cwd(), "src/app/api/settings/automatic-reports/preview/route.ts"),
  "utf8",
);

describe("Daily Operations preview and test send", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getRouteBearerTokenMock.mockReturnValue("test-token");
    createAuthenticatedRouteSupabaseClientMock.mockReturnValue({ from: vi.fn() });
    requireAuthenticatedRouteUserMock.mockResolvedValue({ id: "admin-1" });
    bootstrapCurrentUserRoleMock.mockResolvedValue(undefined);
    requireRbacPermissionMock.mockResolvedValue(undefined);
    loadDailyOperationsReportMock.mockResolvedValue(report);
    readDailyOperationsConfigMock.mockReturnValue({
      enabled: false,
      hour: 7,
      timezone: "Europe/Guernsey",
      recipients: ["ops@example.com"],
      recipientsError: null,
    });
    sendEmailMock.mockResolvedValue({
      providerMessageId: "gmail-1",
      recipients: ["ops@example.com"],
      cc: [],
      bcc: [],
      subject: "[TEST] Ferryspeed TrailerHub — Daily Operations Report — 04 Oct 2026",
      body: "test",
    });
  });

  it("previews the report for an administrator without sending email", async () => {
    expect(previewSource).not.toContain("sendEmail");
    const { GET } = await import("@/app/api/settings/automatic-reports/preview/route");
    const response = await GET(new Request("http://localhost/api/settings/automatic-reports/preview"));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(requireRbacPermissionMock).toHaveBeenCalledWith(expect.anything(), "admin-1", "settings", "manage_settings");
    expect(payload.enabled).toBe(false);
    expect(payload.preview.subject).toContain("Daily Operations Report");
    expect(payload.preview.subject.startsWith("[TEST]")).toBe(false);
    expect(payload.preview.text).toContain("Arrivals: 1");
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("rejects a supervisor preview", async () => {
    requireRbacPermissionMock.mockRejectedValueOnce(new RbacPermissionError("You do not have permission to perform this action.", 403));
    const { GET } = await import("@/app/api/settings/automatic-reports/preview/route");
    const response = await GET(new Request("http://localhost/api/settings/automatic-reports/preview"));

    expect(response.status).toBe(403);
    expect(loadDailyOperationsReportMock).not.toHaveBeenCalled();
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("sends a test email only to configured recipients", async () => {
    const { POST } = await import("@/app/api/settings/automatic-reports/test-send/route");
    const response = await POST(
      new Request("http://localhost/api/settings/automatic-reports/test-send", {
        method: "POST",
        body: JSON.stringify({}),
      }),
    );
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(requireRbacPermissionMock).toHaveBeenCalledWith(expect.anything(), "admin-1", "settings", "manage_settings");
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(sendEmailMock.mock.calls[0][0].to).toEqual(["ops@example.com"]);
    expect(sendEmailMock.mock.calls[0][0].subject.startsWith("[TEST] ")).toBe(true);
    expect(sendEmailMock.mock.calls[0][0].text.startsWith("THIS IS A TEST EMAIL.")).toBe(true);
    expect(sendEmailMock.mock.calls[0][0].attachments).toBeUndefined();
    expect(payload.sendKind).toBe("test");
    expect(payload.occurrenceKey.startsWith("test:")).toBe(true);
    expect(payload.occurrenceKey).not.toBe(report.reportDate);
  });

  it("rejects a supervisor test send before loading or sending", async () => {
    requireRbacPermissionMock.mockRejectedValueOnce(new RbacPermissionError("You do not have permission to perform this action.", 403));
    const { POST } = await import("@/app/api/settings/automatic-reports/test-send/route");
    const response = await POST(
      new Request("http://localhost/api/settings/automatic-reports/test-send", {
        method: "POST",
        body: JSON.stringify({}),
      }),
    );

    expect(response.status).toBe(403);
    expect(loadDailyOperationsReportMock).not.toHaveBeenCalled();
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("rejects a caller-supplied recipient and does not send", async () => {
    const { POST } = await import("@/app/api/settings/automatic-reports/test-send/route");
    const response = await POST(
      new Request("http://localhost/api/settings/automatic-reports/test-send", {
        method: "POST",
        body: JSON.stringify({ recipients: ["intruder@example.com"] }),
      }),
    );

    expect(response.status).toBe(400);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("does not send when recipients are not configured", async () => {
    readDailyOperationsConfigMock.mockReturnValueOnce({
      enabled: false,
      hour: null,
      timezone: "Europe/Guernsey",
      recipients: [],
      recipientsError: null,
    });
    const { POST } = await import("@/app/api/settings/automatic-reports/test-send/route");
    const response = await POST(
      new Request("http://localhost/api/settings/automatic-reports/test-send", {
        method: "POST",
        body: JSON.stringify({}),
      }),
    );

    expect(response.status).toBe(412);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });
});
