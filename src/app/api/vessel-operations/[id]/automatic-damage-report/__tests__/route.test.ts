import { beforeEach, describe, expect, it, vi } from "vitest";

const getRouteBearerTokenMock = vi.fn();
const createAuthenticatedRouteSupabaseClientMock = vi.fn();
const requireAuthenticatedRouteUserMock = vi.fn();
const bootstrapCurrentUserRoleMock = vi.fn();
const requireRbacPermissionMock = vi.fn();
const requireReadableVesselOperationMock = vi.fn();
const dispatchAutomaticDamageReportMock = vi.fn();

class SupabaseRouteAuthError extends Error {
  status: number;

  constructor(message: string, status = 401) {
    super(message);
    this.status = status;
  }
}

class SupabaseRouteNotFoundError extends Error {
  status: number;

  constructor(message: string, status = 404) {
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
  SupabaseRouteNotFoundError,
  getRouteBearerToken: getRouteBearerTokenMock,
  createAuthenticatedRouteSupabaseClient: createAuthenticatedRouteSupabaseClientMock,
  requireAuthenticatedRouteUser: requireAuthenticatedRouteUserMock,
  requireReadableVesselOperation: requireReadableVesselOperationMock,
}));

vi.mock("@/lib/rbac/route", () => ({
  RbacPermissionError,
  bootstrapCurrentUserRole: bootstrapCurrentUserRoleMock,
  requireRbacPermission: requireRbacPermissionMock,
}));

vi.mock("@/lib/reports/automatic-damage-report", () => ({
  dispatchAutomaticDamageReport: dispatchAutomaticDamageReportMock,
}));

const operationId = "11111111-1111-4111-8111-111111111111";
const vesselTrailerId = "22222222-2222-4222-8222-222222222222";

describe("automatic damage report route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getRouteBearerTokenMock.mockReturnValue("test-token");
    createAuthenticatedRouteSupabaseClientMock.mockReturnValue({ from: vi.fn() });
    requireAuthenticatedRouteUserMock.mockResolvedValue({ id: "user-1", email: "operator@example.com", user_metadata: {} });
    bootstrapCurrentUserRoleMock.mockResolvedValue(undefined);
    requireRbacPermissionMock.mockResolvedValue(undefined);
    requireReadableVesselOperationMock.mockResolvedValue({ id: operationId });
    dispatchAutomaticDamageReportMock.mockResolvedValue({ outcome: "disabled" });
  });

  it("rejects a request body that tries to choose a recipient", async () => {
    const { POST } = await import("@/app/api/vessel-operations/[id]/automatic-damage-report/route");
    const response = await POST(
      new Request(`http://localhost/api/vessel-operations/${operationId}/automatic-damage-report`, {
        method: "POST",
        body: JSON.stringify({ vesselTrailerId, recipients: ["attacker@example.com"] }),
      }),
      { params: Promise.resolve({ id: operationId }) },
    );

    expect(response.status).toBe(400);
    expect(dispatchAutomaticDamageReportMock).not.toHaveBeenCalled();
  });

  it("returns a failed email outcome without a failed HTTP status", async () => {
    dispatchAutomaticDamageReportMock.mockResolvedValueOnce({ outcome: "failed", errorCode: "provider" });
    const { POST } = await import("@/app/api/vessel-operations/[id]/automatic-damage-report/route");
    const response = await POST(
      new Request(`http://localhost/api/vessel-operations/${operationId}/automatic-damage-report`, {
        method: "POST",
        body: JSON.stringify({ vesselTrailerId }),
      }),
      { params: Promise.resolve({ id: operationId }) },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ outcome: "failed", errorCode: "provider" });
    expect(dispatchAutomaticDamageReportMock).toHaveBeenCalledWith({
      vesselOperationId: operationId,
      vesselTrailerId,
      sentBy: "operator@example.com",
    });
  });
});
