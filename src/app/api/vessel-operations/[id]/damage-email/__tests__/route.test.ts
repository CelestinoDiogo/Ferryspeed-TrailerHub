import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const operationId = "11111111-1111-4111-8111-111111111111";
const vesselTrailerId = "22222222-2222-4222-8222-222222222222";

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

const mocks = vi.hoisted(() => ({
  sendEmail: vi.fn(),
  isGmailConfigured: vi.fn(() => true),
  getDamageReportRecipient: vi.fn(() => ["claims@example.com"]),
  isUncertainEmailSubmission: vi.fn((error: { submission?: string } | null) => error?.submission === "uncertain"),
  toPublicEmailErrorCode: vi.fn(() => "provider"),
  readScheduledDamageReportClaim: vi.fn(),
  claimDamageReportSend: vi.fn(),
  completeOwnedDamageReportClaim: vi.fn(),
  requireRbacPermission: vi.fn(),
  history: [] as Array<{ id: string; delivery_status: string }>,
  writes: [] as string[],
}));

vi.mock("@/lib/supabase-route-client", () => ({
  SupabaseRouteAuthError,
  SupabaseRouteNotFoundError,
  getRouteBearerToken: () => "test-token",
  createAuthenticatedRouteSupabaseClient: () => ({
    from: (table: string) => createQuery(table),
  }),
  requireAuthenticatedRouteUser: vi.fn(async () => ({ id: "user-1", email: "operator@example.com", user_metadata: {} })),
  requireReadableVesselOperation: vi.fn(async () => ({ id: operationId })),
}));

vi.mock("@/lib/rbac/route", () => ({
  RbacPermissionError,
  bootstrapCurrentUserRole: vi.fn(async () => undefined),
  requireRbacPermission: mocks.requireRbacPermission,
}));

vi.mock("@/lib/email/gmail-provider", () => ({
  EmailProviderError: class EmailProviderError extends Error {
    status: number;
    submission: string;

    constructor(message: string, status = 502, _kind?: string, _code?: string, submission = "not_submitted") {
      super(message);
      this.status = status;
      this.submission = submission;
    }
  },
  isGmailConfigured: mocks.isGmailConfigured,
  getDamageReportRecipient: mocks.getDamageReportRecipient,
  isUncertainEmailSubmission: mocks.isUncertainEmailSubmission,
  toPublicEmailErrorCode: mocks.toPublicEmailErrorCode,
  sendEmail: mocks.sendEmail,
}));

vi.mock("@/lib/reports/automatic-damage-report", () => ({
  readScheduledDamageReportClaim: mocks.readScheduledDamageReportClaim,
  claimDamageReportSend: mocks.claimDamageReportSend,
  completeOwnedDamageReportClaim: mocks.completeOwnedDamageReportClaim,
}));

const createQuery = (table: string) => {
  const filters: Record<string, string> = {};
  const builder = {
    select() {
      return builder;
    },
    eq(column: string, value: string) {
      filters[column] = value;
      return builder;
    },
    order() {
      return builder;
    },
    limit() {
      return builder;
    },
    insert(row: { delivery_status: string }) {
      mocks.writes.push(`${table}.insert`);
      mocks.history.unshift({ id: `history-${mocks.history.length + 1}`, delivery_status: row.delivery_status });
      return Promise.resolve({ error: null });
    },
    update() {
      mocks.writes.push(`${table}.update`);
      return builder;
    },
    delete() {
      mocks.writes.push(`${table}.delete`);
      return builder;
    },
    maybeSingle: async () => {
      if (table === "operational_email_send_history") {
        if (filters.delivery_status === "sent") {
          const sent = mocks.history.find((row) => row.delivery_status === "sent");
          return { data: sent ? { id: sent.id } : null, error: null };
        }

        const latest = mocks.history[0] ?? null;
        return {
          data: latest
            ? {
                id: latest.id,
                delivery_status: latest.delivery_status,
                sent_at: null,
                sent_by: null,
                subject: "Damage Report",
                recipients: ["claims@example.com"],
                provider_message_id: null,
              }
            : null,
          error: null,
        };
      }

      if (table === "vessel_operations") {
        return { data: { id: operationId, vessel_name: "ISLANDER", sailing_reference: "GY-100" }, error: null };
      }

      if (table === "vessel_operation_trailers") {
        return {
          data: {
            id: vesselTrailerId,
            vessel_operation_id: operationId,
            trailer_number: "T100",
            customer: "Ferryspeed",
            booking_reference: "BK-100",
            has_damage: true,
            inspection_completed_at: "2026-10-24T12:00:00.000Z",
            planning_notes: "Saved during discharge",
          },
          error: null,
        };
      }

      if (table === "vessel_inspection_damages") {
        return {
          data: {
            damage_type: "Dent",
            damage_location: "Door",
            severity: "minor",
            description: "Dent on the door",
            recorded_at: "2026-10-24T12:00:00.000Z",
            recorded_by: "Operator",
          },
          error: null,
        };
      }

      return { data: null, error: null };
    },
    then(onFulfilled: (value: { data: unknown; error: null }) => unknown, onRejected?: (reason: unknown) => unknown) {
      const value = table === "vessel_inspection_photos" ? { data: [], error: null } : { data: null, error: null };
      return Promise.resolve(value).then(onFulfilled, onRejected);
    },
  };

  return builder;
};

