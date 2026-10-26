import "server-only";

import { EmailProviderError, getDamageReportRecipient, isGmailConfigured, sendEmail } from "@/lib/email/gmail-provider";
import type { Json } from "@/lib/database.types";
import { buildInsuranceDamagePdf } from "@/lib/operations/insurance-damage-pdf";
import { decideInsuranceEmailClaim, deliverInsurancePdfEmail, insuranceEmailDeliveryState, type InsuranceEmailDeliveryState } from "@/lib/operations/insurance-damage-email";
import { FERRYSPEED_LOGO_PNG_BASE64 } from "@/lib/operations/insurance-damage-logo";
import {
  INSURANCE_INCIDENT_NUMBER_MAX,
  INSURANCE_QUAY_RESPONSIBLE_MAX,
  normalizeInsuranceOptionalField,
  storePendingInsuranceReportDetails,
} from "@/lib/operations/insurance-damage-report";
import {
  INSURANCE_DAMAGE_REPORT_BUCKET,
  INSURANCE_PDF_TOO_LARGE_MESSAGE,
  insurancePdfExceedsEmailLimit,
  insuranceReportStoragePrefix,
  insuranceReportUploadReusesStoredReference,
} from "@/lib/operations/insurance-report-reference";
import { createDamageReportServiceClient } from "@/lib/reports/automatic-damage-report";
import { VESSEL_INSPECTION_PHOTO_BUCKET } from "@/lib/vessel-inspection-photos";
import { formatVesselDateTime } from "@/lib/vessel-operations";

