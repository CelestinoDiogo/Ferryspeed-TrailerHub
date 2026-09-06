import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { EXPORT_ACTIVE_STATUS_QUERY_VALUES } from "@/lib/export-allocation";
import {
  getActiveExportStatusByTrailerId,
  hasActiveExportReservation,
  isTrailerEligibleForNewDeliveryJob,
  TRAILER_ACTIVE_EXPORT_ALLOCATION_CODE,
  TRAILER_ACTIVE_EXPORT_ALLOCATION_MESSAGE,
  TrailerJobConflictError,
} from "@/lib/trailer-job-eligibility";
import { isActiveDeliveryBookingStatus, DELIVERY_BOOKING_RELEASE_STATUS_QUERY } from "@/lib/delivery-booking-status";

export {
  DELIVERY_BOOKING_ACTIVE_STATUSES,
  DELIVERY_BOOKING_RELEASE_STATUS_QUERY,
  DELIVERY_BOOKING_RELEASE_STATUSES,
  DELIVERY_BOOKING_STATUSES,
  isActiveDeliveryBookingStatus,
  isDeliveryReservationReactivation,
  isReleasedDeliveryBookingStatus,
  normalizeDeliveryBookingStatus,
  type DeliveryBookingActiveStatus,
  type DeliveryBookingReleaseStatus,
  type DeliveryBookingStatus,
} from "@/lib/delivery-booking-status";

type TrailerHubSupabaseClient = SupabaseClient<Database>;

export const TRAILER_ACTIVE_DELIVERY_BOOKING_CODE = "TRAILER_ACTIVE_DELIVERY_BOOKING";

export const TRAILER_ACTIVE_DELIVERY_BOOKING_MESSAGE =
  "This trailer already has an active delivery booking and cannot be assigned to another booking until that booking is collected or cancelled.";

export type DeliveryBookingTrailerOption = {
  id: string;
  trailer_number: string;
  container_number?: string | null;
  customer?: string | null;
  consignee?: string | null;
};

export type ActiveDeliveryBookingRef = {
  id: string;
  trailer_id: string;
  status: string;
  booking_reference?: string | null;
};

export type DeliveryBookingInsertPayload = {
  trailer_id: string;
  driver_id?: string | null;
  delivery_date: string;
  delivery_time?: string | null;
  customer?: string | null;
  consignee?: string | null;
  delivery_location?: string | null;
  booking_reference?: string | null;
  escort_required?: boolean | null;
  status?: string | null;
  notes?: string | null;
};

export class DeliveryBookingAvailabilityError extends Error {
  code = TRAILER_ACTIVE_DELIVERY_BOOKING_CODE;
  status = 409;

  constructor(message = TRAILER_ACTIVE_DELIVERY_BOOKING_MESSAGE) {
    super(message);
    this.name = "DeliveryBookingAvailabilityError";
  }
}

export function getTrailerIdsReservedByActiveDeliveryBookings(
  bookings: Array<{ id?: string | null; trailer_id?: string | null; status?: string | null }>,
) {
  const reservedTrailerIds = new Set<string>();

  for (const booking of bookings) {
    if (!booking.trailer_id || !isActiveDeliveryBookingStatus(booking.status)) {
      continue;
    }

    reservedTrailerIds.add(booking.trailer_id);
  }

  return reservedTrailerIds;
}

export function excludeTrailersReservedByActiveDeliveryBookings<T extends { id: string }>(
  trailers: T[],
  bookings: Array<{ id?: string | null; trailer_id?: string | null; status?: string | null }>,
) {
  const reservedTrailerIds = getTrailerIdsReservedByActiveDeliveryBookings(bookings);
  return trailers.filter((trailer) => !reservedTrailerIds.has(trailer.id));
}

export async function listTrailerIdsWithActiveDeliveryBookings(
  supabaseClient: TrailerHubSupabaseClient,
) {
  const { data, error } = await supabaseClient
    .from("delivery_bookings")
    .select("id, trailer_id, status")
    .not("status", "in", DELIVERY_BOOKING_RELEASE_STATUS_QUERY);

  if (error) {
    throw new Error(error.message || "Unable to load active delivery bookings.");
  }

  return getTrailerIdsReservedByActiveDeliveryBookings(data ?? []);
}

export async function listTrailersAvailableForDeliveryBooking(
  supabaseClient: TrailerHubSupabaseClient,
) {
  const [trailersResult, activeBookingsResult, activeExportsResult] = await Promise.all([
    supabaseClient
      .from("trailers")
      .select("id, trailer_number, container_number, customer, consignee")
      .is("departure_date", null)
      .order("trailer_number", { ascending: true }),
    supabaseClient
      .from("delivery_bookings")
      .select("id, trailer_id, status")
      .not("status", "in", DELIVERY_BOOKING_RELEASE_STATUS_QUERY),
    supabaseClient
      .from("export_allocations")
      .select("trailer_id, status")
      .in("status", [...EXPORT_ACTIVE_STATUS_QUERY_VALUES]),
  ]);

  if (trailersResult.error) {
    throw new Error(trailersResult.error.message || "Unable to load trailers.");
  }

  if (activeBookingsResult.error) {
    throw new Error(activeBookingsResult.error.message || "Unable to load active delivery bookings.");
  }

  if (activeExportsResult.error) {
    throw new Error(activeExportsResult.error.message || "Unable to load active export allocations.");
  }

  const withoutActiveDeliveries = excludeTrailersReservedByActiveDeliveryBookings(
    (trailersResult.data ?? []) as DeliveryBookingTrailerOption[],
    activeBookingsResult.data ?? [],
  );
  const exportStatusByTrailerId = getActiveExportStatusByTrailerId(activeExportsResult.data ?? []);

  return withoutActiveDeliveries.filter((trailer) =>
    isTrailerEligibleForNewDeliveryJob({
      hasActiveDelivery: false,
      activeExportStatus: exportStatusByTrailerId.get(trailer.id) ?? null,
    }),
  );
}

