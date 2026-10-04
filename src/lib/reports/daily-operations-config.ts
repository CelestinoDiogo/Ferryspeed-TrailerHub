import "server-only";

import { EmailProviderError, normalizeAndValidateEmails } from "@/lib/email/gmail-provider";
import { parseConfiguredEmailList } from "@/lib/email/recipient-config";
import { GUERNSEY_TIME_ZONE } from "@/lib/reports/guernsey-date";

export type DailyOperationsConfig = {
  enabled: boolean;
  hour: number | null;
  timezone: typeof GUERNSEY_TIME_ZONE;
  recipients: string[];
  recipientsError: string | null;
};

const readHour = (value: string | undefined) => {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) {
    return null;
  }

  if (!/^\d{1,2}$/.test(trimmed)) {
    return null;
  }

  const hour = Number(trimmed);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
    return null;
  }

  return hour;
};

export const readDailyOperationsConfig = (env: NodeJS.ProcessEnv = process.env): DailyOperationsConfig => {
  let recipients: string[] = [];
  let recipientsError: string | null = null;

  try {
    recipients = normalizeAndValidateEmails(parseConfiguredEmailList(env.DAILY_OPS_REPORT_RECIPIENTS));
  } catch (error) {
    recipients = [];
    recipientsError = error instanceof EmailProviderError ? error.message : "Daily Operations recipient configuration is invalid.";
  }

  return {
    enabled: env.DAILY_OPS_REPORT_ENABLED === "true",
    hour: readHour(env.DAILY_OPS_REPORT_HOUR),
    timezone: GUERNSEY_TIME_ZONE,
    recipients,
    recipientsError,
  };
};

export const formatDailyOperationsHour = (hour: number | null) =>
  hour === null ? "Not configured" : `${String(hour).padStart(2, "0")}:00 ${GUERNSEY_TIME_ZONE}`;
