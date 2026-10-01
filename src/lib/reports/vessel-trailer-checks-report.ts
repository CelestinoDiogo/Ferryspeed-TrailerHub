import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import {
  fetchAllVesselPagedRows,
  isVesselTrailerInspectionComplete,
  normalizeTemperatureReadingPoint,
  VESSEL_OPERATION_LIST_PAGE_SIZE,
} from "@/lib/vessel-operations";

const UUID_V4_OR_V1_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CHILD_ID_CHUNK_SIZE = 80;

export type TrailerChecksFilter = "all" | "checked" | "not_checked" | "damage" | "photos" | "temperature";

export type VesselTrailerChecksOperation = {
  id: string;
  vesselName: string | null;
  sailingReference: string | null;
  originPort: string | null;
  berth: string | null;
  expectedArrivalAt: string | null;
  actualArrivalAt: string | null;
  status: string | null;
};

export type VesselTrailerChecksReportRow = {
  vesselTrailerId: string;
  trailerNumber: string;
  dischargedAt: string | null;
  receptionLabel: string;
  checked: boolean;
  checkStatusLabel: string;
  inProgress: boolean;
  temperatureRecorded: boolean;
  frontTemperature: number | null;
  rearTemperature: number | null;
  hasDamage: boolean;
  damageCount: number;
  photoCount: number;
  inspectionCompletedAt: string | null;
};

export type VesselTrailerChecksCounters = {
  totalTrailers: number;
  checked: number;
  notChecked: number;
  withTemperature: number;
  withDamage: number;
  withPhotos: number;
};

export type VesselTrailerChecksReport = {
  operation: VesselTrailerChecksOperation;
  rows: VesselTrailerChecksReportRow[];
  counters: VesselTrailerChecksCounters;
};

type TrailerSource = {
  id: string;
  vessel_operation_id?: string | null;
  created_at?: string | null;
  trailer_number?: string | null;
  arrival_status?: string | null;
  arrival_record_id?: string | null;
  assigned_position?: string | null;
  discharged_at?: string | null;
  status?: string | null;
  inspection_started_at?: string | null;
  inspection_completed_at?: string | null;
  has_damage?: boolean | null;
};

type TemperatureSource = {
  id?: string | null;
  vessel_trailer_id?: string | null;
  temperature_value?: number | string | null;
  reading_point?: string | null;
  recorded_at?: string | null;
};

type DamageSource = {
  id?: string | null;
  vessel_trailer_id?: string | null;
};

type PhotoSource = {
  id?: string | null;
  vessel_trailer_id?: string | null;
};

type OperationSource = {
  id: string;
  vessel_name?: string | null;
  sailing_reference?: string | null;
  origin_port?: string | null;
  berth?: string | null;
  expected_arrival_at?: string | null;
  actual_arrival_at?: string | null;
  status?: string | null;
};

type PagedResult<T> = {
  data: T[] | null;
  error: unknown;
};

const assertValidVesselOperationId = (operationId: string) => {
  const normalized = operationId.trim();
  if (!UUID_V4_OR_V1_REGEX.test(normalized)) {
    throw new Error("Invalid vessel operation id.");
  }

  return normalized;
};

const asFiniteTemperature = (value: number | string | null | undefined) => {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }

  return null;
};

const groupByTrailerId = <T extends { vessel_trailer_id?: string | null }>(rows: T[]) => {
  const grouped = new Map<string, T[]>();
  rows.forEach((row) => {
    const trailerId = row.vessel_trailer_id?.trim();
    if (!trailerId) {
      return;
    }

    const existing = grouped.get(trailerId) ?? [];
    existing.push(row);
    grouped.set(trailerId, existing);
  });
  return grouped;
};

const pickTemperature = (rows: TemperatureSource[], point: "front" | "rear") => {
  const matches = rows
    .map((row) => ({
      value: asFiniteTemperature(row.temperature_value),
      recordedAt: row.recorded_at ? Date.parse(row.recorded_at) : 0,
      point: normalizeTemperatureReadingPoint(row.reading_point),
    }))
    .filter((row) => row.point === point && row.value !== null)
    .sort((left, right) => right.recordedAt - left.recordedAt);

  return matches[0]?.value ?? null;
};

