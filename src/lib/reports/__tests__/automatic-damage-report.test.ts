import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { EmailProviderError, type SendEmailInput } from "@/lib/email/gmail-provider";
import {
  deliverAutomaticDamageReportAfterCompletion,
  dispatchAutomaticDamageReport,
  recordDamageReportTestSend,
  type AutomaticDamageReportStore,
  type DamageHistoryInsert,
  type DamageReportLoadedContext,
} from "@/lib/reports/automatic-damage-report";
import { createTestOccurrenceKey, damageReportOccurrenceKey, decideScheduledSend } from "@/lib/reports/automatic-report-send-log";
import { readDamageReportAutoConfig } from "@/lib/reports/damage-report-auto-config";
import { buildDamageReportTestMessage, selectCurrentDamageRow } from "@/lib/reports/damage-report-email";

const operationId = "11111111-1111-4111-8111-111111111111";
const vesselTrailerId = "22222222-2222-4222-8222-222222222222";
const photoPrefix = `vessel-inspections/${operationId}/${vesselTrailerId}`;

const enabledConfig = {
  enabled: true,
  recipients: ["claims@example.com"],
  recipientsError: null,
  gmailConfigured: true,
};

const damageContext = (): DamageReportLoadedContext => ({
  completed: true,
  hasDamage: true,
  trailerNumber: "DDF14",
  vesselName: "ISLANDER",
  voyageReference: "V-10",
  customer: "Ferryspeed",
  bookingReference: "BK1",
  inspectionCompletedAt: "2026-10-05T11:00:00.000Z",
  planningNotes: "Checked on the ramp.",
  damages: [
    {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      damage_type: "scratch",
      damage_location: "rear",
      severity: "minor",
      description: "Old scratch",
      recorded_at: "2026-10-01T10:00:00.000Z",
      recorded_by: "Earlier operator",
    },
    {
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      damage_type: "tear",
      damage_location: "door",
      severity: "moderate",
      description: "Rear door torn",
      recorded_at: "2026-10-05T10:00:00.000Z",
      recorded_by: "Inspector",
    },
  ],
  photos: [
    {
      id: "damage-photo",
      vessel_trailer_id: vesselTrailerId,
      vessel_operation_id: operationId,
      category: "damage",
      storage_path: `${photoPrefix}/damage.jpg`,
      file_name: "door.jpg",
    },
    {
      id: "inspection-photo",
      vessel_trailer_id: vesselTrailerId,
      vessel_operation_id: operationId,
      category: "inspection",
      storage_path: `${photoPrefix}/inspection.jpg`,
      file_name: "general.jpg",
    },
    {
      id: "temperature-photo",
      vessel_trailer_id: vesselTrailerId,
      vessel_operation_id: operationId,
      category: "temperature",
      storage_path: `${photoPrefix}/temp.jpg`,
      file_name: "temp.jpg",
    },
  ],
});