const postDamageEmail = async (body: Record<string, unknown>) => {
  const { POST } = await import("@/app/api/vessel-operations/[id]/damage-email/route");
  return POST(
    new Request(`http://localhost/api/vessel-operations/${operationId}/damage-email`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: operationId }) },
  );
};

describe("manual damage email route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.history.splice(0, mocks.history.length);
    mocks.writes.splice(0, mocks.writes.length);
    mocks.isUncertainEmailSubmission.mockImplementation((error: { submission?: string } | null) => error?.submission === "uncertain");
    mocks.isGmailConfigured.mockReturnValue(true);
    mocks.getDamageReportRecipient.mockReturnValue(["claims@example.com"]);
    mocks.isUncertainEmailSubmission.mockReturnValue(false);
    mocks.readScheduledDamageReportClaim.mockResolvedValue(null);
    mocks.claimDamageReportSend.mockResolvedValue({
      ok: true,
      claim: { id: "claim-1", claimedAt: new Date().toISOString() },
    });
    mocks.completeOwnedDamageReportClaim.mockResolvedValue("updated");
    mocks.requireRbacPermission.mockResolvedValue(undefined);
    mocks.sendEmail.mockResolvedValue({
      subject: "Damage Report — T100 — ISLANDER",
      recipients: ["claims@example.com"],
      cc: [],
      providerMessageId: "gmail-1",
    });
  });

  it("rejects a send when the operator cannot edit vessel operations", async () => {
    mocks.requireRbacPermission.mockRejectedValue(new RbacPermissionError("Not allowed to edit vessel operations.", 403));

    const response = await postDamageEmail({ vesselTrailerId });

    expect(response.status).toBe(403);
    expect(mocks.claimDamageReportSend).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.writes).toEqual([]);
  });

  it("sends the saved inspection damage without changing inspection records", async () => {
    const response = await postDamageEmail({ vesselTrailerId });

    expect(response.status).toBe(200);
    expect(mocks.claimDamageReportSend).toHaveBeenCalledWith({
      vesselTrailerId,
      mode: "manual",
      resend: false,
      acknowledgeUncertain: false,
    });
    expect(mocks.sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: ["claims@example.com"],
      subject: "Damage Report — T100 — ISLANDER",
      text: expect.stringContaining("Dent on the door"),
      signal: expect.any(AbortSignal),
    }));
    expect(mocks.completeOwnedDamageReportClaim).toHaveBeenCalledWith(expect.objectContaining({ outcome: "sent" }));
    expect(mocks.writes).toEqual(["operational_email_send_history.insert"]);
  });

  it("requires resend confirmation after a successful delivery is recorded", async () => {
    mocks.history.push({ id: "history-sent", delivery_status: "sent" });

    const blocked = await postDamageEmail({ vesselTrailerId });
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toMatchObject({ alreadySent: true });
    expect(mocks.claimDamageReportSend).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();

    const resent = await postDamageEmail({ vesselTrailerId, resend: true });
    expect(resent.status).toBe(200);
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
  });

  it("blocks an uncertain automatic claim until it is explicitly acknowledged", async () => {
    mocks.readScheduledDamageReportClaim.mockResolvedValue({ status: "claimed", providerMessageId: "gmail-accepted" });

    const blocked = await postDamageEmail({ vesselTrailerId, resend: true });
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toMatchObject({ uncertain: true, alreadySent: false });
    expect(mocks.claimDamageReportSend).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();

    const acknowledged = await postDamageEmail({ vesselTrailerId, acknowledgeUncertain: true });
    expect(acknowledged.status).toBe(200);
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
  });

  it("allows a failed automatic report to be sent manually without acknowledgement", async () => {
    mocks.readScheduledDamageReportClaim.mockResolvedValue({ status: "failed", providerMessageId: null });
    mocks.history.push({ id: "history-failed", delivery_status: "failed" });

    const response = await postDamageEmail({ vesselTrailerId });

    expect(response.status).toBe(200);
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    expect(mocks.writes).toEqual(["operational_email_send_history.insert"]);
  });

  it("rejects a second manual send while the first claim is still in progress", async () => {
    let claimed = false;
    mocks.claimDamageReportSend.mockImplementation(async () => {
      if (claimed) {
        return { ok: false, reason: "conflict" };
      }

      claimed = true;
      return { ok: true, claim: { id: "claim-1", claimedAt: new Date().toISOString() } };
    });
    const pending: Array<(value: unknown) => void> = [];
    mocks.sendEmail.mockImplementation(
      () =>
        new Promise((resolve) => {
          pending.push(resolve);
        }),
    );

    const first = postDamageEmail({ vesselTrailerId });
    const second = postDamageEmail({ vesselTrailerId });
    await vi.waitFor(() => expect(mocks.sendEmail).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(mocks.claimDamageReportSend).toHaveBeenCalledTimes(2));

    for (const resolve of pending) {
      resolve({
        subject: "Damage Report — T100 — ISLANDER",
        recipients: ["claims@example.com"],
        cc: [],
        providerMessageId: "gmail-1",
      });
    }

    const [firstResponse, secondResponse] = await Promise.all([first, second]);
    expect(firstResponse.status).toBe(200);
    expect(secondResponse.status).toBe(409);
    expect(await secondResponse.json()).toMatchObject({ inProgress: true });
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
  });

  it("lets only one confirmed resend claim a sent report", async () => {
    mocks.history.push({ id: "history-sent", delivery_status: "sent" });
    let claimed = false;
    mocks.claimDamageReportSend.mockImplementation(async () => {
      if (claimed) {
        return { ok: false, reason: "conflict" };
      }

      claimed = true;
      return { ok: true, claim: { id: "claim-resend", claimedAt: new Date().toISOString() } };
    });

    const [first, second] = await Promise.all([
      postDamageEmail({ vesselTrailerId, resend: true }),
      postDamageEmail({ vesselTrailerId, resend: true }),
    ]);
    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([200, 409]);
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    expect(mocks.claimDamageReportSend).toHaveBeenCalledWith(expect.objectContaining({ mode: "manual", resend: true }));
  });

  it("does not send when the claim function or service client is unavailable", async () => {
    mocks.claimDamageReportSend.mockResolvedValue({ ok: false, reason: "unavailable" });

    const response = await postDamageEmail({ vesselTrailerId });

    expect(response.status).toBe(503);
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.writes).toEqual([]);
  });

  it("does not submit to Gmail when the claimed lease can no longer cover the send", async () => {
    mocks.claimDamageReportSend.mockResolvedValue({
      ok: true,
      claim: { id: "claim-expired", claimedAt: new Date(Date.now() - 10 * 60 * 1000).toISOString() },
    });

    const response = await postDamageEmail({ vesselTrailerId });

    expect(response.status).toBe(502);
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.completeOwnedDamageReportClaim).not.toHaveBeenCalled();
    expect(mocks.writes).toEqual([]);
  });

  it("leaves an uncertain Gmail result claimed and does not record success", async () => {
    const { EmailProviderError } = await import("@/lib/email/gmail-provider");
    const rejected = new EmailProviderError("The email outcome could not be confirmed. Please check before trying again.", 502, "provider", "provider", "uncertain");
    mocks.isUncertainEmailSubmission.mockImplementation((error: { submission?: string } | null) => error?.submission === "uncertain");
    mocks.sendEmail.mockRejectedValue(rejected);

    const response = await postDamageEmail({ vesselTrailerId });

    expect(mocks.isUncertainEmailSubmission.mock.calls[0]?.[0]).toMatchObject({ submission: "uncertain" });
    expect(response.status).toBe(502);
    expect(mocks.completeOwnedDamageReportClaim).not.toHaveBeenCalled();
    expect(mocks.writes).toEqual([]);
  });

  it("does not record success when completion loses the claim", async () => {
    mocks.completeOwnedDamageReportClaim.mockResolvedValue("lost");
    mocks.isUncertainEmailSubmission.mockImplementation((error: { submission?: string } | null) => error?.submission === "uncertain");

    const response = await postDamageEmail({ vesselTrailerId });

    expect(response.status).toBe(502);
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    expect(mocks.completeOwnedDamageReportClaim).toHaveBeenCalledTimes(1);
    expect(mocks.completeOwnedDamageReportClaim).toHaveBeenCalledWith(expect.objectContaining({ outcome: "sent" }));
    expect(mocks.writes).toEqual([]);
  });

  it("does not send a historical failed report when the manual claim loses", async () => {
    mocks.readScheduledDamageReportClaim.mockResolvedValue({ status: "failed", providerMessageId: null });
    mocks.history.push({ id: "history-failed", delivery_status: "failed" });
    mocks.claimDamageReportSend.mockResolvedValue({ ok: false, reason: "conflict" });

    const response = await postDamageEmail({ vesselTrailerId });

    expect(response.status).toBe(409);
    expect(mocks.claimDamageReportSend).toHaveBeenCalledWith({
      vesselTrailerId,
      mode: "manual",
      resend: false,
      acknowledgeUncertain: false,
    });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });
});
