import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import {
  assembleDirectTrailerReport,
  type DirectTrailerBookingInput,
  type DirectTrailerCurrentInput,
  type DirectTrailerOperationInput,
  type DirectTrailerReportRow,
  type DirectTrailerVesselTrailerInput,
} from "@/lib/reports/direct-trailers";
import { fetchAllPagedRows, fetchByIdChunks } from "@/lib/reports/historical-lists-query";

type ReportSupabase = SupabaseClient<Database>;

const VESSEL_TRAILER_SELECT =
  "id, vessel_operation_id, trailer_number, customer, full_load_for_customer, load_status, discharged_at, arrival_confirmed_at, arrival_record_id";

const OPERATION_SELECT = "id, vessel_name, sailing_reference, expected_arrival_at";

const TRAILER_SELECT = "id, compound_position, load_status, operational_status, departure_date, consignee, customer";

const BOOKING_SELECT = "id, trailer_id, status, delivery_date, delivery_time, consignee, delivery_location, created_at";

export async function loadDirectTrailers(supabase: ReportSupabase): Promise<DirectTrailerReportRow[]> {
  const vesselTrailers = await fetchAllPagedRows<DirectTrailerVesselTrailerInput>((from, to) =>
    supabase
      .from("vessel_operation_trailers")
      .select(VESSEL_TRAILER_SELECT)
      .eq("full_load_for_customer", true)
      .order("id", { ascending: true })
      .range(from, to),
  );

  const marked = vesselTrailers.filter((row) => row.full_load_for_customer === true);
  const operationIds = marked.map((row) => row.vessel_operation_id);
  const arrivalIds = marked.map((row) => row.arrival_record_id).filter((value): value is string => Boolean(value));

  const [operations, trailers, bookings] = await Promise.all([
    fetchByIdChunks<DirectTrailerOperationInput>(operationIds, (chunk) =>
      supabase.from("vessel_operations").select(OPERATION_SELECT).in("id", chunk),
    ),
    fetchByIdChunks<DirectTrailerCurrentInput>(arrivalIds, (chunk) =>
      supabase.from("trailers").select(TRAILER_SELECT).in("id", chunk),
    ),
    fetchByIdChunks<DirectTrailerBookingInput>(arrivalIds, (chunk) =>
      supabase.from("delivery_bookings").select(BOOKING_SELECT).in("trailer_id", chunk),
    ),
  ]);

  return assembleDirectTrailerReport({
    vesselTrailers: marked,
    operations,
    trailers,
    bookings,
  });
}
