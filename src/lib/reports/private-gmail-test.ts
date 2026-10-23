import { createTestOccurrenceKey } from "@/lib/reports/automatic-report-send-log";

export const PRIVATE_GMAIL_TEST_RECIPIENT = "diogofx.04@gmail.com";

export const assertPrivateGmailTestRecipient = (recipient: string) => {
  if (recipient !== "diogofx.04@gmail.com" || PRIVATE_GMAIL_TEST_RECIPIENT !== "diogofx.04@gmail.com") {
    throw new Error("Private test recipient is not allowlisted.");
  }

  return "diogofx.04@gmail.com" as const;
};

export const PRIVATE_GMAIL_TEST_BANNER = "[PRIVATE TEST] This is a synthetic Gmail diagnostic. It is not a production Damage Report.";

export const buildPrivateGmailTestMessage = () => {
  const text = [
    PRIVATE_GMAIL_TEST_BANNER,
    "",
    "No vessel inspection, damage record, trailer, or scheduled damage claim was read or changed.",
  ].join("\n");

  return {
    subject: "[PRIVATE TEST] Ferryspeed TrailerHub Gmail diagnostic",
    text,
    html: `<p style="margin:0 0 12px 0;padding:10px 12px;background:#fef3c7;border:1px solid #f59e0b;font-weight:700;">${PRIVATE_GMAIL_TEST_BANNER}</p><p style="margin:0;">No vessel inspection, damage record, trailer, or scheduled damage claim was read or changed.</p>`,
  };
};

export const PRIVATE_GMAIL_TEST_TIMEOUT_MS = 20_000;

const UNCERTAIN_PRIVATE_GMAIL_MESSAGE = "The email outcome could not be confirmed. Please check before trying again.";

/**
 * Gmail HTTP 400, 401, and 403 are definitive rejections: Gmail refused the
 * message and did not accept it. The private lock may be released only for
 * those statuses, or for failures thrown before the Gmail send request.
 * HTTP 429, 5xx, timeouts, network failures, and responses without a message
 * id keep the lock.
 */
export const DEFINITIVE_PRIVATE_GMAIL_REJECTION_STATUSES = [400, 401, 403] as const;

export const uncertainPrivateGmailMessage = () => UNCERTAIN_PRIVATE_GMAIL_MESSAGE;

export const decidePrivateGmailTestLock = (error: unknown): "keep" | "release" => {
  if (!error || typeof error !== "object") {
    return "keep";
  }

  const record = error as { submission?: unknown; httpStatus?: unknown; kind?: unknown; name?: unknown; code?: unknown };
  if (record.submission === "uncertain" || record.name === "TimeoutError" || record.name === "AbortError" || record.code === "ETIMEDOUT" || record.code === "ABORT_ERR") {
    return "keep";
  }

  const httpStatus = typeof record.httpStatus === "number" ? record.httpStatus : null;
  if (httpStatus === 429 || (httpStatus !== null && httpStatus >= 500)) {
    return "keep";
  }

  if (httpStatus === 400 || httpStatus === 401 || httpStatus === 403) {
    return "release";
  }

  if (record.kind === "configuration" || record.kind === "invalid_request") {
    return "release";
  }

  if (record.submission === "not_submitted" && httpStatus === null) {
    return "release";
  }

  return "keep";
};

export const createPrivateTestOccurrenceKey = (id: string) => {
  const occurrenceKey = createTestOccurrenceKey(`private:${id.trim()}`);
  if (!occurrenceKey.startsWith("test:private:") || occurrenceKey.includes("vessel_trailer:")) {
    throw new Error("Private test occurrence key is invalid.");
  }

  return occurrenceKey;
};