export const getTrailerChecksReceptionLabel = (trailer: Pick<
  TrailerSource,
  "arrival_status" | "arrival_record_id" | "assigned_position" | "discharged_at" | "status"
>) => {
  const arrivalStatus = (trailer.arrival_status ?? "").trim().toLowerCase();
  const status = (trailer.status ?? "").trim().toLowerCase();

  if (arrivalStatus === "cancelled" || status === "cancelled") {
    return "Cancelled";
  }

  if (arrivalStatus === "no_show" || status === "no_show") {
    return "No Show";
  }

  if (arrivalStatus === "not_discharged" || status === "not_discharged") {
    return "Not Discharged";
  }

  if ((trailer.assigned_position ?? "").trim()) {
    return "Received in Compound";
  }

  if (trailer.arrival_record_id) {
    return "Received";
  }

  if (arrivalStatus === "arrived" || Boolean(trailer.discharged_at)) {
    return "Reception Pending";
  }

  return "Expected";
};

export const getTrailerCheckStatusLabel = (checked: boolean, hasDamage: boolean) => {
  if (!checked) {
    return "Not Checked";
  }

  return hasDamage ? "Checked — Damage Recorded" : "Checked — No Damage";
};

export function buildVesselTrailerChecksReportRows(input: {
  trailers: TrailerSource[];
  temperatures: TemperatureSource[];
  damages: DamageSource[];
  photos: PhotoSource[];
}): VesselTrailerChecksReportRow[] {
  const temperaturesByTrailer = groupByTrailerId(input.temperatures);
  const damagesByTrailer = groupByTrailerId(input.damages);
  const photosByTrailer = groupByTrailerId(input.photos);
  const seen = new Set<string>();
  const rows: VesselTrailerChecksReportRow[] = [];

  input.trailers.forEach((trailer) => {
    const vesselTrailerId = trailer.id?.trim();
    if (!vesselTrailerId || seen.has(vesselTrailerId)) {
      return;
    }

    seen.add(vesselTrailerId);
    const temperatures = temperaturesByTrailer.get(vesselTrailerId) ?? [];
    const frontTemperature = pickTemperature(temperatures, "front");
    const rearTemperature = pickTemperature(temperatures, "rear");
    const damageCount = damagesByTrailer.get(vesselTrailerId)?.length ?? 0;
    const photoCount = photosByTrailer.get(vesselTrailerId)?.length ?? 0;
    const checked = isVesselTrailerInspectionComplete(trailer);
    const hasDamage = trailer.has_damage === true || damageCount > 0;

    rows.push({
      vesselTrailerId,
      trailerNumber: trailer.trailer_number?.trim() || "—",
      dischargedAt: trailer.discharged_at ?? null,
      receptionLabel: getTrailerChecksReceptionLabel(trailer),
      checked,
      checkStatusLabel: getTrailerCheckStatusLabel(checked, hasDamage),
      inProgress: Boolean(trailer.inspection_started_at) && !checked,
      temperatureRecorded: frontTemperature !== null || rearTemperature !== null,
      frontTemperature,
      rearTemperature,
      hasDamage,
      damageCount,
      photoCount,
      inspectionCompletedAt: trailer.inspection_completed_at ?? null,
    });
  });

  return rows;
}

export function summarizeTrailerChecks(rows: VesselTrailerChecksReportRow[]): VesselTrailerChecksCounters {
  return {
    totalTrailers: rows.length,
    checked: rows.filter((row) => row.checked).length,
    notChecked: rows.filter((row) => !row.checked).length,
    withTemperature: rows.filter((row) => row.temperatureRecorded).length,
    withDamage: rows.filter((row) => row.hasDamage).length,
    withPhotos: rows.filter((row) => row.photoCount > 0).length,
  };
}

export function filterTrailerChecksRows(rows: VesselTrailerChecksReportRow[], filter: TrailerChecksFilter) {
  switch (filter) {
    case "checked":
      return rows.filter((row) => row.checked);
    case "not_checked":
      return rows.filter((row) => !row.checked);
    case "damage":
      return rows.filter((row) => row.hasDamage);
    case "photos":
      return rows.filter((row) => row.photoCount > 0);
    case "temperature":
      return rows.filter((row) => row.temperatureRecorded);
    case "all":
    default:
      return rows;
  }
}

