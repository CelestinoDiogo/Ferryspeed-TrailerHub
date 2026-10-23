import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { isSafeEmailErrorCode, isUncertainEmailSubmission, sendEmail, toPublicEmailErrorCode, type SendEmailInput } from "@/lib/email/gmail-provider";
import { appendInspectionEmailWarning } from "@/lib/reports/damage-email-status";
import {
  DAMAGE_REPORT_REPORT_KEY,
  damageReportOccurrenceKey,
  decideScheduledSend,
  type ScheduledSendClaim,
} from "@/lib/reports/automatic-report-send-log";
import { readDamageReportAutoConfig, type DamageReportAutoConfig } from "@/lib/reports/damage-report-auto-config";
import {
  assertPhotoStoragePathOwnership,
  buildDamageReportHtml,
  buildDamageReportSubject,
  buildDamageReportText,
  collectDamageReportAttachments,
  DamageAttachmentError,
  selectCurrentDamageRow,
  selectDamageReportPhotos,
  type DamageReportFacts,
  type DamageReportPhotoCandidate,
} from "@/lib/reports/damage-report-email";
import { VESSEL_INSPECTION_PHOTO_BUCKET } from "@/lib/vessel-inspection-photos";
import { formatVesselDateTime } from "@/lib/vessel-operations";

export const toSafeDamageReportErrorCode = (error: unknown) => toPublicEmailErrorCode(error);

export class DamageReportLogError extends Error {
  status: number;

  constructor(message: string, status = 412) {
    super(message);
    this.name = "DamageReportLogError";
    this.status = status;
  }
}

type DamageRow = {
  id: string;
  damage_type: string | null;
  damage_location: string | null;
  severity: string | null;
  description: string | null;
  recorded_at: string | null;
  recorded_by: string | null;
};

export type DamageReportLoadedContext = {
  completed: boolean;
  hasDamage: boolean;
  trailerNumber: string;
  vesselName: string | null;
  voyageReference: string | null;
  customer: string | null;
  bookingReference: string | null;
  inspectionCompletedAt: string | null;
  planningNotes: string | null;
  damages: DamageRow[];
  photos: DamageReportPhotoCandidate[];
};

export type DamageHistoryInsert = {
  vessel_operation_id: string;
  vessel_trailer_id: string;
  trailer_number: string;
  subject: string;
  recipients: string[];
  cc: string[];
  photo_ids: string[];
  delivery_status: "sent" | "failed";
  provider_message_id: string | null;
  error_code: string | null;
  sent_at: string | null;
  sent_by: string | null;
};

export type AutomaticDamageReportStore = {
  findScheduledClaim: (occurrenceKey: string) => Promise<ScheduledSendClaim | null>;
  claimScheduled: (occurrenceKey: string) => Promise<{ ok: true; id: string } | { ok: false; conflict: boolean }>;
  markSent: (id: string, providerMessageId: string | null) => Promise<void>;
  preserveAcceptedProviderId: (id: string, providerMessageId: string) => Promise<void>;
  markFailed: (id: string, errorCode: string) => Promise<void>;
  loadContext: (input: { vesselOperationId: string; vesselTrailerId: string }) => Promise<DamageReportLoadedContext | null>;
  downloadAttachment: (storagePath: string) => Promise<Uint8Array | null>;
  insertHistory: (row: DamageHistoryInsert) => Promise<void>;
};

export type AutomaticDamageDispatchInput = {
  vesselOperationId: string;
  vesselTrailerId: string;
  sentBy: string | null;
};

export type AutomaticDamageReportOutcome =
  | { outcome: "disabled" }
  | { outcome: "skipped"; reason: "not_completed" | "no_damage" | "missing" | "already_recorded" | "invalid_trailer" }
  | { outcome: "sent"; providerMessageId: string | null }
  | { outcome: "accepted_unconfirmed"; providerMessageId: string | null }
  | { outcome: "unconfirmed" }
  | { outcome: "failed"; errorCode: string };

