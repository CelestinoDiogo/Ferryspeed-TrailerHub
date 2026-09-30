import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import {
  DELIVERY_OFF_COMPOUND_STATUS_QUERY_VALUES,
  type ExportAllocationRecord,
} from "@/lib/export-allocation";
import { fetchAllImportPagedRows } from "@/lib/imports/fetch-import-trailers";
import { getVesselOperationReport } from "@/lib/vessel-report";

export type ReportSupabase = SupabaseClient<Database>;
const UUID_V4_OR_V1_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const assertValidVesselOperationId = (operationId: string) => {
  const normalized = operationId.trim();
  if (!UUID_V4_OR_V1_REGEX.test(normalized)) {
    throw new Error("Invalid vessel operation id.");
  }

  return normalized;
};

export async function loadExportAllocationsForReport(supabase: ReportSupabase) {
  const queryColumns = `
    id,
    trailer_id,
    trailer_number,
    customer,
    collection_address,
    haulier,
    booking_reference,
    load_type,
    collection_date,
    expected_return_at,
    priority,
    status,
    notes,
    allocated_at,
    delivered_empty_at,
    waiting_loading_at,
    collected_loaded_at,
    completed_at,
    collected_by_haulier_at,
    loading_started_at,
    loaded_at,
    returned_at,
    shipped_at,
    cancelled_at,
    created_at,
    updated_at,
    escort_needed,
    delivered_with_escort
  `;

  const fallbackColumns = `
    id,
    trailer_id,
    trailer_number,
    customer,
    collection_address,
    haulier,
    booking_reference,
    load_type,
    collection_date,
    expected_return_at,
    priority,
    status,
    notes,
    allocated_at,
    delivered_empty_at,
    waiting_loading_at,
    collected_loaded_at,
    completed_at,
    created_at,
    updated_at
  `;

  const loadPage = (columns: string) => (from: number, to: number) =>
    supabase
      .from("export_allocations")
      .select(columns)
      .order("collection_date", { ascending: true })
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, to);

  try {
    return await fetchAllImportPagedRows(loadPage(queryColumns)) as unknown as ExportAllocationRecord[];
  } catch (error) {
    try {
      return await fetchAllImportPagedRows(loadPage(fallbackColumns)) as unknown as ExportAllocationRecord[];
    } catch (fallbackError) {
      const fallback = fallbackError instanceof Error ? fallbackError : error;
      throw new Error(fallback instanceof Error ? fallback.message : "Unable to load export allocations.");
    }
  }
}

export async function loadDeliveriesForReport(supabase: ReportSupabase) {
  const { data, error } = await supabase
    .from("delivery_bookings")
    .select(
      `id, trailer_id, delivery_date, delivery_time, customer, consignee,
       delivery_location, booking_reference, escort_required, delivered_with_escort, status, notes, created_at,
       delivered_at, waiting_collection_since, collection_due_date, collected_at,
       demurrage_free_days, demurrage_daily_rate, demurrage_currency, demurrage_notes,
       trailers(trailer_number, compound_position, departure_date)`,
    )
    .order("delivery_date", { ascending: true })
    .order("delivery_time", { ascending: true });

  if (error) {
    throw new Error(error.message || "Unable to load delivery bookings report data.");
  }

  return (data ?? []) as Array<Record<string, unknown>>;
}

export async function loadCompoundReportData(
  supabase: ReportSupabase,
  todayKey: string,
  exportActiveStatuses: readonly string[],
) {
  const [
    { data: trailersData, error: trailersError },
    { data: bookingsData, error: bookingsError },
    { data: offCompoundDeliveriesData, error: offCompoundDeliveriesError },
    { data: exportAllocationsData, error: exportAllocationsError },
  ] = await Promise.all([
    supabase
      .from("trailers")
      .select(
        "id, trailer_number, load_status, operational_status, customer, consignee, container_number, compound_position, departure_date, is_local, trailer_source, external_company",
      )
      .is("departure_date", null)
      .neq("is_local", true)
      .order("compound_position", { ascending: true }),
    supabase
      .from("delivery_bookings")
      .select(
        "id, trailer_id, delivery_date, delivery_time, customer, consignee, delivery_location, booking_reference, escort_required, status, notes",
      )
      .not("status", "in", '("collected","cancelled")')
      .gte("delivery_date", todayKey),
    supabase
      .from("delivery_bookings")
      .select("trailer_id, status")
      .in("status", [...DELIVERY_OFF_COMPOUND_STATUS_QUERY_VALUES]),
    supabase
      .from("export_allocations")
      .select("trailer_id, status, updated_at")
      .in("status", [...exportActiveStatuses]),
  ]);

  if (trailersError) {
    throw new Error(trailersError.message || "Unable to load compound trailers.");
  }

  if (bookingsError) {
    throw new Error(bookingsError.message || "Unable to load compound deliveries.");
  }

  if (offCompoundDeliveriesError) {
    throw new Error(offCompoundDeliveriesError.message || "Unable to load off-compound deliveries.");
  }

  if (exportAllocationsError) {
    throw new Error(exportAllocationsError.message || "Unable to load export allocation status for compound report.");
  }

  return {
    trailersData: (trailersData ?? []) as Array<Record<string, unknown>>,
    bookingsData: (bookingsData ?? []) as Array<Record<string, unknown>>,
    offCompoundDeliveriesData: (offCompoundDeliveriesData ?? []) as Array<Record<string, unknown>>,
    exportAllocationsData: (exportAllocationsData ?? []) as Array<Record<string, unknown>>,
  };
}

