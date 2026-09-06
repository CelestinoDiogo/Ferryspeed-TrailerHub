export const DELIVERY_BOOKING_STATUSES = [
  "scheduled",
  "ready",
  "on_delivery",
  "delivered",
  "waiting_collection",
  "collected",
  "cancelled",
] as const;

export type DeliveryBookingStatus = (typeof DELIVERY_BOOKING_STATUSES)[number];

export const DELIVERY_BOOKING_RELEASE_STATUSES = ["collected", "cancelled"] as const;

export type DeliveryBookingReleaseStatus = (typeof DELIVERY_BOOKING_RELEASE_STATUSES)[number];

export const DELIVERY_BOOKING_ACTIVE_STATUSES = [
  "scheduled",
  "ready",
  "on_delivery",
  "delivered",
  "waiting_collection",
] as const;

export type DeliveryBookingActiveStatus = (typeof DELIVERY_BOOKING_ACTIVE_STATUSES)[number];

export const DELIVERY_BOOKING_RELEASE_STATUS_QUERY = '("collected","cancelled")';

export function normalizeDeliveryBookingStatus(status?: string | null) {
  return (status ?? "").trim().toLowerCase();
}

export function isReleasedDeliveryBookingStatus(status?: string | null) {
  const normalized = normalizeDeliveryBookingStatus(status);
  return DELIVERY_BOOKING_RELEASE_STATUSES.includes(normalized as DeliveryBookingReleaseStatus);
}

export function isActiveDeliveryBookingStatus(status?: string | null) {
  const normalized = normalizeDeliveryBookingStatus(status);
  if (!normalized) {
    return false;
  }

  return !isReleasedDeliveryBookingStatus(normalized);
}

export function isDeliveryReservationReactivation(
  currentStatus?: string | null,
  targetStatus?: string | null,
) {
  return isReleasedDeliveryBookingStatus(currentStatus) && isActiveDeliveryBookingStatus(targetStatus);
}