type SendResult = {
  providerMessageId: string | null;
  recipients: string[];
  cc: string[];
  subject: string;
};

type DispatchDependencies = {
  readConfig: () => DamageReportAutoConfig;
  createStore: () => AutomaticDamageReportStore | null;
  send: (input: SendEmailInput) => Promise<SendResult>;
};

const isUniqueViolation = (error: { code?: string; message?: string } | null) => {
  if (!error) {
    return false;
  }

  return error.code === "23505" || (error.message ?? "").toLowerCase().includes("duplicate");
};

const asClaim = (row: { report_key: string; occurrence_key: string; send_kind: string; status: string } | null): ScheduledSendClaim | null => {
  if (!row) {
    return null;
  }

  if (row.send_kind !== "scheduled" && row.send_kind !== "test") {
    return {
      reportKey: row.report_key,
      occurrenceKey: row.occurrence_key,
      sendKind: "scheduled",
      status: "claimed",
    };
  }

  const status = row.status === "sent" || row.status === "failed" || row.status === "claimed" ? row.status : "claimed";

  return {
    reportKey: row.report_key,
    occurrenceKey: row.occurrence_key,
    sendKind: row.send_kind,
    status,
  };
};

export const createDamageReportServiceClient = () => {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    return null;
  }

  return createClient<Database>(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
};

