import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { fetchAllPagedRows } from "@/lib/reports/historical-lists-query";
import {
  assembleDailyOperationsReport,
  type DailyOperationsDeliveryRow,
  type DailyOperationsExportRow,
  type DailyOperationsReport,
  type DailyOperationsTrailerRow,
  type DailyOperationsVesselRow,
} from "@/lib/reports/daily-operations-report";
import { guernseyDateKey } from "@/lib/reports/guernsey-date";
import { loadStoppedCompoundTrailers } from "@/lib/reports/stopped-compound-trailers-query";

type ReportSupabase = SupabaseClient<Database>;

export async function loadDailyOperationsReport(
  supabase: ReportSupabase,
  options: { now?: Date; reportDate?: string } = {},
): Promise<DailyOperationsReport> {
  const reportDate = options.reportDate ?? guernseyDateKey(options.now ?? new Date());

  const [trailers, deliveries, collectionBookings, exportAllocations, vesselOperations, stoppedTrailers] = await Promise.all([
    fetchAllPagedRows<DailyOperationsTrailerRow>((from, to) =>
      supabase
        .from("trailers")
        .select("id, arrival_date, departure_date, load_status, operational_status, is_local, compound_position")
        .range(from, to),
    ),
    fetchAllPagedRows<DailyOperationsDeliveryRow>((from, to) =>
      supabase
        .from("delivery_bookings")
        .select("id, delivery_date, status, collected_at, trailer_id")
        .eq("delivery_date", reportDate)
        .range(from, to),
    ),
    fetchAllPagedRows<DailyOperationsDeliveryRow>((from, to) =>
      supabase
        .from("delivery_bookings")
        .select("id, delivery_date, status, collected_at, trailer_id")
        .in("status", ["on_delivery", "waiting_collection", "delivered"])
        .range(from, to),
    ),
    fetchAllPagedRows<DailyOperationsExportRow>((from, to) =>
      supabase.from("export_allocations").select("trailer_id, status").range(from, to),
    ),
    fetchAllPagedRows<DailyOperationsVesselRow>((from, to) =>
      supabase
        .from("vessel_operations")
        .select("vessel_name, sailing_reference, expected_arrival_at, actual_arrival_at, status, created_at")
        .range(from, to),
    ),
    loadStoppedCompoundTrailers(supabase),
  ]);

  return assembleDailyOperationsReport({
    reportDate,
    trailers,
    deliveries,
    collectionBookings,
    exportAllocations,
    vesselOperations,
    stoppedCount: stoppedTrailers.length,
  });
}
