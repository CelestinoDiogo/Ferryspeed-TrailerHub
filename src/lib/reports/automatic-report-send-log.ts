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
