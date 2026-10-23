export const DAILY_OPERATIONS_REPORT_KEY = "daily_operations";
export const DAMAGE_REPORT_REPORT_KEY = "damage_report";

const VESSEL_TRAILER_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const damageReportOccurrenceKey = (vesselTrailerId: string) => {
  const trimmed = vesselTrailerId.trim().toLowerCase();
  if (!VESSEL_TRAILER_UUID_PATTERN.test(trimmed)) {
    throw new Error("Damage report occurrence requires a vessel trailer id.");
  }

  return `vessel_trailer:${trimmed}`;
};

export const automaticReportSendKinds = ["scheduled", "test"] as const;
export const automaticReportSendStatuses = ["claimed", "sent", "failed"] as const;

export type AutomaticReportSendKind = (typeof automaticReportSendKinds)[number];
export type AutomaticReportSendStatus = (typeof automaticReportSendStatuses)[number];

export type ScheduledSendClaim = {
  reportKey: string;
  occurrenceKey: string;
  sendKind: AutomaticReportSendKind;
  status: AutomaticReportSendStatus;
};

export const scheduledOccurrenceKey = (reportDate: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) {
    throw new Error("Scheduled occurrence key must be a Guernsey YYYY-MM-DD report date.");
  }

  return reportDate;
};

export const createTestOccurrenceKey = (id: string) => {
  const trimmed = id.trim();
  if (!trimmed || trimmed.includes("/") || trimmed.includes(" ")) {
    throw new Error("Test occurrence id is invalid.");
  }

  return `test:${trimmed}`;
};

export const decideScheduledSend = (existing: ScheduledSendClaim | null): "claim" | "skip" => {
  if (!existing) {
    return "claim";
  }

  return "skip";
};

export type FailedClaimRetryDecision = "reclaim" | "skip";

export type FailedClaimRetryInput = {
  status: AutomaticReportSendStatus | null;
  providerMessageId: string | null;
  historyHasSent: boolean;
};

/**
 * A failed scheduled row may be reclaimed only when Gmail has no recorded
 * acceptance. Claimed and sent rows stay untouched. This decision does not
 * send mail. Applying it requires one database transaction that locks the
 * send-log row and checks operational_email_send_history together.
 * Application code must not send from this decision alone, and must not scan
 * old failures into a bulk replay.
 */
export const damageEmailTrailerLockKey = (vesselTrailerId: string) => `damage-email:${vesselTrailerId.trim().toLowerCase()}`;

/**
 * Manual Damage Email does not update automatic_report_send_log. A future
 * reclaim and the manual send must both take
 * pg_advisory_xact_lock(hashtextextended(damageEmailTrailerLockKey(id), 0))
 * before reading operational_email_send_history or changing the scheduled row.
 * Without that shared lock, a manual send can record Gmail acceptance while
 * reclaim still updates the failed claim.
 */
export const decideFailedClaimRetry = (input: FailedClaimRetryInput): FailedClaimRetryDecision => {
  if (input.historyHasSent) {
    return "skip";
  }

  if (input.providerMessageId?.trim()) {
    return "skip";
  }

  if (input.status !== "failed") {
    return "skip";
  }

  return "reclaim";
};

export type ReclaimableClaimRow = {
  status: AutomaticReportSendStatus;
  providerMessageId: string | null;
  errorCode: string | null;
};

/**
 * Model of the conditional update `status = claimed WHERE status = failed
 * AND provider_message_id IS NULL`. The original error code stays on the row.
 * A second caller sees `claimed` and skips. This does not contact Gmail.
 */
export const reclaimFailedClaimRow = (
  row: ReclaimableClaimRow,
  historyHasSent: boolean,
): { row: ReclaimableClaimRow; decision: FailedClaimRetryDecision } => {
  const decision = decideFailedClaimRetry({
    status: row.status,
    providerMessageId: row.providerMessageId,
    historyHasSent,
  });

  if (decision !== "reclaim") {
    return { row, decision: "skip" };
  }

  return {
    decision: "reclaim",
    row: {
      ...row,
      status: "claimed",
    },
  };
};
