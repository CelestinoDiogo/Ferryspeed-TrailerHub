import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { fetchAllPagedRows, fetchByIdChunks } from "@/lib/reports/historical-lists-query";
import { resolveHistoricalOwnership, type HistoricalOwnershipSnapshot } from "@/lib/reports/historical-trailer-ownership";
import {
  mapArrivalEvent,
  mapDeliveryCollectionEvent,
  mapDeliveryEvent,
  mapDepartureEvent,
  mapExportCollectionEvent,
  type OperationalSummaryEvent,
} from "@/lib/reports/operational-summary";

type ReportSupabase = SupabaseClient<Database>;

export const OPERATIONAL_SUMMARY_QUERY_STAGES = [
  "vessel_trailers",
  "vessel_operations",
  "departures",
  "delivery_bookings",
  "export_allocations",
  "trailer_lookup",
  "vessel_trailer_lookup",
] as const;

export type OperationalSummaryQueryStage = (typeof OPERATIONAL_SUMMARY_QUERY_STAGES)[number];

export type OperationalSummaryQueryFailure = {
  stage: OperationalSummaryQueryStage;
  code: string | null;
  message: string;
  details: string | null;
  hint: string | null;
};

const asSafeText = (value: unknown): string | null => {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
};

export const readPostgrestErrorFields = (
  error: unknown,
): Pick<OperationalSummaryQueryFailure, "code" | "message" | "details" | "hint"> => {
  if (error && typeof error === "object") {
    const record = error as Record<string, unknown>;
    const message =
      asSafeText(record.message) ??
      (error instanceof Error ? asSafeText(error.message) : null) ??
      "Unknown query error.";
    return {
      code: asSafeText(record.code),
      message,
      details: asSafeText(record.details),
      hint: asSafeText(record.hint),
    };
  }

  if (error instanceof Error) {
    return {
      code: null,
      message: error.message || "Unknown query error.",
      details: null,
      hint: null,
    };
  }

  return {
    code: null,
    message: "Unknown query error.",
    details: null,
    hint: null,
  };
};

export class OperationalSummaryLoadError extends Error {
  readonly stage: OperationalSummaryQueryStage;
  readonly code: string | null;
  readonly details: string | null;
  readonly hint: string | null;
  readonly queryMessage: string;

  constructor(failure: OperationalSummaryQueryFailure) {
    super(`Unable to load Operational Summary: ${failure.stage} — ${failure.message}`);
    this.name = "OperationalSummaryLoadError";
    this.stage = failure.stage;
    this.code = failure.code;
    this.details = failure.details;
    this.hint = failure.hint;
    this.queryMessage = failure.message;
  }

  toDiagnostic(): OperationalSummaryQueryFailure {
    return {
      stage: this.stage,
      code: this.code,
      message: this.queryMessage,
      details: this.details,
      hint: this.hint,
    };
  }
}

export const throwOperationalSummaryQueryError = (stage: OperationalSummaryQueryStage, error: unknown): never => {
  throw new OperationalSummaryLoadError({
    stage,
    ...readPostgrestErrorFields(error),
  });
};

export const formatOperationalSummaryLoadError = (error: unknown): string => {
  if (error instanceof OperationalSummaryLoadError) {
    return error.message;
  }

  const fields = readPostgrestErrorFields(error);
  return `Unable to load Operational Summary: ${fields.message}`;
};

export const logOperationalSummaryLoadError = (error: unknown) => {
  if (error instanceof OperationalSummaryLoadError) {
    const diagnostic = error.toDiagnostic();
    console.error("[operational-summary]", {
      stage: diagnostic.stage,
      code: diagnostic.code,
      message: diagnostic.message,
      details: diagnostic.details,
      hint: diagnostic.hint,
    });
    return;
  }

  console.error("[operational-summary]", {
    stage: null,
    code: null,
    message: formatOperationalSummaryLoadError(error),
    details: null,
    hint: null,
  });
};

