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
import { createTestOccurrenceKey, damageReportOccurrenceKey, decideFailedClaimRetry, decideScheduledSend, reclaimFailedClaimRow } from "@/lib/reports/automatic-report-send-log";
import { INSPECTION_SAVED_EMAIL_NOT_SENT, INSPECTION_SAVED_EMAIL_UNCONFIRMED, INSPECTION_SAVED_GMAIL_ACCEPTED_UNRECORDED, appendDamageEmailNotice, readDamageEmailNotice } from "@/lib/reports/damage-email-status";
import { readDamageReportAutoConfig, type DamageReportAutoConfig } from "@/lib/reports/damage-report-auto-config";
import { buildDamageReportTestMessage, selectCurrentDamageRow } from "@/lib/reports/damage-report-email";

const operationId = "11111111-1111-4111-8111-111111111111";
const vesselTrailerId = "22222222-2222-4222-8222-222222222222";
const photoPrefix = `vessel-inspections/${operationId}/${vesselTrailerId}`;

const enabledConfig: DamageReportAutoConfig = {
  enabled: true,
  recipients: ["claims@example.com"],
  recipientsError: null,
  recipientFailureCode: null,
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
  config?: DamageReportAutoConfig;
  failSend?: boolean;
  failAttachment?: boolean;
  failMarkSent?: boolean;
  claimConflict?: boolean;
  loseClaim?: boolean;
  expiredClaim?: boolean;
}) => {
  const claims = new Map<string, { id: string; status: "claimed" | "sent" | "failed"; errorCode: string | null; providerMessageId: string | null; claimedAt: string }>();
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
      if (options?.claimConflict || claims.has(occurrenceKey)) {
        return { ok: false, conflict: true };
      }

      const id = `claim-${claims.size + 1}`;
      const claimedAt = options?.expiredClaim ? new Date(Date.now() - 10 * 60 * 1000).toISOString() : new Date().toISOString();
      claims.set(occurrenceKey, { id, status: "claimed", errorCode: null, providerMessageId: null, claimedAt });
      return { ok: true, id, claimedAt };
    },
    async markSent(id, providerMessageId, claimedAt) {
      if (options?.failMarkSent) {
        throw new Error("Unable to record the automatic damage report as sent.");
      }

      if (options?.loseClaim) {
        return "lost" as const;
      }

      for (const [key, row] of claims) {
        if (row.id === id && row.status === "claimed" && row.claimedAt === claimedAt) {
          claims.set(key, { ...row, status: "sent", errorCode: null, providerMessageId });
          return "updated" as const;
        }
      }

      return "lost" as const;
    },
    async preserveAcceptedProviderId(id, providerMessageId, claimedAt) {
      for (const [key, row] of claims) {
        if (row.id === id && row.status === "claimed" && row.claimedAt === claimedAt && !row.providerMessageId) {
          claims.set(key, { ...row, providerMessageId });
        }
      }
    },
    async markFailed(id, errorCode, claimedAt) {
      for (const [key, row] of claims) {
        if (row.id === id && row.status === "claimed" && row.claimedAt === claimedAt) {
          claims.set(key, { ...row, status: "failed", errorCode, providerMessageId: null });
          return "updated" as const;
        }
      }

      return "lost" as const;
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
      throw new EmailProviderError("The email could not be sent. Please try again.", 502, "provider", "provider");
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
    expect(message?.signal).toBeInstanceOf(AbortSignal);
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

    expect(result.ok).toBe(true);
    expect(result.message).toContain("inspection completed");
    expect(result.message).toContain(INSPECTION_SAVED_EMAIL_NOT_SENT);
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

    expect(result.ok).toBe(true);
    expect(result.message).toContain("saved");
    expect(result.message).toContain(INSPECTION_SAVED_EMAIL_UNCONFIRMED);
    expect(result.message).not.toContain("was not sent");
    expect(result.message).not.toContain("refresh token");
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
    expect(manual).toContain("maybeSingle()");
    expect(post).toContain("loadDamageDelivery");
    expect(post).toContain("alreadySent: true");
    expect(post).toContain("payload.resend");
    expect(post).toContain("Confirm resend to send again");
    expect(post).toContain("decideManualDamageSend");
    expect(post).toContain("acknowledgeUncertain");
    expect(post).toContain("uncertain: true");
    expect(post.indexOf("require_resend")).toBeLessThan(post.indexOf("claimDamageReportSend"));
    expect(post.indexOf("claimDamageReportSend")).toBeLessThan(post.indexOf("sendEmail"));
    expect(post.indexOf("damageReportGmailAllowed")).toBeLessThan(post.indexOf("sendEmail"));
    expect(post).toContain("createDamageReportSendSignal");
    expect(automatic.indexOf("if (!damageReportGmailAllowed(claim.claimedAt))")).toBeLessThan(automatic.indexOf("resolved.send"));
    expect(post).toContain("Damage report sending is unavailable.");
    expect(post).not.toContain("dispatchAutomaticDamageReport");
    expect(post).not.toContain("automatic_report_send_log");
    expect(post).not.toContain(".update(");
    expect(post).not.toContain(".insert(");
    expect(post).toContain("isUncertainEmailSubmission");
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
    expect(completion.indexOf("inspection already completed")).toBeLessThan(completion.indexOf("persistInspection"));
    expect(completion.indexOf("persistInspection")).toBeLessThan(completion.indexOf("deliverAutomaticDamageReportAfterCompletion"));
    expect(completion).toContain("complete: true");

    const saveStart = boatCheck.indexOf("const handleSaveInspection");
    const saveEnd = boatCheck.indexOf("const requestDamageEmailApi");
    const saveSlice = boatCheck.slice(saveStart, saveEnd);
    expect(saveSlice).toContain("requestAutomaticDamageReport");
    expect(saveSlice).not.toContain("damage-email");
    const photoGate = saveSlice.indexOf('damageChoice === "yes" && selectedPhotos.length > 0');
    const photoUpload = saveSlice.indexOf("await uploadSelectedPhotos");
    const completionWrite = saveSlice.indexOf("inspection_completed_at: nowIso");
    const emailRequest = saveSlice.indexOf("await requestAutomaticDamageReport");
    expect(photoGate).toBeGreaterThan(-1);
    expect(photoUpload).toBeGreaterThan(photoGate);
    expect(completionWrite).toBeGreaterThan(photoUpload);
    expect(emailRequest).toBeGreaterThan(completionWrite);
    expect(saveSlice.indexOf("The inspection was not completed and the damage report was not sent.")).toBeLessThan(completionWrite);
    expect(saveSlice.indexOf("has_damage: hasDamage")).toBeLessThan(emailRequest);
    const vesselSaveStart = vesselHook.indexOf("const handleSaveInspection = useCallback");
    const vesselSave = vesselHook.slice(vesselSaveStart);
    expect(vesselSave.indexOf("inspection_completed_at: nowIso")).toBeLessThan(vesselSave.indexOf("await requestAutomaticDamageReport"));
    expect(vesselSave.indexOf("await requestAutomaticDamageReport")).toBeLessThan(vesselSave.indexOf("Boat check saved"));
    expect(saveSlice).toContain("appendDamageEmailNotice(returnTo, emailStatus)");
    expect(saveSlice).toContain("router.replace(appendDamageEmailNotice(returnTo, emailStatus))");
    expect(saveSlice).toContain("Inspection saved successfully.");
    expect(saveSlice).toContain("if (!wasInspectionCompleted");
    expect(saveSlice).not.toContain("setEmailWarning");
    expect(boatCheck).toContain("Next Trailer");
    expect(boatCheck).toContain("Back");
    expect(vesselSave).toContain("inspectionEmailWarning");
    expect(INSPECTION_SAVED_EMAIL_NOT_SENT).toBe("Inspection saved. The damage report email was not sent.");
    const destination = appendDamageEmailNotice("/dashboard/vessel-operations/op-1/arrivals?status=arrived", "not_sent");
    expect(destination).toContain("status=arrived");
    expect(readDamageEmailNotice(new URL(`http://local${destination}`).searchParams.get("damageEmailNotice"))).toBe(INSPECTION_SAVED_EMAIL_NOT_SENT);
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

  it("does not claim the occurrence when Gmail is not configured, so a later attempt can send", async () => {
    const config = { ...enabledConfig, gmailConfigured: false };
    const harness = createHarness({ config });
    const blocked = await harness.dispatch();
    expect(blocked).toEqual({ outcome: "failed", errorCode: "missing_gmail_env" });
    expect(harness.send).not.toHaveBeenCalled();
    expect(harness.history).toHaveLength(0);
    expect(harness.claims.size).toBe(0);

    config.gmailConfigured = true;
    const sent = await harness.dispatch();
    expect(sent).toEqual({ outcome: "sent", providerMessageId: "gmail-1" });
    expect(harness.send).toHaveBeenCalledTimes(1);
    expect([...harness.claims.values()][0]?.status).toBe("sent");
  });

  it("does not claim the occurrence when recipients are invalid, so a later attempt can send", async () => {
    const config: DamageReportAutoConfig = {
      ...enabledConfig,
      recipients: [],
      recipientFailureCode: "invalid_recipient",
      recipientsError: "One or more recipient email addresses are invalid.",
    };
    const harness = createHarness({ config });
    const blocked = await harness.dispatch();
    expect(blocked).toEqual({ outcome: "failed", errorCode: "invalid_recipient" });
    expect(harness.send).not.toHaveBeenCalled();
    expect(harness.history).toHaveLength(0);
    expect(harness.claims.size).toBe(0);

    config.recipients = ["claims@example.com"];
    config.recipientFailureCode = null;
    config.recipientsError = null;
    const sent = await harness.dispatch();
    expect(sent).toEqual({ outcome: "sent", providerMessageId: "gmail-1" });
    expect(harness.send).toHaveBeenCalledTimes(1);
  });

  it("does not claim when the recipient list is empty", async () => {
    const harness = createHarness({
      config: { ...enabledConfig, recipients: [], recipientFailureCode: null },
    });
    const blocked = await harness.dispatch();
    expect(blocked).toEqual({ outcome: "failed", errorCode: "invalid_recipient" });
    expect(harness.claims.size).toBe(0);
    expect(harness.send).not.toHaveBeenCalled();
  });

  it("records an OAuth invalid_grant failure and does not mark the email sent", async () => {
    const harness = createHarness();
    harness.send.mockRejectedValueOnce(new EmailProviderError("Email delivery is not configured yet.", 412, "configuration", "oauth_invalid_grant"));
    const result = await harness.dispatch();
    expect(result).toEqual({ outcome: "failed", errorCode: "oauth_invalid_grant" });
    expect(harness.history[0]?.delivery_status).toBe("failed");
    expect(harness.history[0]?.provider_message_id).toBeNull();
    expect([...harness.claims.values()][0]?.errorCode).toBe("oauth_invalid_grant");
  });

  it("records oversized attachments as invalid_request detail and keeps the original failure on a skipped retry", async () => {
    const harness = createHarness();
    harness.send.mockRejectedValueOnce(new EmailProviderError("Damage photos are too large to send by email.", 413, "invalid_request", "attachments_too_large"));
    const failed = await harness.dispatch();
    expect(failed).toEqual({ outcome: "failed", errorCode: "attachments_too_large" });
    const retry = await harness.dispatch();
    expect(retry).toEqual({ outcome: "skipped", reason: "already_recorded" });
    expect(harness.send).toHaveBeenCalledTimes(1);
    expect(decideFailedClaimRetry({ status: "failed", providerMessageId: null, historyHasSent: false })).toBe("reclaim");
    expect(decideScheduledSend({
      reportKey: "damage_report",
      occurrenceKey: damageReportOccurrenceKey(vesselTrailerId),
      sendKind: "scheduled",
      status: "failed",
    })).toBe("skip");
  });

  it("keeps a Gmail acceptance when the sent status update fails and does not allow a retry", async () => {
    const harness = createHarness({ failMarkSent: true });
    harness.send.mockResolvedValueOnce({
      providerMessageId: "gmail-accepted",
      recipients: ["claims@example.com"],
      cc: [],
      subject: "Damage Report — DDF14 — ISLANDER",
    });
    const inspection = { ok: true, message: "DDF14 inspection completed." };
    const result = await deliverAutomaticDamageReportAfterCompletion(
      inspection,
      {
        complete: true,
        hasDamage: true,
        vesselOperationId: operationId,
        vesselTrailerId,
        sentBy: "Inspector",
      },
      () => harness.dispatch(),
    );

    expect(result.ok).toBe(true);
    expect(result.message).toContain(INSPECTION_SAVED_GMAIL_ACCEPTED_UNRECORDED);
    expect(result.message).not.toContain("was not sent");
    expect(result.message).not.toContain("inbox");
    const claim = [...harness.claims.values()][0];
    expect(claim?.status).toBe("claimed");
    expect(claim?.providerMessageId).toBe("gmail-accepted");
    expect(harness.history[0]?.delivery_status).toBe("sent");
    expect(harness.history[0]?.provider_message_id).toBe("gmail-accepted");
    expect(decideFailedClaimRetry({
      status: claim?.status ?? null,
      providerMessageId: claim?.providerMessageId ?? null,
      historyHasSent: true,
    })).toBe("skip");
    const retry = await harness.dispatch();
    expect(retry).toEqual({ outcome: "skipped", reason: "already_recorded" });
    expect(harness.send).toHaveBeenCalledTimes(1);
  });

  it("does not submit to Gmail after the claim lease can no longer cover the send", async () => {
    const harness = createHarness({ expiredClaim: true });
    const result = await harness.dispatch();
    expect(result).toEqual({ outcome: "unconfirmed" });
    expect(harness.send).not.toHaveBeenCalled();
    expect(harness.history).toHaveLength(0);
    expect([...harness.claims.values()][0]?.status).toBe("claimed");
  });

  it("does not send when the shared claim was already taken", async () => {
    const harness = createHarness({ claimConflict: true });
    const result = await harness.dispatch();
    expect(result).toEqual({ outcome: "skipped", reason: "already_recorded" });
    expect(harness.send).not.toHaveBeenCalled();
    expect(harness.history).toHaveLength(0);
  });

  it("does not record success when a newer claim owns the row", async () => {
    const harness = createHarness({ loseClaim: true });
    const result = await harness.dispatch();
    expect(result).toEqual({ outcome: "accepted_unconfirmed", providerMessageId: "gmail-1" });
    expect(harness.history).toHaveLength(0);
    expect([...harness.claims.values()][0]?.status).toBe("claimed");
    const retry = await harness.dispatch();
    expect(retry).toEqual({ outcome: "skipped", reason: "already_recorded" });
    expect(harness.send).toHaveBeenCalledTimes(1);
  });

  it("fails closed when the damage report service client is missing", async () => {
    const send = vi.fn();
    const result = await dispatchAutomaticDamageReport(
      { vesselOperationId: operationId, vesselTrailerId, sentBy: "Inspector" },
      {
        readConfig: () => enabledConfig,
        createStore: () => null,
        send,
      },
    );
    expect(result).toEqual({ outcome: "failed", errorCode: "missing_service_client" });
    expect(send).not.toHaveBeenCalled();
  });

  it("leaves an uncertain Gmail submission claimed so it cannot be retried", async () => {
    const harness = createHarness();
    harness.send.mockRejectedValueOnce(
      new EmailProviderError("The email outcome could not be confirmed. Please check before trying again.", 502, "provider", "provider", "uncertain"),
    );
    const failed = await harness.dispatch();
    expect(failed).toEqual({ outcome: "unconfirmed" });
    const claim = [...harness.claims.values()][0];
    expect(claim?.status).toBe("claimed");
    expect(claim?.providerMessageId).toBeNull();
    expect(harness.history).toHaveLength(0);
    expect(decideFailedClaimRetry({ status: "claimed", providerMessageId: null, historyHasSent: false })).toBe("skip");
    const retry = await harness.dispatch();
    expect(retry).toEqual({ outcome: "skipped", reason: "already_recorded" });
    expect(harness.send).toHaveBeenCalledTimes(1);
  });
});