export async function loadVesselArrivalsReportData(
  supabase: ReportSupabase,
  operationId: string,
) {
  const [operationResult, trailersResult] = await Promise.all([
    supabase
      .from("vessel_operations")
      .select("id, vessel_name, sailing_reference, origin_port, berth, expected_arrival_at, actual_arrival_at, status, list_status, list_confirmed_at, list_confirmed_by, notes, created_at, updated_at")
      .eq("id", operationId)
      .single(),
    supabase
      .from("vessel_operation_trailers")
      .select("id, vessel_operation_id, trailer_id, trailer_number, customer, booking_reference, full_load_for_customer, load_status, load_description, temperature_required, expected_front_temperature, expected_rear_temperature, expected_temperature_unit, priority_level, priority_reason, planned_destination, planning_notes, ownership_type, trailer_source, external_company, status, arrived_at, discharged_at, arrival_status, arrival_confirmed_at, arrival_record_id, arrival_confirmed_by, inspection_started_at, inspection_completed_at, position_assigned_at, assigned_position, has_damage, has_temperature_alert, created_at, updated_at")
      .eq("vessel_operation_id", operationId)
      .order("created_at", { ascending: true }),
  ]);

  if (operationResult.error || !operationResult.data) {
    throw new Error(operationResult.error?.message || "Unable to load vessel operation record for arrivals report.");
  }

  if (trailersResult.error) {
    throw new Error(trailersResult.error.message || "Unable to load vessel arrival trailers.");
  }

  return {
    operation: operationResult.data,
    trailers: trailersResult.data ?? [],
  };
}

export async function loadVesselOperationSummaryAndPrintReportData(
  supabase: ReportSupabase,
  operationId: string,
) {
  const validatedOperationId = assertValidVesselOperationId(operationId);

  return getVesselOperationReport(supabase, validatedOperationId);
}

export type OperationsCommandCentreTrailerRow = {
  id: string;
  trailer_number: string | null;
  customer: string | null;
  consignee: string | null;
  load_status: string | null;
  operational_status: string | null;
  compound_position: string | null;
  container_number: string | null;
  arrival_date: string | null;
  departure_date: string | null;
  is_local: boolean | null;
  trailer_source: string | null;
  external_company: string | null;
  source_vessel_operation_trailer_id: string | null;
  created_at: string | null;
};

export type OperationsCommandCentreVesselOperationRow = {
  id: string;
  vessel_name: string | null;
  sailing_reference: string | null;
  status: string | null;
  list_status: string | null;
  list_confirmed_at: string | null;
};

export type OperationsCommandCentreVesselTrailerRow = {
  id: string;
  vessel_operation_id: string;
  trailer_id: string | null;
  trailer_number: string | null;
  customer: string | null;
  booking_reference: string | null;
  load_status: string | null;
  priority_level: string | null;
  status: string;
  arrived_at: string | null;
  discharged_at: string | null;
  arrival_status: string | null;
  arrival_confirmed_at: string | null;
  arrival_record_id: string | null;
  inspection_started_at: string | null;
  inspection_completed_at: string | null;
  assigned_position: string | null;
  has_damage: boolean | null;
  has_temperature_alert: boolean | null;
  created_at: string | null;
  updated_at: string | null;
};

export async function loadOperationsCommandCentreData(supabase: ReportSupabase) {
  const [{ data: trailersData, error: trailersError }, { data: vesselOperationsData, error: vesselOperationsError }, { data: vesselTrailersData, error: vesselTrailersError }, exportAllocations, { data: deliveryBookingsData, error: deliveryBookingsError }] = await Promise.all([
    supabase
      .from("trailers")
      .select(
        "id, trailer_number, customer, consignee, load_status, operational_status, compound_position, container_number, arrival_date, departure_date, is_local, trailer_source, external_company, source_vessel_operation_trailer_id, created_at",
      ),
    supabase
      .from("vessel_operations")
      .select("id, vessel_name, sailing_reference, status, list_status, list_confirmed_at")
      .order("created_at", { ascending: false }),
    supabase
      .from("vessel_operation_trailers")
      .select(
        "id, vessel_operation_id, trailer_id, trailer_number, customer, booking_reference, load_status, priority_level, status, arrived_at, discharged_at, arrival_status, arrival_confirmed_at, arrival_record_id, inspection_started_at, inspection_completed_at, assigned_position, has_damage, has_temperature_alert, created_at, updated_at",
      )
      .order("created_at", { ascending: false }),
    loadExportAllocationsForReport(supabase),
    supabase
      .from("delivery_bookings")
      .select("trailer_id, status")
      .in("status", [...DELIVERY_OFF_COMPOUND_STATUS_QUERY_VALUES]),
  ]);

  if (trailersError) {
    throw new Error(trailersError.message || "Unable to load trailers for operations command centre.");
  }

  if (vesselOperationsError) {
    throw new Error(vesselOperationsError.message || "Unable to load vessel operations for operations command centre.");
  }

  if (vesselTrailersError) {
    throw new Error(vesselTrailersError.message || "Unable to load vessel operation trailers for operations command centre.");
  }

  if (deliveryBookingsError) {
    throw new Error(deliveryBookingsError.message || "Unable to load delivery status for operations command centre.");
  }

  return {
    trailers: (trailersData ?? []) as OperationsCommandCentreTrailerRow[],
    vesselOperations: (vesselOperationsData ?? []) as OperationsCommandCentreVesselOperationRow[],
    vesselTrailers: (vesselTrailersData ?? []) as OperationsCommandCentreVesselTrailerRow[],
    exportAllocations,
    deliveryBookings: (deliveryBookingsData ?? []) as Array<{ trailer_id: string | null; status: string | null }>,
  };
}
