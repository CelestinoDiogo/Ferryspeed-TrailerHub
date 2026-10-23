import { REPORT_FOOTER_LINE } from "@/lib/print/report-branding";

export type DamageReportPhotoCandidate = {
  id: string;
  vessel_trailer_id?: string | null;
  vessel_operation_id?: string | null;
  category?: string | null;
  storage_path?: string | null;
  file_name?: string | null;
};

export type DamageReportFacts = {
  trailerNumber: string;
  vesselName?: string | null;
  voyageReference?: string | null;
  customer?: string | null;
  bookingReference?: string | null;
  damageDateTime?: string | null;
  inspectionDateTime?: string | null;
  damageType?: string | null;
  damageLocation?: string | null;
  severity?: string | null;
  description?: string | null;
  notes?: string | null;
  recordedBy?: string | null;
  professionalWording?: string | null;
};

export const isDamageAssociatedPhotoCategory = (category?: string | null) => {
  const normalized = (category ?? "").trim().toLowerCase();
  if (normalized === "temperature" || normalized === "seal") {
    return false;
  }

  return normalized === "damage" || normalized === "inspection" || normalized === "general" || normalized === "other" || normalized === "boat check" || normalized === "";
};

export const selectDamageReportPhotos = (input: {
  photos: DamageReportPhotoCandidate[];
  vesselTrailerId: string;
  vesselOperationId: string;
}) => {
  const owned = input.photos.filter((photo) => {
    if (photo.vessel_trailer_id !== input.vesselTrailerId) {
      return false;
    }

    if (photo.vessel_operation_id && photo.vessel_operation_id !== input.vesselOperationId) {
      return false;
    }

    return Boolean(photo.storage_path?.trim());
  });

  const damageOnly = owned.filter((photo) => (photo.category ?? "").trim().toLowerCase() === "damage");
  if (damageOnly.length > 0) {
    return damageOnly;
  }

  return owned.filter((photo) => isDamageAssociatedPhotoCategory(photo.category));
};

export const assertPhotoStoragePathOwnership = (
  storagePath: string,
  vesselOperationId: string,
  vesselTrailerId: string,
) => {
  const expectedPrefix = `vessel-inspections/${vesselOperationId}/${vesselTrailerId}/`;
  return storagePath.startsWith(expectedPrefix) && !storagePath.includes("..") && !storagePath.includes("\\");
};

const extensionToMime: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

export class DamageAttachmentError extends Error {
  constructor() {
    super("Damage photos could not be attached, so the email was not sent.");
    this.name = "DamageAttachmentError";
  }
}

export type CollectedDamageAttachment = {
  filename: string;
  contentType: string;
  content: Uint8Array;
};

export async function collectDamageReportAttachments(
  photos: DamageReportPhotoCandidate[],
  download: (storagePath: string) => Promise<Uint8Array | null>,
): Promise<CollectedDamageAttachment[]> {
  const attachments: CollectedDamageAttachment[] = [];

  for (const photo of photos) {
    const storagePath = photo.storage_path?.trim() ?? "";
    const content = storagePath ? await download(storagePath) : null;
    if (!storagePath || !content || content.byteLength === 0) {
      throw new DamageAttachmentError();
    }

    const extension = storagePath.split(".").pop()?.toLowerCase() ?? "";
    attachments.push({
      filename: photo.file_name?.trim() || storagePath.split("/").pop() || "damage-photo.jpg",
      contentType: extensionToMime[extension] ?? "application/octet-stream",
      content,
    });
  }

  return attachments;
};

const valueOrDash = (value?: string | null) => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : "-";
};

export const selectCurrentDamageRow = <T extends { id?: string | null; recorded_at?: string | null }>(rows: readonly T[]): T | null => {
  if (rows.length === 0) {
    return null;
  }

  return [...rows].sort((left, right) => {
    const leftTime = left.recorded_at ?? "";
    const rightTime = right.recorded_at ?? "";
    if (leftTime !== rightTime) {
      return rightTime.localeCompare(leftTime);
    }

    return (right.id ?? "").localeCompare(left.id ?? "");
  })[0] ?? null;
};

export const DAMAGE_REPORT_TEST_BANNER = "THIS IS A TEST EMAIL. It is not an automatic Production Damage Report.";

export const buildDamageReportTestMessage = () => {
  const facts: DamageReportFacts = {
    trailerNumber: "TEST",
    vesselName: "TEST",
    voyageReference: "TEST",
    customer: "TEST",
    bookingReference: "TEST",
    damageDateTime: "TEST",
    inspectionDateTime: "TEST",
    damageType: "TEST",
    damageLocation: "TEST",
    severity: "TEST",
    description: "Synthetic test only. No trailer inspection was read or changed.",
    notes: DAMAGE_REPORT_TEST_BANNER,
    recordedBy: "TrailerHub test",
  };

  return {
    subject: `[TEST] ${buildDamageReportSubject(facts)}`,
    text: [DAMAGE_REPORT_TEST_BANNER, "", buildDamageReportText(facts)].join("\n"),
    html: `<p style="margin:0 0 16px 0;padding:10px 12px;background:#fef3c7;border:1px solid #f59e0b;font-weight:700;">${DAMAGE_REPORT_TEST_BANNER}</p>${buildDamageReportHtml(facts)}`,
  };
};