const logoBytes = () => {
  const binary = atob(FERRYSPEED_LOGO_PNG_BASE64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
};

const recordedDate = (value: string | null | undefined) => value ? formatVesselDateTime(value) : null;

export async function signInsuranceDamageReportOnServer(input: {
  vesselOperationId: string;
  vesselTrailerId: string;
  signerName: string;
  operator: string;
  signaturePng: Uint8Array;
  incidentNumber?: string | null;
  quayResponsible?: string | null;
}) {
  const client = createDamageReportServiceClient();
  if (!client) {
    return { ok: false as const, status: 503, error: "Insurance report signing is unavailable." };
  }

  const reportResult = await client
    .from("insurance_damage_reports")
    .select("id, status, created_at, vessel_operation_id, vessel_trailer_id, report_reference, incident_number, quay_responsible")
    .eq("vessel_trailer_id", input.vesselTrailerId)
    .eq("vessel_operation_id", input.vesselOperationId)
    .maybeSingle();
  if (reportResult.error || !reportResult.data) {
    return { ok: false as const, status: 404, error: "The insurance report was not found." };
  }
  if (reportResult.data.status === "signed") {
    return { ok: false as const, status: 409, error: "This insurance report is signed and cannot be changed." };
  }

  const [operationResult, trailerResult, markResult] = await Promise.all([
    client.from("vessel_operations").select("vessel_name, sailing_reference").eq("id", input.vesselOperationId).maybeSingle(),
    client.from("vessel_operation_trailers").select("trailer_number, customer, booking_reference, inspection_completed_at").eq("id", input.vesselTrailerId).maybeSingle(),
    client.from("insurance_damage_marks").select("id, diagram_view, position_x, position_y, damage_type, severity, description").eq("report_id", reportResult.data.id),
  ]);
  if (operationResult.error || trailerResult.error || markResult.error || !operationResult.data || !trailerResult.data || !markResult.data?.length) {
    return { ok: false as const, status: 409, error: "Add at least one damage mark before signing." };
  }

  const linkResult = await client.from("insurance_damage_mark_photos").select("photo_id").in("mark_id", markResult.data.map((mark) => mark.id));
  const photoIds = [...new Set((linkResult.data ?? []).map((link) => link.photo_id))];
  const photoResult = photoIds.length
    ? await client.from("vessel_inspection_photos").select("id, file_name, storage_path").in("id", photoIds)
    : { data: [], error: null };
  if (linkResult.error || photoResult.error) {
    return { ok: false as const, status: 503, error: "Insurance report photographs could not be read." };
  }

  const photos = [];
  for (const photo of photoResult.data ?? []) {
    const storagePath = photo.storage_path?.trim() ?? "";
    const downloaded = storagePath ? await client.storage.from(VESSEL_INSPECTION_PHOTO_BUCKET).download(storagePath) : null;
    const bytes = downloaded?.data ? new Uint8Array(await downloaded.data.arrayBuffer()) : new Uint8Array();
    const extension = storagePath.split(".").pop()?.toLowerCase() ?? "";
    const contentType = extension === "png" ? "image/png" : extension === "jpg" || extension === "jpeg" ? "image/jpeg" : "application/octet-stream";
    photos.push({ fileName: photo.file_name?.trim() || "Inspection photograph", bytes, contentType });
  }

  let incidentNumber: string | null;
  let quayResponsible: string | null;
  try {
    incidentNumber = normalizeInsuranceOptionalField(input.incidentNumber ?? reportResult.data.incident_number, INSURANCE_INCIDENT_NUMBER_MAX);
    quayResponsible = normalizeInsuranceOptionalField(input.quayResponsible ?? reportResult.data.quay_responsible, INSURANCE_QUAY_RESPONSIBLE_MAX);
  } catch (validationError) {
    return { ok: false as const, status: 400, error: validationError instanceof Error ? validationError.message : "The insurance report details are not valid." };
  }

  const storedDetails = await storePendingInsuranceReportDetails(client, {
    reportId: reportResult.data.id,
    incidentNumber,
    quayResponsible,
  });
  if (storedDetails.error) {
    return { ok: false as const, status: 409, error: storedDetails.error };
  }

  const reusesStoredReference = insuranceReportUploadReusesStoredReference(reportResult.data.report_reference);
  const allocated = await client.rpc("allocate_insurance_report_reference", {
    p_report_id: reportResult.data.id,
    p_vessel_operation_id: input.vesselOperationId,
  });
  const reportReference = typeof allocated.data === "string" ? allocated.data.trim() : "";
  if (allocated.error || !reportReference) {
    return {
      ok: false as const,
      status: 503,
      error: allocated.error?.message || "The insurance report number could not be allocated.",
    };
  }

  const prefix = insuranceReportStoragePrefix(input.vesselOperationId, input.vesselTrailerId, reportReference);
  const signaturePath = `${prefix}signature.png`;
  const pdfPath = `${prefix}report.pdf`;
  const completedAt = new Date().toISOString();
  const pdf = await buildInsuranceDamagePdf({
    reportReference,
    trailerNumber: trailerResult.data.trailer_number ?? "",
    vesselName: operationResult.data.vessel_name,
    sailingReference: operationResult.data.sailing_reference,
    customer: trailerResult.data.customer,
    bookingReference: trailerResult.data.booking_reference,
    inspectionCompletedAt: recordedDate(trailerResult.data.inspection_completed_at),
    reportCreatedAt: recordedDate(reportResult.data.created_at),
    completedAt: formatVesselDateTime(completedAt),
    incidentNumber,
    quayResponsible,
    signerName: input.signerName,
    operator: input.operator,
    marks: markResult.data.map((mark) => ({
      diagramView: mark.diagram_view,
      positionX: Number(mark.position_x),
      positionY: Number(mark.position_y),
      damageType: mark.damage_type,
      severity: mark.severity,
      description: mark.description,
    })),
    photos,
    signaturePng: input.signaturePng,
    logoPng: logoBytes(),
  });

  if (insurancePdfExceedsEmailLimit(pdf.byteLength)) {
    return { ok: false as const, status: 413, error: INSURANCE_PDF_TOO_LARGE_MESSAGE };
  }

  const signatureUpload = await client.storage.from(INSURANCE_DAMAGE_REPORT_BUCKET).upload(signaturePath, input.signaturePng, {
    contentType: "image/png",
    upsert: reusesStoredReference,
  });
  if (signatureUpload.error) {
    return { ok: false as const, status: 503, error: "The signature could not be stored." };
  }

  const pdfUpload = await client.storage.from(INSURANCE_DAMAGE_REPORT_BUCKET).upload(pdfPath, pdf, {
    contentType: "application/pdf",
    upsert: reusesStoredReference,
  });
  if (pdfUpload.error) {
    return { ok: false as const, status: 503, error: "The insurance PDF could not be stored." };
  }

  const signed = await client.rpc("sign_insurance_damage_report", {
    p_report_id: reportResult.data.id,
    p_vessel_operation_id: input.vesselOperationId,
    p_signer_name: input.signerName,
    p_operator: input.operator,
    p_confirm: true,
    p_report_reference: reportReference,
    p_signature_storage_path: signaturePath,
    p_pdf_storage_path: pdfPath,
  });
  if (signed.error || !signed.data) {
    return { ok: false as const, status: 409, error: signed.error?.message ?? "This insurance report is signed and cannot be changed." };
  }

  return { ok: true as const, reportReference };
}

export async function readInsuranceEmailState(reportId: string): Promise<InsuranceEmailDeliveryState | null> {
  const client = createDamageReportServiceClient();
  if (!client) {
    return null;
  }

  const { data, error } = await client
    .from("insurance_damage_email_claims")
    .select("status, claimed_at")
    .eq("report_id", reportId)
    .maybeSingle();
  if (error) {
    return null;
  }

  const status = data?.status === "claimed" || data?.status === "sent" || data?.status === "failed" || data?.status === "unconfirmed"
    ? data.status
    : null;
  return insuranceEmailDeliveryState({ status, claimedAt: data?.claimed_at ?? null });
}

export async function sendInsuranceDamageReportEmail(input: {
  reportId: string;
  resend: boolean;
  acknowledgeUncertain: boolean;
  operator: string;
  subject: string;
}) {
  const client = createDamageReportServiceClient();
  if (!client) {
    return { status: 503, error: "Insurance report email is unavailable." };
  }

  if (!isGmailConfigured()) {
    return { status: 412, error: "Gmail is not configured." };
  }

  let recipients: string[];
  try {
    recipients = getDamageReportRecipient();
  } catch (error) {
    return { status: error instanceof EmailProviderError ? error.status : 412, error: "No insurance report recipient is configured." };
  }
  if (recipients.length === 0) {
    return { status: 412, error: "No insurance report recipient is configured." };
  }

  const report = await client.from("insurance_damage_reports").select("pdf_storage_path").eq("id", input.reportId).maybeSingle();
  const pdfPath = report.data?.pdf_storage_path?.trim() ?? "";
  if (!pdfPath) {
    return { status: 409, error: "Sign the insurance report before sending it." };
  }

  const deliveryState = await readInsuranceEmailState(input.reportId);
  if (!deliveryState) {
    return { status: 503, error: "Insurance report email is unavailable." };
  }

  const decision = decideInsuranceEmailClaim({
    state: deliveryState,
    resend: input.resend,
    acknowledgeUncertain: input.acknowledgeUncertain,
  });
  if (decision === "in_progress") {
    return { status: 409, error: "An insurance report email is already in progress." };
  }
  if (decision === "require_resend") {
    return { status: 409, error: "Confirm this insurance report before sending it again." };
  }
  if (decision === "require_acknowledgement") {
    return { status: 409, error: "Confirm the uncertain insurance email before sending it again." };
  }

  return deliverInsurancePdfEmail({
    claim: async () => {
      const claimed = await client.rpc("claim_insurance_damage_email", {
        p_report_id: input.reportId,
        p_resend: input.resend,
        p_acknowledge_uncertain: input.acknowledgeUncertain,
      });
      if (claimed.error) {
        throw new Error("Insurance report email is unavailable.");
      }
      return claimed.data;
    },
    complete: async (outcome, claimedAt, providerMessageId, errorCode) => {
      const completed = await client.rpc("complete_insurance_damage_email", {
        p_report_id: input.reportId,
        p_claimed_at: claimedAt,
        p_outcome: outcome,
        p_provider_message_id: providerMessageId,
        p_error_code: errorCode,
        p_operator: input.operator,
        p_recipients: recipients as unknown as Json,
        p_subject: input.subject,
      });
      if (completed.error || (completed.data !== "updated" && completed.data !== "lost")) {
        return "lost";
      }
      return completed.data;
    },
    downloadPdf: async () => {
      const downloaded = await client.storage.from(INSURANCE_DAMAGE_REPORT_BUCKET).download(pdfPath);
      if (downloaded.error || !downloaded.data) {
        return null;
      }
      return new Uint8Array(await downloaded.data.arrayBuffer());
    },
    send: async (pdf, signal) => {
      const accepted = await sendEmail({
        to: recipients,
        subject: input.subject,
        text: "The signed Ferryspeed insurance damage report is attached.",
        attachments: [{ filename: "insurance-damage-report.pdf", contentType: "application/pdf", content: pdf }],
        signal,
      });
      return { providerMessageId: accepted.providerMessageId };
    },
  });
}

export async function downloadInsuranceDamagePdf(pdfPath: string) {
  const client = createDamageReportServiceClient();
  if (!client) {
    return null;
  }

  const downloaded = await client.storage.from(INSURANCE_DAMAGE_REPORT_BUCKET).download(pdfPath);
  if (downloaded.error || !downloaded.data) {
    return null;
  }

  return new Uint8Array(await downloaded.data.arrayBuffer());
}
