import "server-only";

import { DamageReportLogError, createDamageReportServiceClient } from "@/lib/reports/automatic-damage-report";
import { DAMAGE_REPORT_REPORT_KEY, DAILY_OPERATIONS_REPORT_KEY } from "@/lib/reports/automatic-report-send-log";

/**
 * Holds one private diagnostic in automatic_report_send_log.
 * Migration 080 only unique-indexes send_kind = 'scheduled', so this lock
 * uses that existing index. Its report key is not a damage or daily claim.
 * Sent and uncertain attempts keep the row. The lock is deleted only for a
 * pre-submission failure or a definitive Gmail 400, 401, or 403 rejection.
 */
export const PRIVATE_GMAIL_TEST_LOCK_REPORT_KEY = "private_gmail_diagnostic";
export const PRIVATE_GMAIL_TEST_LOCK_OCCURRENCE_KEY = "private-gmail-diagnostic";

const REPEAT_MESSAGE = "A private test was already submitted. Another email will not be sent.";

export class PrivateGmailTestRepeatError extends Error {
  status = 409;

  constructor() {
    super(REPEAT_MESSAGE);
    this.name = "PrivateGmailTestRepeatError";
  }
}

const assertDisjointLock = () => {
  const reportKey: string = PRIVATE_GMAIL_TEST_LOCK_REPORT_KEY;
  const occurrenceKey: string = PRIVATE_GMAIL_TEST_LOCK_OCCURRENCE_KEY;
  if (
    reportKey === DAMAGE_REPORT_REPORT_KEY
    || reportKey === DAILY_OPERATIONS_REPORT_KEY
    || occurrenceKey.includes("vessel_trailer:")
    || /^\d{4}-\d{2}-\d{2}$/.test(occurrenceKey)
  ) {
    throw new DamageReportLogError("Private test lock is invalid.");
  }
};

const isUniqueViolation = (error: { code?: string; message?: string } | null) => {
  if (!error) {
    return false;
  }

  return error.code === "23505" || (error.message ?? "").toLowerCase().includes("duplicate");
};

const requireServiceClient = () => {
  const client = createDamageReportServiceClient();
  if (!client) {
    throw new DamageReportLogError("Automatic report logging is not configured.");
  }

  return client;
};

export async function claimPrivateGmailTestLock() {
  assertDisjointLock();
  const client = requireServiceClient();
  const { data, error } = await client
    .from("automatic_report_send_log")
    .insert({
      report_key: PRIVATE_GMAIL_TEST_LOCK_REPORT_KEY,
      occurrence_key: PRIVATE_GMAIL_TEST_LOCK_OCCURRENCE_KEY,
      send_kind: "scheduled",
      status: "claimed",
      claimed_at: new Date().toISOString(),
    })
    .select("id")
    .single();

  if (isUniqueViolation(error)) {
    throw new PrivateGmailTestRepeatError();
  }

  if (error || !data?.id) {
    throw new DamageReportLogError("Unable to record the private test.");
  }

  return { id: data.id };
}

export async function recordPrivateGmailTestLockResult(input: {
  id: string;
  status: "claimed" | "sent";
  providerMessageId: string | null;
  errorCode: string | null;
}) {
  assertDisjointLock();
  const client = requireServiceClient();
  const { error } = await client
    .from("automatic_report_send_log")
    .update({
      status: input.status,
      provider_message_id: input.providerMessageId,
      error_code: input.errorCode,
      sent_at: input.status === "sent" ? new Date().toISOString() : null,
    })
    .eq("id", input.id)
    .eq("report_key", PRIVATE_GMAIL_TEST_LOCK_REPORT_KEY)
    .eq("occurrence_key", PRIVATE_GMAIL_TEST_LOCK_OCCURRENCE_KEY)
    .eq("send_kind", "scheduled");

  if (error) {
    throw new DamageReportLogError("Unable to record the private test.");
  }
}

export async function preservePrivateGmailTestProviderId(id: string, providerMessageId: string) {
  assertDisjointLock();
  const confirmedId = providerMessageId.trim();
  if (!confirmedId) {
    throw new DamageReportLogError("Private test acceptance id is missing.");
  }

  const client = requireServiceClient();
  const { error } = await client
    .from("automatic_report_send_log")
    .update({
      provider_message_id: confirmedId,
    })
    .eq("id", id)
    .eq("report_key", PRIVATE_GMAIL_TEST_LOCK_REPORT_KEY)
    .eq("occurrence_key", PRIVATE_GMAIL_TEST_LOCK_OCCURRENCE_KEY)
    .eq("send_kind", "scheduled")
    .is("provider_message_id", null);

  if (error) {
    throw new DamageReportLogError("Unable to record the private test.");
  }
}

export async function releasePrivateGmailTestLock(id: string) {
  assertDisjointLock();
  const client = requireServiceClient();
  const { error } = await client
    .from("automatic_report_send_log")
    .delete()
    .eq("id", id)
    .eq("report_key", PRIVATE_GMAIL_TEST_LOCK_REPORT_KEY)
    .eq("occurrence_key", PRIVATE_GMAIL_TEST_LOCK_OCCURRENCE_KEY)
    .eq("send_kind", "scheduled")
    .eq("status", "claimed")
    .is("provider_message_id", null);

  if (error) {
    throw new DamageReportLogError("Unable to record the private test.");
  }
}
