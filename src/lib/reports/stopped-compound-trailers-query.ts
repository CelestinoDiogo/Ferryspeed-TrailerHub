import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { DELIVERY_BOOKING_RELEASE_STATUS_QUERY } from "@/lib/delivery-booking-availability";
import {
  buildActiveDeliveryStatusByTrailerId,
  buildActiveExportStatusByTrailerId,
  EXPORT_ACTIVE_STATUS_QUERY_VALUES,
  isExportAllocationActive,
  normalizeExportAllocationRecord,
  type ExportAllocationRecord,
} from "@/lib/export-allocation";
import { fetchAllPagedRows } from "@/lib/reports/historical-lists-query";
import {
  buildStoppedCompoundTrailers,
  STOPPED_COMPOUND_ACTIVITY_EVENT_TYPES,
  type CompoundMovementActivityInput,
  type StoppedCompoundTrailerInput,
  type StoppedCompoundTrailerRecord,
} from "@/lib/reports/stopped-compound-trailers";

type ReportSupabase = SupabaseClient<Database>;

const STOPPED_TRAILER_SELECT =
  "id, trailer_number, compound_position, load_status, customer, trailer_source, external_company, is_local, arrival_date, created_at, departure_date, operational_status";

export const loadStoppedCompoundTrailers = async (
  supabase: ReportSupabase,
  options: { now?: Date | string } = {},
): Promise<StoppedCompoundTrailerRecord[]> => {
  const [trailerRows, exportRows, bookingRows, activityRows] = await Promise.all([
    fetchAllPagedRows<StoppedCompoundTrailerInput>((from, to) =>
      supabase
        .from("trailers")
        .select(STOPPED_TRAILER_SELECT)
        .is("departure_date", null)
        .range(from, to),
    ),
    fetchAllPagedRows((from, to) =>
      supabase
        .from("export_allocations")
        .select("id, trailer_id, status, booking_reference, haulier, customer")
        .in("status", [...EXPORT_ACTIVE_STATUS_QUERY_VALUES])
        .range(from, to),
    ),
    fetchAllPagedRows<{
      id: string;
      trailer_id: string | null;
      status: string | null;
      booking_reference: string | null;
      customer: string | null;
      delivery_location: string | null;
    }>((from, to) =>
      supabase
        .from("delivery_bookings")
        .select("id, trailer_id, status, booking_reference, customer, delivery_location")
        .not("status", "in", DELIVERY_BOOKING_RELEASE_STATUS_QUERY)
        .range(from, to),
    ),
    fetchAllPagedRows<CompoundMovementActivityInput>((from, to) =>
      supabase
        .from("trailer_activity_log")
        .select("trailer_id, normalized_trailer_number, event_type, created_at")
        .in("event_type", [...STOPPED_COMPOUND_ACTIVITY_EVENT_TYPES])
        .order("created_at", { ascending: true })
        .range(from, to),
    ),
  ]);

  const exportAllocations = (exportRows as ExportAllocationRecord[]).map((row) => normalizeExportAllocationRecord(row));
  const activeExportAllocations = exportAllocations.filter((item) => isExportAllocationActive(item.status));
  const exportStatusByTrailerId = buildActiveExportStatusByTrailerId(activeExportAllocations);
  const deliveryStatusByTrailerId = buildActiveDeliveryStatusByTrailerId(bookingRows);

  const jobsByTrailerId = new Map<string, string>();
  for (const booking of bookingRows) {
    if (!booking.trailer_id || jobsByTrailerId.has(booking.trailer_id)) continue;
    jobsByTrailerId.set(
      booking.trailer_id,
      [booking.booking_reference, booking.customer, booking.delivery_location, booking.status]
        .filter(Boolean)
        .join(" · "),
    );
  }
  for (const allocation of activeExportAllocations) {
    if (!allocation.trailer_id || jobsByTrailerId.has(allocation.trailer_id)) continue;
    jobsByTrailerId.set(
      allocation.trailer_id,
      ["Export", allocation.booking_reference, allocation.customer, allocation.haulier, allocation.status]
        .filter(Boolean)
        .join(" · "),
    );
  }

  return buildStoppedCompoundTrailers(trailerRows, {
    now: options.now,
    exportStatusByTrailerId,
    deliveryStatusByTrailerId,
    activityRows,
    jobsByTrailerId,
  });
};
