export const OPEN_DELIVERY_OPERATIONAL_STATUSES = ["scheduled", "ready", "on_delivery"] as const;

export type OpenDeliveryOperationalStatus = (typeof OPEN_DELIVERY_OPERATIONAL_STATUSES)[number];

export type OperationalDeliveryBooking = {
  id?: string | null;
  status?: string | null;
  delivery_date?: string | null;
  delivery_time?: string | null;
  trailer_number?: string | null;
};

const OPEN_STATUS_SET = new Set<string>(OPEN_DELIVERY_OPERATIONAL_STATUSES);
const MS_PER_DAY = 86_400_000;

export function toDeliveryDateKey(value?: string | null): string | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed) {
    return null;
  }

  const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  return match?.[1] ?? null;
}

export function normalizeDeliveryOperationalStatus(status?: string | null): string {
  return (status ?? "").trim().toLowerCase();
}

export function isOpenDeliveryOperationalStatus(status?: string | null): boolean {
  return OPEN_STATUS_SET.has(normalizeDeliveryOperationalStatus(status));
}

function daysBetweenDateKeys(fromKey: string, toKey: string): number {
  const [fromYear, fromMonth, fromDay] = fromKey.split("-").map(Number);
  const [toYear, toMonth, toDay] = toKey.split("-").map(Number);
  return Math.round(
    (Date.UTC(toYear, toMonth - 1, toDay) - Date.UTC(fromYear, fromMonth - 1, fromDay)) / MS_PER_DAY,
  );
}

export function isPlannedOnSelectedDay(
  booking: Pick<OperationalDeliveryBooking, "delivery_date">,
  selectedDay: string,
): boolean {
  const deliveryDateKey = toDeliveryDateKey(booking.delivery_date);
  const selectedDayKey = toDeliveryDateKey(selectedDay);
  if (!deliveryDateKey || !selectedDayKey) {
    return false;
  }

  return deliveryDateKey === selectedDayKey;
}

export function belongsToOperationalDeliveryDay(
  booking: Pick<OperationalDeliveryBooking, "status" | "delivery_date">,
  selectedDay: string,
): boolean {
  const deliveryDateKey = toDeliveryDateKey(booking.delivery_date);
  const selectedDayKey = toDeliveryDateKey(selectedDay);
  if (!deliveryDateKey || !selectedDayKey) {
    return false;
  }

  if (deliveryDateKey === selectedDayKey) {
    return true;
  }

  return deliveryDateKey < selectedDayKey && isOpenDeliveryOperationalStatus(booking.status);
}

export function isOverdueOperationalDelivery(
  booking: Pick<OperationalDeliveryBooking, "status" | "delivery_date">,
  selectedDay: string,
): boolean {
  if (!isOpenDeliveryOperationalStatus(booking.status)) {
    return false;
  }

  const deliveryDateKey = toDeliveryDateKey(booking.delivery_date);
  const selectedDayKey = toDeliveryDateKey(selectedDay);
  if (!deliveryDateKey || !selectedDayKey) {
    return false;
  }

  return deliveryDateKey < selectedDayKey;
}

export function getOperationalDeliveryOverdueDays(
  booking: Pick<OperationalDeliveryBooking, "status" | "delivery_date">,
  selectedDay: string,
): number | null {
  if (!isOverdueOperationalDelivery(booking, selectedDay)) {
    return null;
  }

  const deliveryDateKey = toDeliveryDateKey(booking.delivery_date);
  const selectedDayKey = toDeliveryDateKey(selectedDay);
  if (!deliveryDateKey || !selectedDayKey) {
    return null;
  }

  return Math.max(0, daysBetweenDateKeys(deliveryDateKey, selectedDayKey));
}

export function formatOperationalDeliveryOverdueBadge(overdueDays: number): string {
  return `Overdue ${overdueDays}d`;
}

function normalizedDeliveryTime(value?: string | null): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed ? trimmed : null;
}

export function compareOperationalDeliveries(
  left: OperationalDeliveryBooking,
  right: OperationalDeliveryBooking,
  selectedDay: string,
): number {
  const leftOverdue = isOverdueOperationalDelivery(left, selectedDay);
  const rightOverdue = isOverdueOperationalDelivery(right, selectedDay);
  if (leftOverdue !== rightOverdue) {
    return leftOverdue ? -1 : 1;
  }

  const leftDate = toDeliveryDateKey(left.delivery_date) ?? "";
  const rightDate = toDeliveryDateKey(right.delivery_date) ?? "";
  if (leftOverdue && rightOverdue && leftDate !== rightDate) {
    return leftDate < rightDate ? -1 : 1;
  }

  const leftTime = normalizedDeliveryTime(left.delivery_time);
  const rightTime = normalizedDeliveryTime(right.delivery_time);
  if (leftTime === null && rightTime !== null) {
    return 1;
  }
  if (rightTime === null && leftTime !== null) {
    return -1;
  }
  if (leftTime && rightTime && leftTime !== rightTime) {
    return leftTime < rightTime ? -1 : 1;
  }

  const leftTrailer = (left.trailer_number ?? "").toUpperCase();
  const rightTrailer = (right.trailer_number ?? "").toUpperCase();
  if (leftTrailer !== rightTrailer) {
    return leftTrailer.localeCompare(rightTrailer);
  }

  return (left.id ?? "").localeCompare(right.id ?? "");
}

export function selectOperationalDeliveriesForDay<T extends OperationalDeliveryBooking>(
  bookings: readonly T[],
  selectedDay: string,
): T[] {
  return bookings
    .filter((booking) => belongsToOperationalDeliveryDay(booking, selectedDay))
    .sort((left, right) => compareOperationalDeliveries(left, right, selectedDay));
}

export function selectPlannedDeliveriesForDay<T extends OperationalDeliveryBooking>(
  bookings: readonly T[],
  selectedDay: string,
): T[] {
  return bookings.filter((booking) => isPlannedOnSelectedDay(booking, selectedDay));
}
