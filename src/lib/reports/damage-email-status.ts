export const INSPECTION_SAVED_EMAIL_NOT_SENT = "Inspection saved. The damage report email was not sent.";
export const INSPECTION_SAVED_EMAIL_UNCONFIRMED = "Inspection saved. The damage report email outcome could not be confirmed.";
export const INSPECTION_SAVED_GMAIL_ACCEPTED_UNRECORDED =
  "Inspection saved. Gmail accepted the damage report. Inbox delivery was not confirmed.";

export const DAMAGE_EMAIL_NOTICE_PARAM = "damageEmailNotice";

export type AutomaticDamageEmailStatus = "sent" | "not_sent" | "unconfirmed" | "accepted_unconfirmed" | "not_attempted";
export type DamageEmailNotice = "not_sent" | "unconfirmed" | "accepted_unconfirmed";
export type DamageReportDeliveryState = "not_sent" | "failed" | "sent" | "unknown";

export const DAMAGE_REPORT_DELIVERY_LABEL: Record<DamageReportDeliveryState, string> = {
  not_sent: "Not sent",
  failed: "Failed",
  sent: "Sent",
  unknown: "Unknown / pending confirmation",
};

export const DAMAGE_REPORT_UNCERTAIN_WARNING =
  "Automatic delivery may already have occurred. Investigate before sending again.";

export function deriveDamageReportDelivery(input: {
  historyStatuses: readonly string[];
  automaticStatus: "claimed" | "sent" | "failed" | null;
  automaticProviderMessageId?: string | null;
}): { state: DamageReportDeliveryState; alreadySent: boolean; uncertain: boolean } {
  const alreadySent = input.historyStatuses.includes("sent") || input.automaticStatus === "sent";
  if (alreadySent) {
    return { state: "sent", alreadySent: true, uncertain: false };
  }

  if (input.automaticStatus === "claimed" || Boolean(input.automaticProviderMessageId?.trim()) || input.historyStatuses.includes("queued")) {
    return { state: "unknown", alreadySent: false, uncertain: true };
  }

  if (input.historyStatuses.includes("failed") || input.automaticStatus === "failed") {
    return { state: "failed", alreadySent: false, uncertain: false };
  }

  return { state: "not_sent", alreadySent: false, uncertain: false };
}

export function decideManualDamageSend(input: {
  alreadySent: boolean;
  uncertain: boolean;
  resend: boolean;
  acknowledgeUncertain: boolean;
}): "send" | "require_resend" | "require_acknowledgement" {
  if (input.alreadySent && !input.resend) {
    return "require_resend";
  }

  if (!input.alreadySent && input.uncertain && !input.acknowledgeUncertain) {
    return "require_acknowledgement";
  }

  return "send";
}

export const automaticEmailStatusFromOutcome = (outcome: string | undefined): AutomaticDamageEmailStatus => {
  if (outcome === "sent") {
    return "sent";
  }

  if (outcome === "failed") {
    return "not_sent";
  }

  if (outcome === "unconfirmed") {
    return "unconfirmed";
  }

  if (outcome === "accepted_unconfirmed") {
    return "accepted_unconfirmed";
  }

  return "not_attempted";
};

export const inspectionEmailWarning = (status: AutomaticDamageEmailStatus) => {
  if (status === "not_sent") {
    return INSPECTION_SAVED_EMAIL_NOT_SENT;
  }

  if (status === "unconfirmed") {
    return INSPECTION_SAVED_EMAIL_UNCONFIRMED;
  }

  if (status === "accepted_unconfirmed") {
    return INSPECTION_SAVED_GMAIL_ACCEPTED_UNRECORDED;
  }

  return null;
};

export const appendDamageEmailNotice = (returnTo: string, status: AutomaticDamageEmailStatus) => {
  const notice: DamageEmailNotice | null =
    status === "not_sent" || status === "unconfirmed" || status === "accepted_unconfirmed" ? status : null;
  if (!notice) {
    return returnTo;
  }

  const [path, query = ""] = returnTo.split("?");
  const params = new URLSearchParams(query);
  params.set(DAMAGE_EMAIL_NOTICE_PARAM, notice);
  const next = params.toString();
  return next ? `${path}?${next}` : path;
};

export const readDamageEmailNotice = (value: string | null) => {
  if (value === "not_sent" || value === "unconfirmed" || value === "accepted_unconfirmed") {
    return inspectionEmailWarning(value);
  }

  return null;
};

export const appendInspectionEmailWarning = <T extends { ok: boolean; message?: string }>(
  inspection: T,
  status: AutomaticDamageEmailStatus,
): T => {
  const warning = inspectionEmailWarning(status);
  if (!warning || !inspection.ok || typeof inspection.message !== "string" || inspection.message.includes(warning)) {
    return inspection;
  }

  return {
    ...inspection,
    message: `${inspection.message} ${warning}`,
  };
};