const createHarness = (options?: {
  context?: DamageReportLoadedContext | null;
  config?: typeof enabledConfig;
  failSend?: boolean;
  failAttachment?: boolean;
}) => {
  const claims = new Map<string, { id: string; status: "claimed" | "sent" | "failed"; errorCode: string | null }>();
  const history: DamageHistoryInsert[] = [];
  const store: AutomaticDamageReportStore = {
    async findScheduledClaim(occurrenceKey) {
      const row = claims.get(occurrenceKey);
      if (!row) {
        return null;
      }

      return {
        reportKey: "damage_report",
        occurrenceKey,
        sendKind: "scheduled",
        status: row.status,
      };
    },
    async claimScheduled(occurrenceKey) {
      if (claims.has(occurrenceKey)) {
        return { ok: false, conflict: true };
      }

      const id = `claim-${claims.size + 1}`;
      claims.set(occurrenceKey, { id, status: "claimed", errorCode: null });
      return { ok: true, id };
    },
    async markSent(id, providerMessageId) {
      for (const [key, row] of claims) {
        if (row.id === id) {
          claims.set(key, { ...row, status: "sent", errorCode: providerMessageId ? null : null });
        }
      }
    },
    async markFailed(id, errorCode) {
      for (const [key, row] of claims) {
        if (row.id === id) {
          claims.set(key, { ...row, status: "failed", errorCode });
        }
      }
    },
    async loadContext() {
      return options?.context === undefined ? damageContext() : options.context;
    },
    async downloadAttachment(storagePath) {
      if (options?.failAttachment) {
        return null;
      }

      return storagePath.endsWith("damage.jpg") ? new Uint8Array([1, 2, 3]) : null;
    },
    async insertHistory(row) {
      history.push(row);
    },
  };

  const send = vi.fn(async (input: SendEmailInput) => {
    if (options?.failSend) {
      throw new EmailProviderError("The email could not be sent. Please try again.", 502, "provider");
    }

    return {
      providerMessageId: "gmail-1",
      recipients: input.to,
      cc: input.cc ?? [],
      subject: input.subject,
    };
  });

  const dispatch = (sentBy = "Inspector") =>
    dispatchAutomaticDamageReport(
      { vesselOperationId: operationId, vesselTrailerId, sentBy },
      {
        readConfig: () => options?.config ?? enabledConfig,
        createStore: () => store,
        send,
      },
    );

  return { claims, history, send, dispatch };
};