export const createAutomaticDamageReportStore = (client: SupabaseClient<Database>): AutomaticDamageReportStore => ({
  async findScheduledClaim(occurrenceKey) {
    const { data, error } = await client
      .from("automatic_report_send_log")
      .select("report_key, occurrence_key, send_kind, status")
      .eq("report_key", DAMAGE_REPORT_REPORT_KEY)
      .eq("occurrence_key", occurrenceKey)
      .eq("send_kind", "scheduled")
      .maybeSingle();

    if (error) {
      throw new Error("Unable to read the automatic damage report log.");
    }

    return asClaim(data);
  },
  async claimScheduled(occurrenceKey) {
    const { data, error } = await client
      .from("automatic_report_send_log")
      .insert({
        report_key: DAMAGE_REPORT_REPORT_KEY,
        occurrence_key: occurrenceKey,
        send_kind: "scheduled",
        status: "claimed",
        claimed_at: new Date().toISOString(),
      })
      .select("id")
      .single();

    if (error) {
      return { ok: false, conflict: isUniqueViolation(error) };
    }

    if (!data?.id) {
      return { ok: false, conflict: false };
    }

    return { ok: true, id: data.id };
  },
  async markSent(id, providerMessageId) {
    const { error } = await client
      .from("automatic_report_send_log")
      .update({
        status: "sent",
        provider_message_id: providerMessageId,
        sent_at: new Date().toISOString(),
        error_code: null,
      })
      .eq("id", id)
      .eq("report_key", DAMAGE_REPORT_REPORT_KEY)
      .eq("send_kind", "scheduled");

    if (error) {
      throw new Error("Unable to record the automatic damage report as sent.");
    }
  },
  async preserveAcceptedProviderId(id, providerMessageId) {
    const { error } = await client
      .from("automatic_report_send_log")
      .update({
        provider_message_id: providerMessageId,
      })
      .eq("id", id)
      .eq("status", "claimed")
      .eq("report_key", DAMAGE_REPORT_REPORT_KEY)
      .eq("send_kind", "scheduled")
      .is("provider_message_id", null);

    if (error) {
      throw new Error("Unable to preserve the Gmail acceptance id.");
    }
  },
  async markFailed(id, errorCode) {
    const { error } = await client
      .from("automatic_report_send_log")
      .update({
        status: "failed",
        error_code: isSafeEmailErrorCode(errorCode) ? errorCode : "provider",
        provider_message_id: null,
        sent_at: null,
      })
      .eq("id", id)
      .eq("report_key", DAMAGE_REPORT_REPORT_KEY)
      .eq("send_kind", "scheduled");

    if (error) {
      throw new Error("Unable to record the automatic damage report failure.");
    }
  },
  async loadContext({ vesselOperationId, vesselTrailerId }) {
    const [operationResult, trailerResult, damageResult, photosResult] = await Promise.all([
      client.from("vessel_operations").select("id, vessel_name, sailing_reference").eq("id", vesselOperationId).maybeSingle(),
      client
        .from("vessel_operation_trailers")
        .select("id, vessel_operation_id, trailer_number, customer, booking_reference, has_damage, inspection_completed_at, planning_notes, status")
        .eq("id", vesselTrailerId)
        .eq("vessel_operation_id", vesselOperationId)
        .maybeSingle(),
      client
        .from("vessel_inspection_damages")
        .select("id, damage_type, damage_location, severity, description, recorded_at, recorded_by")
        .eq("vessel_trailer_id", vesselTrailerId),
      client
        .from("vessel_inspection_photos")
        .select("id, vessel_trailer_id, vessel_operation_id, category, storage_path, file_name")
        .eq("vessel_trailer_id", vesselTrailerId),
    ]);

    if (operationResult.error || trailerResult.error || damageResult.error || photosResult.error) {
      throw new Error("Unable to load damage report data.");
    }

    if (!operationResult.data || !trailerResult.data) {
      return null;
    }

    const trailer = trailerResult.data;
    return {
      completed: Boolean(trailer.inspection_completed_at) || trailer.status === "inspected",
      hasDamage: trailer.has_damage === true,
      trailerNumber: trailer.trailer_number ?? "Unknown trailer",
      vesselName: operationResult.data.vessel_name,
      voyageReference: operationResult.data.sailing_reference,
      customer: trailer.customer,
      bookingReference: trailer.booking_reference,
      inspectionCompletedAt: trailer.inspection_completed_at,
      planningNotes: trailer.planning_notes,
      damages: damageResult.data ?? [],
      photos: photosResult.data ?? [],
    };
  },
  async downloadAttachment(storagePath) {
    const downloaded = await client.storage.from(VESSEL_INSPECTION_PHOTO_BUCKET).download(storagePath);
    if (downloaded.error || !downloaded.data) {
      return null;
    }

    return new Uint8Array(await downloaded.data.arrayBuffer());
  },
  async insertHistory(row) {
    const { error } = await client.from("operational_email_send_history").insert({
      email_kind: "damage_report",
      vessel_operation_id: row.vessel_operation_id,
      vessel_trailer_id: row.vessel_trailer_id,
      trailer_number: row.trailer_number,
      subject: row.subject,
      recipients: row.recipients,
      cc: row.cc,
      photo_ids: row.photo_ids,
      delivery_status: row.delivery_status,
      provider_message_id: row.provider_message_id,
      error_code: row.error_code,
      sent_at: row.sent_at,
      sent_by: row.sent_by,
    });

    if (error) {
      throw new Error("Unable to record damage email history.");
    }
  },
});

const defaultDependencies = (): DispatchDependencies => ({
  readConfig: () => readDamageReportAutoConfig(),
  createStore: () => {
    const client = createDamageReportServiceClient();
    return client ? createAutomaticDamageReportStore(client) : null;
  },
  send: sendEmail,
});

const recordFailure = async (
  store: AutomaticDamageReportStore,
  claimId: string,
  history: Omit<DamageHistoryInsert, "delivery_status" | "provider_message_id" | "error_code" | "sent_at">,
  errorCode: string,
) => {
  const safeCode = isSafeEmailErrorCode(errorCode) ? errorCode : "provider";
  await store.markFailed(claimId, safeCode).catch(() => undefined);
  await store.insertHistory({
    ...history,
    delivery_status: "failed",
    provider_message_id: null,
    error_code: safeCode,
    sent_at: null,
  }).catch(() => undefined);
  return { outcome: "failed" as const, errorCode: safeCode };
};