const queryStage = async <T>(
  stage: OperationalSummaryQueryStage,
  run: () => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> => {
  try {
    const { data, error } = await run();
    if (error) {
      throw throwOperationalSummaryQueryError(stage, error);
    }
    return data ?? [];
  } catch (caught) {
    if (caught instanceof OperationalSummaryLoadError) {
      throw caught;
    }
    throw throwOperationalSummaryQueryError(stage, caught);
  }
};

const queryPagedStage = async <T>(
  stage: OperationalSummaryQueryStage,
  runPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> => {
  try {
    return await fetchAllPagedRows(async (from, to) => {
      try {
        const { data, error } = await runPage(from, to);
        if (error) {
          throw throwOperationalSummaryQueryError(stage, error);
        }
        return { data, error: null };
      } catch (caught) {
        if (caught instanceof OperationalSummaryLoadError) {
          throw caught;
        }
        throw throwOperationalSummaryQueryError(stage, caught);
      }
    });
  } catch (caught) {
    if (caught instanceof OperationalSummaryLoadError) {
      throw caught;
    }
    throw throwOperationalSummaryQueryError(stage, caught);
  }
};

export async function loadOperationalSummaryEvents(supabase: ReportSupabase): Promise<OperationalSummaryEvent[]> {
  const [vesselRows, operationRows, departureRows, bookingRows, exportRows] = await Promise.all([
    queryPagedStage("vessel_trailers", (from, to) =>
      supabase
        .from("vessel_operation_trailers")
        .select(
          "id, trailer_number, customer, booking_reference, load_status, planning_notes, arrived_at, arrival_confirmed_at, arrival_status, status, cancelled_at, no_show_at, vessel_operation_id, ownership_type, trailer_source, external_company",
        )
        .range(from, to),
    ),
    queryPagedStage("vessel_operations", (from, to) =>
      supabase.from("vessel_operations").select("id, vessel_name, origin_port").range(from, to),
    ),
    queryPagedStage("departures", (from, to) =>
      supabase
        .from("trailers")
        .select(
          "id, trailer_number, departure_date, departure_time, customer, load_status, notes, operational_status, trailer_source, external_company, is_local, source_vessel_operation_trailer_id",
        )
        .not("departure_date", "is", null)
        .range(from, to),
    ),
    queryPagedStage("delivery_bookings", (from, to) =>
      supabase
        .from("delivery_bookings")
        .select(
          "id, trailer_id, customer, booking_reference, delivery_location, status, delivered_at, collected_at, notes, driver:drivers(display_name), trailers(trailer_number, trailer_source, external_company, is_local, source_vessel_operation_trailer_id)",
        )
        .range(from, to),
    ),
    queryPagedStage("export_allocations", (from, to) =>
      supabase
        .from("export_allocations")
        .select("id, trailer_id, trailer_number, customer, booking_reference, haulier, status, collected_loaded_at, cancelled_at, notes")
        .range(from, to),
    ),
  ]);

  const operations = new Map(operationRows.map((row) => [row.id, row]));
  const bookingList = bookingRows as Array<Record<string, unknown>>;
  const departureList = departureRows as Array<Record<string, unknown>>;
  const exportList = exportRows as Array<Record<string, unknown>>;
  const exportTrailerIds = Array.from(
    new Set(exportList.map((row) => row.trailer_id).filter((value): value is string => Boolean(value))),
  );

  const exportTrailerRows = await fetchByIdChunks(exportTrailerIds, async (chunk) => ({
    data: await queryStage("trailer_lookup", () =>
      supabase
        .from("trailers")
        .select("id, trailer_source, external_company, is_local, source_vessel_operation_trailer_id")
        .in("id", chunk),
    ),
    error: null,
  }));
  const exportTrailerMap = new Map(exportTrailerRows.map((row) => [row.id, row]));

  const sourceIds = Array.from(
    new Set(
      [
        ...departureList.map((row) => row.source_vessel_operation_trailer_id),
        ...bookingList.map(
          (row) =>
            (row.trailers as { source_vessel_operation_trailer_id?: string | null } | null)?.source_vessel_operation_trailer_id,
        ),
        ...exportList.map((row) => exportTrailerMap.get(row.trailer_id as string)?.source_vessel_operation_trailer_id),
      ].filter((value): value is string => Boolean(value)),
    ),
  );

  const sourceRows = await fetchByIdChunks(sourceIds, async (chunk) => ({
    data: await queryStage("vessel_trailer_lookup", () =>
      supabase.from("vessel_operation_trailers").select("id, ownership_type, trailer_source, external_company").in("id", chunk),
    ),
    error: null,
  }));
  const sourceMap = new Map(sourceRows.map((row) => [row.id, row as HistoricalOwnershipSnapshot & { id: string }]));

  const nextEvents: OperationalSummaryEvent[] = [];

  for (const row of vesselRows) {
    const operation = operations.get(row.vessel_operation_id);
    const mapped = mapArrivalEvent({
      ...row,
      vessel_name: operation?.vessel_name ?? null,
      origin_port: operation?.origin_port ?? null,
    });
    if (mapped) nextEvents.push(mapped);
  }

  for (const row of departureList) {
    const source = sourceMap.get(row.source_vessel_operation_trailer_id as string);
    const mapped = mapDepartureEvent({
      id: row.id as string,
      trailer_number: row.trailer_number as string | null,
      departure_date: row.departure_date as string | null,
      departure_time: row.departure_time as string | null,
      customer: row.customer as string | null,
      load_status: row.load_status as string | null,
      notes: row.notes as string | null,
      operational_status: row.operational_status as string | null,
      ownership_type: source?.ownership_type ?? null,
      trailer_source: (row.trailer_source as string | null) ?? source?.trailer_source ?? null,
      external_company: (row.external_company as string | null) ?? source?.external_company ?? null,
      is_local: row.is_local as boolean | null,
    });
    if (mapped) nextEvents.push(mapped);
  }

  for (const row of bookingList) {
    const trailer = row.trailers as {
      trailer_number?: string | null;
      trailer_source?: string | null;
      external_company?: string | null;
      is_local?: boolean | null;
      source_vessel_operation_trailer_id?: string | null;
    } | null;
    const source = trailer?.source_vessel_operation_trailer_id ? sourceMap.get(trailer.source_vessel_operation_trailer_id) : null;
    const ownershipType = resolveHistoricalOwnership({
      sourceSnapshot: source ?? {
        ownership_type: null,
        trailer_source: trailer?.trailer_source,
        external_company: trailer?.external_company,
        is_local: trailer?.is_local,
      },
    });
    const shared = {
      id: row.id as string,
      trailer_number: trailer?.trailer_number ?? null,
      customer: row.customer as string | null,
      booking_reference: row.booking_reference as string | null,
      status: row.status as string | null,
      notes: row.notes as string | null,
      driver_name: (row.driver as { display_name?: string | null } | null)?.display_name ?? null,
      ownership_type: ownershipType,
      trailer_source: trailer?.trailer_source ?? source?.trailer_source ?? null,
      external_company: trailer?.external_company ?? source?.external_company ?? null,
      is_local: trailer?.is_local ?? null,
    };

    const delivery = mapDeliveryEvent({
      ...shared,
      delivery_location: row.delivery_location as string | null,
      delivered_at: row.delivered_at as string | null,
    });
    if (delivery) nextEvents.push(delivery);

    const collection = mapDeliveryCollectionEvent({
      ...shared,
      collected_at: row.collected_at as string | null,
    });
    if (collection) nextEvents.push(collection);
  }

  for (const row of exportList) {
    const trailer = exportTrailerMap.get(row.trailer_id as string);
    const source = trailer?.source_vessel_operation_trailer_id ? sourceMap.get(trailer.source_vessel_operation_trailer_id) : null;
    const mapped = mapExportCollectionEvent({
      id: row.id as string,
      trailer_number: row.trailer_number as string | null,
      customer: row.customer as string | null,
      booking_reference: row.booking_reference as string | null,
      haulier: row.haulier as string | null,
      status: row.status as string | null,
      collected_loaded_at: row.collected_loaded_at as string | null,
      cancelled_at: row.cancelled_at as string | null,
      notes: row.notes as string | null,
      ownership_type: source?.ownership_type ?? null,
      trailer_source: trailer?.trailer_source ?? source?.trailer_source ?? null,
      external_company: trailer?.external_company ?? source?.external_company ?? null,
      is_local: trailer?.is_local ?? null,
    });
    if (mapped) nextEvents.push(mapped);
  }

  return nextEvents;
}