describe("automatic damage report dispatch", () => {
  it("sends after a completed damaged inspection when enabled", async () => {
    const harness = createHarness();
    const result = await harness.dispatch();

    expect(result).toEqual({ outcome: "sent", providerMessageId: "gmail-1" });
    expect(harness.send).toHaveBeenCalledTimes(1);
    const message = harness.send.mock.calls[0]?.[0];
    expect(message?.to).toEqual(["claims@example.com"]);
    expect(message?.subject).toBe("Damage Report — DDF14 — ISLANDER");
    expect(message?.text).toContain("Rear door torn");
    expect(message?.text).not.toContain("Reviewed wording");
    expect(message?.text).not.toContain("Old scratch");
    expect(harness.history[0]?.delivery_status).toBe("sent");
    expect(harness.history[0]?.provider_message_id).toBe("gmail-1");
  });

  it("does not send for a progress save", async () => {
    const dispatch = vi.fn();
    const inspection = { ok: true, message: "progress saved" };
    const result = await deliverAutomaticDamageReportAfterCompletion(
      inspection,
      {
        complete: false,
        hasDamage: true,
        vesselOperationId: operationId,
        vesselTrailerId,
        sentBy: "Inspector",
      },
      dispatch,
    );

    expect(dispatch).not.toHaveBeenCalled();
    expect(result).toBe(inspection);
  });

  it("does not send a completed inspection without damage", async () => {
    const dispatch = vi.fn();
    const inspection = { ok: true, message: "completed" };
    const gated = await deliverAutomaticDamageReportAfterCompletion(
      inspection,
      {
        complete: true,
        hasDamage: false,
        vesselOperationId: operationId,
        vesselTrailerId,
        sentBy: "Inspector",
      },
      dispatch,
    );
    expect(dispatch).not.toHaveBeenCalled();
    expect(gated.ok).toBe(true);

    const context = damageContext();
    context.hasDamage = false;
    const harness = createHarness({ context });
    const result = await harness.dispatch();
    expect(result).toEqual({ outcome: "skipped", reason: "no_damage" });
    expect(harness.send).not.toHaveBeenCalled();
    expect(harness.claims.size).toBe(0);
  });

  it("does not send when the flag is not exactly true", async () => {
    const harness = createHarness({
      config: { ...enabledConfig, enabled: false },
    });
    const result = await harness.dispatch();
    expect(result).toEqual({ outcome: "disabled" });
    expect(harness.send).not.toHaveBeenCalled();
    expect(harness.claims.size).toBe(0);
    expect(readDamageReportAutoConfig({ DAMAGE_REPORT_AUTO_ENABLED: "TRUE" } as unknown as NodeJS.ProcessEnv).enabled).toBe(false);
    expect(readDamageReportAutoConfig({ DAMAGE_REPORT_AUTO_ENABLED: "true", DAMAGE_REPORT_TO_EMAIL: "claims@example.com" } as unknown as NodeJS.ProcessEnv).enabled).toBe(true);
  });

  it("does not send a second automatic email for the same vessel trailer", async () => {
    const harness = createHarness();
    await harness.dispatch();
    const second = await harness.dispatch();

    expect(second).toEqual({ outcome: "skipped", reason: "already_recorded" });
    expect(harness.send).toHaveBeenCalledTimes(1);
    expect(damageReportOccurrenceKey(vesselTrailerId)).toBe(`vessel_trailer:${vesselTrailerId}`);
  });

  it("leaves the inspection successful when Gmail fails and does not retry the failed occurrence", async () => {
    const harness = createHarness({ failSend: true });
    const inspection = { ok: true, message: "DDF14 inspection completed." };
    const dispatch = vi.fn(async () => harness.dispatch());
    const result = await deliverAutomaticDamageReportAfterCompletion(
      inspection,
      {
        complete: true,
        hasDamage: true,
        vesselOperationId: operationId,
        vesselTrailerId,
        sentBy: "Inspector",
      },
      dispatch,
    );

    expect(result).toEqual(inspection);
    expect(result.ok).toBe(true);
    const first = await dispatch.mock.results[0]?.value;
    expect(first).toEqual({ outcome: "failed", errorCode: "provider" });
    expect(harness.history[0]?.delivery_status).toBe("failed");
    expect(harness.history[0]?.error_code).toBe("provider");
    expect([...harness.claims.values()][0]?.status).toBe("failed");

    const retry = await harness.dispatch();
    expect(retry).toEqual({ outcome: "skipped", reason: "already_recorded" });
    expect(harness.send).toHaveBeenCalledTimes(1);
    expect(decideScheduledSend({
      reportKey: "damage_report",
      occurrenceKey: damageReportOccurrenceKey(vesselTrailerId),
      sendKind: "scheduled",
      status: "failed",
    })).toBe("skip");
  });

  it("still returns the inspection result when dispatch throws", async () => {
    const inspection = { ok: true, message: "saved" };
    const result = await deliverAutomaticDamageReportAfterCompletion(
      inspection,
      {
        complete: true,
        hasDamage: true,
        vesselOperationId: operationId,
        vesselTrailerId,
        sentBy: "Inspector",
      },
      async () => {
        throw new Error("refresh token leaked");
      },
    );

    expect(result).toBe(inspection);
  });

  it("attaches persisted damage photos and still sends when none are stored", async () => {
    const withPhotos = createHarness();
    await withPhotos.dispatch();
    const attachments = withPhotos.send.mock.calls[0]?.[0].attachments ?? [];
    expect(attachments.map((attachment) => attachment.filename)).toEqual(["door.jpg"]);
    expect(withPhotos.history[0]?.photo_ids).toEqual(["damage-photo"]);

    const context = damageContext();
    context.photos = [];
    const withoutPhotos = createHarness({ context });
    const result = await withoutPhotos.dispatch();
    expect(result.outcome).toBe("sent");
    expect(withoutPhotos.send.mock.calls[0]?.[0].attachments).toEqual([]);
  });

  it("does not send or record success when a selected damage photo is missing", async () => {
    const harness = createHarness({ failAttachment: true });
    const result = await harness.dispatch();
    expect(result).toEqual({ outcome: "failed", errorCode: "provider" });
    expect(harness.send).not.toHaveBeenCalled();
    expect(harness.history[0]?.delivery_status).toBe("failed");
  });

  it("selects the latest damage row when more than one remains", () => {
    const selected = selectCurrentDamageRow([
      { id: "b", recorded_at: "2026-10-05T10:00:00.000Z", description: "new" },
      { id: "a", recorded_at: "2026-10-01T10:00:00.000Z", description: "old" },
      { id: "c", recorded_at: "2026-10-05T10:00:00.000Z", description: "same time, later id" },
    ]);
    expect(selected?.id).toBe("c");
  });

  it("keeps manual damage email resend behavior and does not depend on OpenAI", () => {
    const manual = readFileSync(path.resolve(process.cwd(), "src/app/api/vessel-operations/[id]/damage-email/route.ts"), "utf8");
    const automatic = readFileSync(path.resolve(process.cwd(), "src/lib/reports/automatic-damage-report.ts"), "utf8");
    const mobile = readFileSync(path.resolve(process.cwd(), "src/lib/mobile/mobile-actions-service.ts"), "utf8");
    const boatCheck = readFileSync(path.resolve(process.cwd(), "src/app/dashboard/vessel-operations/[id]/boat-check/[vesselTrailerId]/page.tsx"), "utf8");
    const vesselHook = readFileSync(path.resolve(process.cwd(), "src/app/dashboard/vessel-operations/[id]/hooks/use-vessel-operation.ts"), "utf8");

    const postStart = manual.indexOf("export async function POST");
    const putStart = manual.indexOf("export async function PUT");
    const post = manual.slice(postStart, putStart);
    expect(post).toContain("maybeSingle()");
    expect(post).toContain("alreadySent: true");
    expect(post).toContain("payload.resend");
    expect(post).toContain("Confirm resend to send again");
    expect(post).not.toContain("dispatchAutomaticDamageReport");
    expect(automatic).toContain('email_kind: "damage_report"');
    expect(automatic).not.toContain("openai");
    expect(automatic).not.toContain("draftDamageEmailWording");
    expect(automatic).not.toContain("nodemailer");
    expect(automatic).not.toContain("smtp");

    const progressStart = mobile.indexOf("const runSaveInspectionProgress");
    const completeStart = mobile.indexOf("const runCompleteInspection");
    const confirmStart = mobile.indexOf("const runConfirmDeparture");
    expect(mobile.slice(progressStart, completeStart)).not.toContain("deliverAutomaticDamageReportAfterCompletion");
    const completion = mobile.slice(completeStart, confirmStart);
    expect(completion.indexOf("persistInspection")).toBeLessThan(completion.indexOf("deliverAutomaticDamageReportAfterCompletion"));
    expect(completion).toContain("complete: true");

    const saveStart = boatCheck.indexOf("const handleSaveInspection");
    const saveEnd = boatCheck.indexOf("const requestDamageEmailApi");
    const saveSlice = boatCheck.slice(saveStart, saveEnd);
    expect(saveSlice).toContain("requestAutomaticDamageReport");
    expect(saveSlice).not.toContain("damage-email");
    expect(saveSlice.indexOf("has_damage: hasDamage")).toBeLessThan(saveSlice.indexOf("await requestAutomaticDamageReport"));
    const vesselSaveStart = vesselHook.indexOf("const handleSaveInspection = useCallback");
    const vesselSave = vesselHook.slice(vesselSaveStart);
    expect(vesselSave.indexOf("inspection_completed_at: nowIso")).toBeLessThan(vesselSave.indexOf("await requestAutomaticDamageReport"));
    expect(vesselSave.indexOf("await requestAutomaticDamageReport")).toBeLessThan(vesselSave.indexOf("Boat check saved"));
  });

  it("refuses to log a test send on a real vessel-trailer occurrence key", async () => {
    await expect(recordDamageReportTestSend({
      occurrenceKey: damageReportOccurrenceKey(vesselTrailerId),
      status: "claimed",
      providerMessageId: null,
      errorCode: null,
    })).rejects.toThrow(/invalid/i);

    const testKey = createTestOccurrenceKey("33333333-3333-4333-8333-333333333333");
    expect(testKey.startsWith("test:")).toBe(true);
    expect(testKey.includes("vessel_trailer:")).toBe(false);
    const message = buildDamageReportTestMessage();
    expect(message.subject.startsWith("[TEST]")).toBe(true);
    expect(message.text).toContain("THIS IS A TEST EMAIL");
    expect(message.html).toContain("THIS IS A TEST EMAIL");
  });
});