export async function dispatchAutomaticDamageReport(
  input: AutomaticDamageDispatchInput,
  dependencies?: Partial<DispatchDependencies>,
): Promise<AutomaticDamageReportOutcome> {
  const resolved = {
    ...defaultDependencies(),
    ...dependencies,
  };
  const config = resolved.readConfig();
  if (!config.enabled) {
    return { outcome: "disabled" };
  }

  let occurrenceKey: string;
  try {
    occurrenceKey = damageReportOccurrenceKey(input.vesselTrailerId);
  } catch {
    return { outcome: "skipped", reason: "invalid_trailer" };
  }

  const store = resolved.createStore();
  if (!store) {
    return { outcome: "failed", errorCode: "missing_service_client" };
  }

  try {
    const context = await store.loadContext({
      vesselOperationId: input.vesselOperationId,
      vesselTrailerId: input.vesselTrailerId,
    });

    if (!context) {
      return { outcome: "skipped", reason: "missing" };
    }

    if (!context.completed) {
      return { outcome: "skipped", reason: "not_completed" };
    }

    if (!context.hasDamage) {
      return { outcome: "skipped", reason: "no_damage" };
    }

    const existing = await store.findScheduledClaim(occurrenceKey);
    if (decideScheduledSend(existing) === "skip") {
      return { outcome: "skipped", reason: "already_recorded" };
    }

    const claim = await store.claimScheduled(occurrenceKey);
    if (!claim.ok) {
      return claim.conflict
        ? { outcome: "skipped", reason: "already_recorded" }
        : { outcome: "failed", errorCode: "claim_failed" };
    }

    const damage = selectCurrentDamageRow(context.damages);
    const facts: DamageReportFacts = {
      trailerNumber: context.trailerNumber,
      vesselName: context.vesselName,
      voyageReference: context.voyageReference,
      customer: context.customer,
      bookingReference: context.bookingReference,
      damageDateTime: formatVesselDateTime(damage?.recorded_at ?? context.inspectionCompletedAt),
      inspectionDateTime: formatVesselDateTime(context.inspectionCompletedAt),
      damageType: damage?.damage_type,
      damageLocation: damage?.damage_location,
      severity: damage?.severity,
      description: damage?.description,
      notes: context.planningNotes,
      recordedBy: damage?.recorded_by,
    };
    const photos = selectDamageReportPhotos({
      photos: context.photos,
      vesselTrailerId: input.vesselTrailerId,
      vesselOperationId: input.vesselOperationId,
    }).filter((photo) => photo.storage_path && assertPhotoStoragePathOwnership(photo.storage_path, input.vesselOperationId, input.vesselTrailerId));
    const subject = buildDamageReportSubject(facts);
    const historyBase = {
      vessel_operation_id: input.vesselOperationId,
      vessel_trailer_id: input.vesselTrailerId,
      trailer_number: context.trailerNumber,
      subject,
      recipients: config.recipients,
      cc: [] as string[],
      photo_ids: photos.map((photo) => photo.id),
      sent_by: input.sentBy,
    };

    if (!config.gmailConfigured) {
      return recordFailure(store, claim.id, historyBase, "missing_gmail_env");
    }

    if (config.recipientFailureCode || config.recipients.length === 0) {
      return recordFailure(store, claim.id, historyBase, "invalid_recipient");
    }

    let attachments;
    try {
      attachments = await collectDamageReportAttachments(photos, (storagePath) => store.downloadAttachment(storagePath));
    } catch (attachmentError) {
      if (attachmentError instanceof DamageAttachmentError) {
        return recordFailure(store, claim.id, historyBase, "provider");
      }

      throw attachmentError;
    }

    let accepted: SendResult;
    try {
      accepted = await resolved.send({
        to: config.recipients,
        subject,
        text: buildDamageReportText(facts),
        html: buildDamageReportHtml(facts),
        attachments,
      });
    } catch (sendError) {
      if (isUncertainEmailSubmission(sendError)) {
        return { outcome: "unconfirmed" };
      }

      return recordFailure(store, claim.id, historyBase, toSafeDamageReportErrorCode(sendError));
    }

    const acceptedHistory = {
      ...historyBase,
      subject,
      recipients: accepted.recipients,
      cc: accepted.cc,
      delivery_status: "sent" as const,
      provider_message_id: accepted.providerMessageId,
      error_code: null,
      sent_at: new Date().toISOString(),
    };

    try {
      await store.markSent(claim.id, accepted.providerMessageId);
    } catch {
      if (accepted.providerMessageId) {
        await store.preserveAcceptedProviderId(claim.id, accepted.providerMessageId).catch(() => undefined);
      }

      await store.insertHistory(acceptedHistory).catch(() => undefined);
      return { outcome: "accepted_unconfirmed", providerMessageId: accepted.providerMessageId };
    }

    await store.insertHistory(acceptedHistory).catch(() => undefined);
    return { outcome: "sent", providerMessageId: accepted.providerMessageId };
  } catch {
    return { outcome: "failed", errorCode: "provider" };
  }
}