export async function findActiveExportAllocationForTrailer(
  supabaseClient: TrailerHubSupabaseClient,
  trailerId: string,
) {
  const { data, error } = await supabaseClient
    .from("export_allocations")
    .select("id, trailer_id, status")
    .eq("trailer_id", trailerId)
    .in("status", [...EXPORT_ACTIVE_STATUS_QUERY_VALUES])
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(error.message || "Unable to check existing export allocations.");
  }

  if (!data || !hasActiveExportReservation(data.status)) {
    return null;
  }

  return data;
}

export async function findActiveDeliveryBookingForTrailer(
  supabaseClient: TrailerHubSupabaseClient,
  trailerId: string,
) {
  const { data, error } = await supabaseClient
    .from("delivery_bookings")
    .select("id, trailer_id, status, booking_reference")
    .eq("trailer_id", trailerId)
    .not("status", "in", DELIVERY_BOOKING_RELEASE_STATUS_QUERY)
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(error.message || "Unable to check existing delivery bookings.");
  }

  if (!data || !isActiveDeliveryBookingStatus(data.status)) {
    return null;
  }

  return data as ActiveDeliveryBookingRef;
}

const firstRow = <T,>(data: T[] | T | null | undefined): T | null => {
  if (Array.isArray(data)) {
    return data[0] ?? null;
  }

  return data ?? null;
};

export function mapDeliveryReservationRpcError(message?: string | null): Error {
  const raw = (message ?? "").trim();
  const normalized = raw.toLowerCase();

  if (!raw) {
    return new Error("Unable to save delivery booking.");
  }

  if (normalized.includes("already has an active export") || normalized.includes("already allocated to export")) {
    return new TrailerJobConflictError(
      TRAILER_ACTIVE_EXPORT_ALLOCATION_CODE,
      TRAILER_ACTIVE_EXPORT_ALLOCATION_MESSAGE,
    );
  }

  if (
    normalized.includes("already has an active delivery")
    || normalized.includes("reserved for delivery")
    || normalized.includes("active delivery booking")
  ) {
    return new DeliveryBookingAvailabilityError();
  }

  return new Error(raw);
}

export async function assertTrailerAvailableForNewDeliveryBooking(
  supabaseClient: TrailerHubSupabaseClient,
  trailerId: string,
) {
  const activeBooking = await findActiveDeliveryBookingForTrailer(supabaseClient, trailerId);

  if (activeBooking) {
    throw new DeliveryBookingAvailabilityError();
  }

  const activeExport = await findActiveExportAllocationForTrailer(supabaseClient, trailerId);

  if (activeExport) {
    throw new TrailerJobConflictError(
      TRAILER_ACTIVE_EXPORT_ALLOCATION_CODE,
      TRAILER_ACTIVE_EXPORT_ALLOCATION_MESSAGE,
    );
  }
}

export async function createDeliveryBookingIfTrailerAvailable(
  supabaseClient: TrailerHubSupabaseClient,
  payload: DeliveryBookingInsertPayload,
) {
  const { data, error } = await supabaseClient.rpc("create_delivery_booking", {
    p_trailer_id: payload.trailer_id,
    p_delivery_date: payload.delivery_date,
    p_driver_id: payload.driver_id ?? null,
    p_delivery_time: payload.delivery_time ?? null,
    p_customer: payload.customer ?? null,
    p_consignee: payload.consignee ?? null,
    p_delivery_location: payload.delivery_location ?? null,
    p_booking_reference: payload.booking_reference ?? null,
    p_escort_required: payload.escort_required ?? false,
    p_status: payload.status ?? "scheduled",
    p_notes: payload.notes ?? null,
  });

  const row = firstRow(data);

  if (error || !row?.booking_id) {
    throw mapDeliveryReservationRpcError(error?.message || "Unable to create delivery booking.");
  }

  return { id: row.booking_id };
}

export async function reactivateDeliveryBooking(
  supabaseClient: TrailerHubSupabaseClient,
  input: { bookingId: string; targetStatus: string },
) {
  const { data, error } = await supabaseClient.rpc("reactivate_delivery_booking", {
    p_booking_id: input.bookingId,
    p_target_status: input.targetStatus,
  });

  const row = firstRow(data);

  if (error || !row?.booking_id) {
    throw mapDeliveryReservationRpcError(error?.message || "Unable to reactivate delivery booking.");
  }

  return {
    id: row.booking_id,
    status: row.booking_status,
  };
}