export function buildTrailerCheckReviewHref(operationId: string, vesselTrailerId: string) {
  const returnTo = `/dashboard/vessel-operations/${operationId}/trailer-checks`;
  const params = new URLSearchParams({
    mode: "review",
    returnTo,
  });

  return `/dashboard/vessel-operations/${operationId}/boat-check/${vesselTrailerId}?${params.toString()}`;
}

const readErrorMessage = (error: unknown, fallback: string) => {
  if (error instanceof Error && error.message) {
    return error.message;
  }

  if (error && typeof error === "object" && "message" in error && typeof error.message === "string" && error.message) {
    return error.message;
  }

  return fallback;
};

async function loadPagedChildRows<T extends { vessel_trailer_id?: string | null }>(
  supabase: SupabaseClient<Database>,
  table: "vessel_inspection_temperatures" | "vessel_inspection_damages" | "vessel_inspection_photos",
  columns: string,
  trailerIds: string[],
) {
  const rows: T[] = [];

  for (let index = 0; index < trailerIds.length; index += CHILD_ID_CHUNK_SIZE) {
    const chunk = trailerIds.slice(index, index + CHILD_ID_CHUNK_SIZE);
    const page = await fetchAllVesselPagedRows<T>(async (from, to) => {
      const { data, error } = await supabase
        .from(table)
        .select(columns)
        .in("vessel_trailer_id", chunk)
        .order("id", { ascending: true })
        .range(from, to);

      if (error) {
        return { data: null, error: new Error(readErrorMessage(error, "Unable to load trailer check evidence.")) };
      }

      return { data: (data ?? []) as unknown as T[], error: null } satisfies PagedResult<T>;
    }, VESSEL_OPERATION_LIST_PAGE_SIZE);
    rows.push(...page);
  }

  return rows;
}

export async function loadVesselTrailerChecksReport(
  supabase: SupabaseClient<Database>,
  vesselOperationId: string,
): Promise<VesselTrailerChecksReport> {
  const operationId = assertValidVesselOperationId(vesselOperationId);
  const { data: operationData, error: operationError } = await supabase
    .from("vessel_operations")
    .select("id, vessel_name, sailing_reference, origin_port, berth, expected_arrival_at, actual_arrival_at, status")
    .eq("id", operationId)
    .single();

  if (operationError || !operationData) {
    throw new Error(readErrorMessage(operationError, "Unable to load vessel operation."));
  }

  const trailers = await fetchAllVesselPagedRows<TrailerSource>(async (from, to) => {
    const { data, error } = await supabase
      .from("vessel_operation_trailers")
      .select("id, trailer_number, arrival_status, arrival_record_id, assigned_position, discharged_at, status, inspection_started_at, inspection_completed_at, has_damage")
      .eq("vessel_operation_id", operationId)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to);

    if (error) {
      return { data: null, error: new Error(readErrorMessage(error, "Unable to load vessel trailers.")) };
    }

    return { data: (data ?? []) as TrailerSource[], error: null };
  });

  const trailerIds = trailers.map((trailer) => trailer.id).filter((id): id is string => Boolean(id));
  const [temperatures, damages, photos] = trailerIds.length
    ? await Promise.all([
        loadPagedChildRows<TemperatureSource>(
          supabase,
          "vessel_inspection_temperatures",
          "id, vessel_trailer_id, temperature_value, reading_point, recorded_at",
          trailerIds,
        ),
        loadPagedChildRows<DamageSource>(supabase, "vessel_inspection_damages", "id, vessel_trailer_id", trailerIds),
        loadPagedChildRows<PhotoSource>(supabase, "vessel_inspection_photos", "id, vessel_trailer_id", trailerIds),
      ])
    : [[], [], []];

  const operation = operationData as OperationSource;
  const rows = buildVesselTrailerChecksReportRows({ trailers, temperatures, damages, photos });

  return {
    operation: {
      id: operation.id,
      vesselName: operation.vessel_name ?? null,
      sailingReference: operation.sailing_reference ?? null,
      originPort: operation.origin_port ?? null,
      berth: operation.berth ?? null,
      expectedArrivalAt: operation.expected_arrival_at ?? null,
      actualArrivalAt: operation.actual_arrival_at ?? null,
      status: operation.status ?? null,
    },
    rows,
    counters: summarizeTrailerChecks(rows),
  };
}
