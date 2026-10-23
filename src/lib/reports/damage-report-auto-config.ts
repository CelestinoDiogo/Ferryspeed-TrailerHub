import "server-only";

import { EmailProviderError, normalizeAndValidateEmails } from "@/lib/email/gmail-provider";
import { parseConfiguredEmailList } from "@/lib/email/recipient-config";

export type DamageReportAutoConfig = {
  enabled: boolean;
  recipients: string[];
  recipientsError: string | null;
  recipientFailureCode: "invalid_recipient" | null;
  gmailConfigured: boolean;
};

export const readDamageReportAutoConfig = (env: NodeJS.ProcessEnv = process.env): DamageReportAutoConfig => {
  let recipients: string[] = [];
  let recipientsError: string | null = null;
  let recipientFailureCode: "invalid_recipient" | null = null;

  try {
    recipients = normalizeAndValidateEmails(parseConfiguredEmailList(env.DAMAGE_REPORT_TO_EMAIL, env.DAMAGE_REPORT_RECIPIENT));
  } catch (error) {
    recipients = [];
    recipientsError = error instanceof EmailProviderError ? error.message : "Damage Report recipient configuration is invalid.";
    recipientFailureCode = "invalid_recipient";
  }

  return {
    enabled: env.DAMAGE_REPORT_AUTO_ENABLED === "true",
    recipients,
    recipientsError,
    recipientFailureCode,
    gmailConfigured: Boolean(
      env.GMAIL_CLIENT_ID &&
        env.GMAIL_CLIENT_SECRET &&
        env.GMAIL_REFRESH_TOKEN &&
        env.GMAIL_FROM_EMAIL &&
        env.GMAIL_FROM_NAME,
    ),
  };
};