export async function deliverAutomaticDamageReportAfterCompletion<T extends { ok: boolean }>(
  inspectionResult: T,
  input: AutomaticDamageDispatchInput & { complete: boolean; hasDamage: boolean },
  dispatch: (dispatchInput: AutomaticDamageDispatchInput) => Promise<AutomaticDamageReportOutcome> = dispatchAutomaticDamageReport,
): Promise<T> {
  if (!inspectionResult.ok || !input.complete || !input.hasDamage) {
    return inspectionResult;
  }

  try {
    const emailResult = await dispatch({
      vesselOperationId: input.vesselOperationId,
      vesselTrailerId: input.vesselTrailerId,
      sentBy: input.sentBy,
    });
    if (emailResult.outcome === "failed") {
      return appendInspectionEmailWarning(inspectionResult, "not_sent");
    }

    if (emailResult.outcome === "unconfirmed" || emailResult.outcome === "accepted_unconfirmed") {
      return appendInspectionEmailWarning(inspectionResult, emailResult.outcome);
    }
  } catch (error) {
    console.error("Automatic damage report outcome could not be confirmed. The inspection remains saved.", {
      errorCode: toSafeDamageReportErrorCode(error),
    });
    return appendInspectionEmailWarning(inspectionResult, "unconfirmed");
  }

  return inspectionResult;
}

export async function recordDamageReportTestSend(input: {
  occurrenceKey: string;
  status: "claimed" | "sent" | "failed";
  providerMessageId: string | null;
  errorCode: string | null;
  existingId?: string | null;
}) {
  if (!input.occurrenceKey.startsWith("test:") || input.occurrenceKey.includes("vessel_trailer:")) {
    throw new DamageReportLogError("Test occurrence key is invalid.");
  }

  const client = createDamageReportServiceClient();
  if (!client) {
    throw new DamageReportLogError("Automatic report logging is not configured.");
  }

  if (input.existingId) {
    const { error } = await client
      .from("automatic_report_send_log")
      .update({
        status: input.status,
        provider_message_id: input.providerMessageId,
        error_code: input.errorCode,
        sent_at: input.status === "sent" ? new Date().toISOString() : null,
      })
      .eq("id", input.existingId)
      .eq("send_kind", "test")
      .eq("report_key", DAMAGE_REPORT_REPORT_KEY);

    if (error) {
      throw new DamageReportLogError("Unable to record the test send.");
    }

    return { id: input.existingId };
  }

  const { data, error } = await client
    .from("automatic_report_send_log")
    .insert({
      report_key: DAMAGE_REPORT_REPORT_KEY,
      occurrence_key: input.occurrenceKey,
      send_kind: "test",
      status: "claimed",
      claimed_at: new Date().toISOString(),
    })
    .select("id")
    .single();

  if (error || !data?.id) {
    throw new DamageReportLogError("Unable to record the test send.");
  }

  return { id: data.id };
}
