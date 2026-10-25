import { EmailProviderError, isUncertainEmailSubmission, toPublicEmailErrorCode } from "@/lib/email/gmail-provider";
import {
  createDamageReportSendSignal,
  damageReportClaimDeadlineMs,
  damageReportGmailAllowed,
} from "@/lib/reports/damage-report-claim";

export type InsuranceEmailDeliveryState = "not_sent" | "in_progress" | "sent" | "failed" | "unconfirmed";

export const insuranceEmailDeliveryState = (input: {
  status: "claimed" | "sent" | "failed" | "unconfirmed" | null;
  claimedAt: string | null;
  now?: number;
}): InsuranceEmailDeliveryState => {
  if (!input.status) {
    return "not_sent";
  }

  if (input.status === "sent") {
    return "sent";
  }

  if (input.status === "failed") {
    return "failed";
  }

  if (input.status === "unconfirmed") {
    return "unconfirmed";
  }

  if (input.claimedAt && damageReportGmailAllowed(input.claimedAt, input.now ?? Date.now())) {
    return "in_progress";
  }

  return "unconfirmed";
};

export const decideInsuranceEmailClaim = (input: {
  state: InsuranceEmailDeliveryState;
  resend: boolean;
  acknowledgeUncertain: boolean;
}) => {
  if (input.state === "in_progress") {
    return "in_progress" as const;
  }

  if (input.state === "sent" && !input.resend) {
    return "require_resend" as const;
  }

  if ((input.state === "unconfirmed") && !input.acknowledgeUncertain) {
    return "require_acknowledgement" as const;
  }

  return "send" as const;
};

type CompleteOutcome = "sent" | "failed" | "unconfirmed";

export async function deliverInsurancePdfEmail(input: {
  claim: () => Promise<string | null>;
  complete: (outcome: CompleteOutcome, claimedAt: string, providerMessageId: string | null, errorCode: string | null) => Promise<"updated" | "lost">;
  downloadPdf: () => Promise<Uint8Array | null>;
  send: (pdf: Uint8Array, signal: AbortSignal) => Promise<{ providerMessageId: string | null }>;
}) {
  const claimedAt = await input.claim();
  if (!claimedAt) {
    return { status: 409, error: "An insurance report email is already in progress or needs confirmation before another send." };
  }

  const finish = async (outcome: CompleteOutcome, providerMessageId: string | null, errorCode: string | null) => {
    const recorded = await input.complete(outcome, claimedAt, providerMessageId, errorCode);
    if (recorded !== "updated") {
      return { status: 502, error: "The insurance email outcome could not be confirmed. Please check before trying again." };
    }

    if (outcome === "sent") {
      return { status: 200, message: "Insurance damage report email sent." };
    }

    if (outcome === "failed") {
      return { status: 502, error: "The insurance report email was not sent." };
    }

    return { status: 502, error: "The insurance email outcome could not be confirmed. Please check before trying again." };
  };

  if (!damageReportGmailAllowed(claimedAt)) {
    return finish("unconfirmed", null, "provider");
  }

  const pdf = await input.downloadPdf();
  if (!pdf || pdf.byteLength === 0) {
    return finish("failed", null, "provider");
  }

  const timeout = createDamageReportSendSignal(undefined, damageReportClaimDeadlineMs(claimedAt));
  try {
    const accepted = await input.send(pdf, timeout.signal);
    return finish("sent", accepted.providerMessageId, null);
  } catch (error) {
    if (isUncertainEmailSubmission(error)) {
      return finish("unconfirmed", null, "provider");
    }

    const code = toPublicEmailErrorCode(error);
    return finish("failed", null, code);
  } finally {
    timeout.cancel();
  }
}

export const insuranceEmailErrorStatus = (error: unknown) =>
  error instanceof EmailProviderError ? error.status : 500;
