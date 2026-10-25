export const DAMAGE_REPORT_CLAIM_LEASE_SECONDS = 180;
export const DAMAGE_REPORT_GMAIL_TIMEOUT_MS = 60_000;
export const DAMAGE_REPORT_CLAIM_CLOCK_MARGIN_MS = 15_000;

export const damageReportClaimDeadlineMs = (claimedAt: string) => {
  const claimedMs = Date.parse(claimedAt);
  if (!Number.isFinite(claimedMs)) {
    return null;
  }

  return claimedMs + DAMAGE_REPORT_CLAIM_LEASE_SECONDS * 1000;
};

export const damageReportGmailAllowed = (claimedAt: string, now = Date.now()) => {
  const deadline = damageReportClaimDeadlineMs(claimedAt);
  if (deadline === null) {
    return false;
  }

  return now + DAMAGE_REPORT_GMAIL_TIMEOUT_MS + DAMAGE_REPORT_CLAIM_CLOCK_MARGIN_MS < deadline;
};

export const createDamageReportSendSignal = (timeoutMs = DAMAGE_REPORT_GMAIL_TIMEOUT_MS, deadlineMs?: number | null) => {
  const controller = new AbortController();
  let delay = timeoutMs;
  if (deadlineMs != null) {
    delay = Math.min(timeoutMs, Math.max(0, deadlineMs - DAMAGE_REPORT_CLAIM_CLOCK_MARGIN_MS - Date.now()));
  }

  if (delay === 0) {
    controller.abort();
    return {
      signal: controller.signal,
      cancel() {
        return undefined;
      },
    };
  }

  const timer = setTimeout(() => controller.abort(), delay);
  return {
    signal: controller.signal,
    cancel() {
      clearTimeout(timer);
    },
  };
};
