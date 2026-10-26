import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/database.types";
import {
  LIVE_VESSEL_INSPECTION_DAMAGE_SEVERITIES,
  type LiveVesselInspectionDamageSeverity,
} from "@/lib/operations/persist-inspection-damage";

export const INSURANCE_DAMAGE_DIAGRAM_VIEWS = [
  "left",
  "right",
  "front",
  "rear",
  "roof",
  "undercarriage",
  "interior",
] as const;

export type InsuranceDamageDiagramView = (typeof INSURANCE_DAMAGE_DIAGRAM_VIEWS)[number];

export type InsuranceDamageReportStatus = "pending_signature" | "signed";

export const INSURANCE_DAMAGE_LOCATIONS: Array<{
  view: InsuranceDamageDiagramView;
  label: string;
  x: number;
  y: number;
}> = [
  { view: "front", label: "Front", x: 0.5, y: 0.45 },
  { view: "rear", label: "Rear", x: 0.5, y: 0.45 },
  { view: "left", label: "Left side", x: 0.58, y: 0.42 },
  { view: "right", label: "Right side", x: 0.58, y: 0.42 },
  { view: "roof", label: "Roof", x: 0.58, y: 0.35 },
  { view: "undercarriage", label: "Undercarriage", x: 0.58, y: 0.72 },
  { view: "interior", label: "Interior", x: 0.5, y: 0.5 },
];

export const INSURANCE_FORM_REQUIRED_MESSAGE =
  "Save the insurance damage form before completing a damaged inspection.";

export const INSURANCE_DAMAGE_CLEAR_BLOCKED_MESSAGE =
  "This trailer has an insurance damage report. Damage cannot be cleared while that report is pending signature or signed.";

export const INSURANCE_REPORT_SIGNED_MESSAGE =
  "This insurance report is signed and cannot be changed.";

export const INSURANCE_INCIDENT_NUMBER_MAX = 80;
export const INSURANCE_QUAY_RESPONSIBLE_MAX = 120;

export const normalizeInsuranceOptionalField = (value: string | null | undefined, maxLength: number) => {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) {
    return null;
  }

  if (trimmed.length > maxLength) {
    throw new Error(maxLength === INSURANCE_INCIDENT_NUMBER_MAX
      ? "Incident Number must be 80 characters or fewer."
      : "Quay Responsible must be 120 characters or fewer.");
  }

  return trimmed;
};

export const INSURANCE_STATUS_UNCONFIRMED_MESSAGE =
  "Insurance damage form status could not be confirmed. The inspection was not changed.";

export type InsuranceDamageMarkDraft = {
  clientKey: string;
  diagramView: InsuranceDamageDiagramView;
  positionX: number;
  positionY: number;
  damageType: string;
  severity: LiveVesselInspectionDamageSeverity;
  description: string;
  photoIds: string[];
};

export type InsuranceDamagePhotoOption = {
  id: string;
  fileName: string | null;
  category: string | null;
};

const isDiagramView = (value: string): value is InsuranceDamageDiagramView =>
  (INSURANCE_DAMAGE_DIAGRAM_VIEWS as readonly string[]).includes(value);

const isSeverity = (value: string): value is LiveVesselInspectionDamageSeverity =>
  (LIVE_VESSEL_INSPECTION_DAMAGE_SEVERITIES as readonly string[]).includes(value);

export const clampDiagramPosition = (value: number) => {
  if (!Number.isFinite(value)) {
    return 0;
  }

  return Math.min(1, Math.max(0, Math.round(value * 10000) / 10000));
};

export const isInsuranceReportEditable = (status: InsuranceDamageReportStatus | null) => status !== "signed";

export const damagedInspectionInsuranceGate = (status: InsuranceDamageReportStatus | null) => {
  if (status === "pending_signature" || status === "signed") {
    return { allowed: true as const, message: null };
  }

  return { allowed: false as const, message: INSURANCE_FORM_REQUIRED_MESSAGE };
};

export const inspectionDamageClearance = (status: InsuranceDamageReportStatus | null) => {
  if (status === "pending_signature" || status === "signed") {
    return { allowed: false as const, message: INSURANCE_DAMAGE_CLEAR_BLOCKED_MESSAGE };
  }

  return { allowed: true as const, message: null };
};

export const insuranceDamageReportPath = (vesselOperationId: string, vesselTrailerId: string) =>
  `/dashboard/vessel-operations/${vesselOperationId}/insurance-damage/${vesselTrailerId}`;

export function validateInsuranceDamageMarks(marks: InsuranceDamageMarkDraft[], allowedPhotoIds: readonly string[]) {
  const allowed = new Set(allowedPhotoIds);

  return marks.map((mark) => {
    if (!isDiagramView(mark.diagramView)) {
      throw new Error("Each damage mark needs a diagram view.");
    }

    if (!isSeverity(mark.severity)) {
      throw new Error("Each damage mark needs a severity.");
    }

    const description = mark.description.trim();
    if (!description || description.length > 2000) {
      throw new Error("Each damage mark needs a description.");
    }

    const photoIds = [...new Set(mark.photoIds)];
    if (photoIds.some((photoId) => !allowed.has(photoId))) {
      throw new Error("Photo does not belong to this trailer.");
    }

    return {
      diagram_view: mark.diagramView,
      position_x: clampDiagramPosition(mark.positionX),
      position_y: clampDiagramPosition(mark.positionY),
      damage_type: mark.damageType.trim(),
      severity: mark.severity,
      description,
      photo_ids: photoIds,
    };
  });
}

type InsuranceClient = Pick<SupabaseClient<Database>, "from" | "rpc">;