export const buildDamageReportSubject = (facts: DamageReportFacts) =>
  `Damage Report — ${facts.trailerNumber}${facts.vesselName?.trim() ? ` — ${facts.vesselName.trim()}` : ""}`;

export const buildDamageReportText = (facts: DamageReportFacts) => {
  const lines = [
    "Ferryspeed TrailerHub Damage Report",
    "",
    `Trailer: ${valueOrDash(facts.trailerNumber)}`,
    `Vessel: ${valueOrDash(facts.vesselName)}`,
    `Voyage / Sailing Reference: ${valueOrDash(facts.voyageReference)}`,
    `Customer: ${valueOrDash(facts.customer)}`,
    `Booking Reference: ${valueOrDash(facts.bookingReference)}`,
    `Damage Date/Time: ${valueOrDash(facts.damageDateTime)}`,
    `Inspection Date/Time: ${valueOrDash(facts.inspectionDateTime)}`,
    `Damage Type: ${valueOrDash(facts.damageType)}`,
    `Damage Location: ${valueOrDash(facts.damageLocation)}`,
    `Severity: ${valueOrDash(facts.severity)}`,
    `Inspector / Operator: ${valueOrDash(facts.recordedBy)}`,
    "",
    "Damage Description:",
    valueOrDash(facts.description),
    "",
    "Notes:",
    valueOrDash(facts.notes),
  ];

  if (facts.professionalWording?.trim()) {
    lines.push("", "Reviewed wording:", facts.professionalWording.trim());
  }

  lines.push("", REPORT_FOOTER_LINE);
  return lines.join("\n");
};

export const buildDamageReportHtml = (facts: DamageReportFacts) => {
  const escape = (value: string) =>
    value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  const rows: Array<[string, string | null | undefined]> = [
    ["Trailer", facts.trailerNumber],
    ["Vessel", facts.vesselName],
    ["Voyage / Sailing Reference", facts.voyageReference],
    ["Customer", facts.customer],
    ["Booking Reference", facts.bookingReference],
    ["Damage Date/Time", facts.damageDateTime],
    ["Inspection Date/Time", facts.inspectionDateTime],
    ["Damage Type", facts.damageType],
    ["Damage Location", facts.damageLocation],
    ["Severity", facts.severity],
    ["Inspector / Operator", facts.recordedBy],
  ];
  const rowsHtml = rows
    .map(([label, value]) => `<tr><td style="padding:6px 10px;border:1px solid #d1d5db;font-weight:600;">${escape(label)}</td><td style="padding:6px 10px;border:1px solid #d1d5db;">${escape(valueOrDash(value))}</td></tr>`)
    .join("");

  const wording = facts.professionalWording?.trim()
    ? `<p style="margin:16px 0 0 0;white-space:pre-wrap;">${escape(facts.professionalWording.trim())}</p>`
    : "";

  return [
    "<!doctype html><html><body style=\"margin:0;padding:24px;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#0f172a;\">",
    "<table role=\"presentation\" width=\"100%\" cellspacing=\"0\" cellpadding=\"0\" style=\"max-width:720px;margin:0 auto;background:#ffffff;border:1px solid #d1d5db;border-radius:12px;overflow:hidden;\">",
    "<tr><td style=\"padding:20px 24px;background:#0f172a;color:#ffffff;\"><p style=\"margin:0;font-size:12px;letter-spacing:0.12em;text-transform:uppercase;\">Ferryspeed TrailerHub</p><h1 style=\"margin:8px 0 0 0;font-size:22px;\">Damage Report</h1></td></tr>",
    `<tr><td style=\"padding:18px 24px;\"><table role=\"presentation\" cellspacing=\"0\" cellpadding=\"0\" style=\"border-collapse:collapse;width:100%;font-size:14px;\">${rowsHtml}</table>`,
    `<p style=\"margin:16px 0 8px 0;font-weight:700;\">Damage Description</p><p style=\"margin:0;white-space:pre-wrap;\">${escape(valueOrDash(facts.description))}</p>`,
    `<p style=\"margin:16px 0 8px 0;font-weight:700;\">Notes</p><p style=\"margin:0;white-space:pre-wrap;\">${escape(valueOrDash(facts.notes))}</p>`,
    wording,
    "</td></tr>",
    `<tr><td style=\"padding:12px 24px;background:#f8fafc;color:#64748b;font-size:12px;\">${escape(REPORT_FOOTER_LINE)}</td></tr>`,
    "</table></body></html>",
  ].join("");
};