const isReportStatus = (value: string | null | undefined): value is InsuranceDamageReportStatus =>
  value === "pending_signature" || value === "signed";

export async function readInsuranceDamageReportStatus(client: InsuranceClient, vesselTrailerId: string) {
  const { data, error } = await client
    .from("insurance_damage_reports")
    .select("status")
    .eq("vessel_trailer_id", vesselTrailerId)
    .maybeSingle();

  if (error) {
    return { status: null, error: INSURANCE_STATUS_UNCONFIRMED_MESSAGE };
  }

  return {
    status: isReportStatus(data?.status) ? data.status : null,
    error: null,
  };
}

export async function loadInsuranceDamageReport(client: InsuranceClient, vesselTrailerId: string) {
  const reportResult = await client
    .from("insurance_damage_reports")
    .select("id, status, vessel_operation_id, updated_at, incident_number, quay_responsible")
    .eq("vessel_trailer_id", vesselTrailerId)
    .maybeSingle();

  if (reportResult.error) {
    return { report: null, marks: [] as InsuranceDamageMarkDraft[], error: INSURANCE_STATUS_UNCONFIRMED_MESSAGE };
  }

  if (!reportResult.data || !isReportStatus(reportResult.data.status)) {
    return { report: null, marks: [] as InsuranceDamageMarkDraft[], error: null };
  }

  const markResult = await client
    .from("insurance_damage_marks")
    .select("id, diagram_view, position_x, position_y, damage_type, severity, description")
    .eq("report_id", reportResult.data.id);

  if (markResult.error || !markResult.data) {
    return { report: null, marks: [] as InsuranceDamageMarkDraft[], error: INSURANCE_STATUS_UNCONFIRMED_MESSAGE };
  }

  const markIds = markResult.data.map((mark) => mark.id);
  const linkResult = markIds.length
    ? await client.from("insurance_damage_mark_photos").select("mark_id, photo_id").in("mark_id", markIds)
    : { data: [], error: null };

  if (linkResult.error || !linkResult.data) {
    return { report: null, marks: [] as InsuranceDamageMarkDraft[], error: INSURANCE_STATUS_UNCONFIRMED_MESSAGE };
  }

  const photosByMark = new Map<string, string[]>();
  for (const link of linkResult.data) {
    const current = photosByMark.get(link.mark_id) ?? [];
    current.push(link.photo_id);
    photosByMark.set(link.mark_id, current);
  }

  const marks = markResult.data.flatMap((mark) => {
    if (!isDiagramView(mark.diagram_view) || !isSeverity(mark.severity)) {
      return [];
    }

    return [{
      clientKey: mark.id,
      diagramView: mark.diagram_view,
      positionX: Number(mark.position_x),
      positionY: Number(mark.position_y),
      damageType: mark.damage_type ?? "",
      severity: mark.severity,
      description: mark.description,
      photoIds: photosByMark.get(mark.id) ?? [],
    }];
  });

  return {
    report: {
      id: reportResult.data.id,
      status: reportResult.data.status,
      vesselOperationId: reportResult.data.vessel_operation_id,
      updatedAt: reportResult.data.updated_at,
      incidentNumber: reportResult.data.incident_number?.trim() ?? "",
      quayResponsible: reportResult.data.quay_responsible?.trim() ?? "",
    },
    marks,
    error: null,
  };
}

export async function savePendingInsuranceDamageReport(
  client: InsuranceClient,
  input: {
    vesselTrailerId: string;
    vesselOperationId: string;
    operator: string;
    marks: InsuranceDamageMarkDraft[];
    allowedPhotoIds: readonly string[];
    incidentNumber?: string | null;
    quayResponsible?: string | null;
  },
) {
  if (input.marks.length > 0) {
    validateInsuranceDamageMarks(input.marks, input.allowedPhotoIds);
  }

  const payload = input.marks.length
    ? validateInsuranceDamageMarks(input.marks, input.allowedPhotoIds)
    : [];

  const { data, error } = await client.rpc("save_pending_insurance_damage_report", {
    p_vessel_trailer_id: input.vesselTrailerId,
    p_vessel_operation_id: input.vesselOperationId,
    p_operator: input.operator,
    p_marks: payload as unknown as Json,
  });

  if (error) {
    if (error.message.toLowerCase().includes("signed")) {
      return { reportId: null, error: INSURANCE_REPORT_SIGNED_MESSAGE };
    }

    return { reportId: null, error: error.message };
  }

  if (!data) {
    return { reportId: null, error: null };
  }

  const details = await storePendingInsuranceReportDetails(client, {
    reportId: data,
    incidentNumber: normalizeInsuranceOptionalField(input.incidentNumber, INSURANCE_INCIDENT_NUMBER_MAX),
    quayResponsible: normalizeInsuranceOptionalField(input.quayResponsible, INSURANCE_QUAY_RESPONSIBLE_MAX),
  });
  if (details.error) {
    return { reportId: data, error: details.error };
  }

  return { reportId: data, error: null };
}

export async function storePendingInsuranceReportDetails(
  client: InsuranceClient,
  input: {
    reportId: string;
    incidentNumber: string | null;
    quayResponsible: string | null;
  },
) {
  const { data, error } = await client
    .from("insurance_damage_reports")
    .update({
      incident_number: input.incidentNumber,
      quay_responsible: input.quayResponsible,
    })
    .eq("id", input.reportId)
    .eq("status", "pending_signature")
    .select("id");

  if (error) {
    return { error: error.message };
  }

  if (!data?.length) {
    return { error: INSURANCE_REPORT_SIGNED_MESSAGE };
  }

  return { error: null };
}
