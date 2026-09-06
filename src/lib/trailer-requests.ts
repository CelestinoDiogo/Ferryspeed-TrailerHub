import {
  isCanonicalStockCheckExpectedTrailer,
  normalizeStockCheckOperationalStatus,
} from "@/lib/compound-stock-check-expected";
import {
  hasCanonicalCompoundBay,
  isTrailerAvailableForNewExportAllocation,
  type ExportAllocationPriority,
  type ExportAvailabilityCommitment,
  type TrailerAvailabilityInput,
} from "@/lib/export-allocation";

export const TRAILER_REQUEST_STATUSES = ["outstanding", "allocated", "cancelled"] as const;
export type TrailerRequestStatus = (typeof TRAILER_REQUEST_STATUSES)[number];

export const TRAILER_REQUEST_PRIORITIES: ExportAllocationPriority[] = ["low", "normal", "high", "urgent"];

export const TRAILER_REQUEST_MIN_QUANTITY = 1;
export const TRAILER_REQUEST_MAX_QUANTITY = 40;

export const TRAILER_REQUEST_TYPE_SUGGESTIONS = [
  "Dry",
  "Reefer",
  "Curtainsider",
  "Flatbed",
  "Tank",
] as const;

export type TrailerRequestLine = {
  id: string;
  customer: string;
  week_commencing: string;
  collection_date: string;
  collection_address: string;
  load_type: string;
  requested_trailer_type: string;
  priority: ExportAllocationPriority;
  booking_reference: string | null;
  expected_return_at: string | null;
  notes: string | null;
  status: TrailerRequestStatus;
  export_allocation_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type TrailerRequestCreateInput = {
  customer: string;
  weekCommencing: string;
  collectionDate: string;
  collectionAddress: string;
  loadType: string;
  requestedTrailerType: string;
  priority: ExportAllocationPriority;
  quantity: number;
  bookingReference?: string | null;
  expectedReturnAt?: string | null;
  notes?: string | null;
};

export type TrailerRequestWeekKpis = {
  requested: number;
  allocated: number;
  outstanding: number;
};

const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function parseLocalDateKey(value: string): Date | null {
  if (!DATE_KEY_PATTERN.test(value)) {
    return null;
  }

  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null;
  }

  return date;
}

export function formatLocalDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function getWeekCommencing(date: Date = new Date()): string {
  const weekday = date.getDay();
  const daysFromMonday = weekday === 0 ? 6 : weekday - 1;
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate() - daysFromMonday);
  return formatLocalDateKey(monday);
}

export function shiftWeekCommencing(weekCommencing: string, weeks: number): string {
  const parsed = parseLocalDateKey(weekCommencing);
  if (!parsed) {
    return getWeekCommencing();
  }

  parsed.setDate(parsed.getDate() + weeks * 7);
  return formatLocalDateKey(parsed);
}

export function isCollectionDateInWeek(collectionDate: string, weekCommencing: string): boolean {
  const collection = parseLocalDateKey(collectionDate);
  const weekStart = parseLocalDateKey(weekCommencing);
  if (!collection || !weekStart) {
    return false;
  }

  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekEnd.getDate() + 7);
  return collection >= weekStart && collection < weekEnd;
}

export function formatWeekCommencingLabel(weekCommencing: string): string {
  const parsed = parseLocalDateKey(weekCommencing);
  if (!parsed) {
    return weekCommencing;
  }

  return parsed.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function formatCollectionDayLabel(collectionDate: string): string {
  const parsed = parseLocalDateKey(collectionDate);
  if (!parsed) {
    return collectionDate;
  }

  return parsed.toLocaleDateString("en-GB", {
    weekday: "long",
    day: "2-digit",
    month: "short",
  });
}

export function normalizeTrailerRequestPriority(value?: string | null): ExportAllocationPriority | null {
  const normalized = (value ?? "").trim().toLowerCase();
  if (normalized === "low" || normalized === "normal" || normalized === "high" || normalized === "urgent") {
    return normalized;
  }

  return null;
}

export function normalizeTrailerRequestStatus(value?: string | null): TrailerRequestStatus | null {
  const normalized = (value ?? "").trim().toLowerCase();
  if (normalized === "outstanding" || normalized === "allocated" || normalized === "cancelled") {
    return normalized;
  }

  return null;
}

const trimRequired = (value?: string | null) => (value ?? "").trim();

export function validateTrailerRequestCreateInput(input: TrailerRequestCreateInput): string | null {
  if (!trimRequired(input.customer)) {
    return "Customer is required.";
  }

  if (!parseLocalDateKey(input.weekCommencing)) {
    return "Week commencing is required.";
  }

  if (!parseLocalDateKey(input.collectionDate)) {
    return "Collection Date is required.";
  }

  if (!isCollectionDateInWeek(input.collectionDate, input.weekCommencing)) {
    return "Collection Date must fall in the selected week.";
  }

  if (!trimRequired(input.collectionAddress)) {
    return "Collection Address is required.";
  }

  if (!trimRequired(input.loadType)) {
    return "Load Type is required.";
  }

  if (!trimRequired(input.requestedTrailerType)) {
    return "Requested Trailer Type is required.";
  }

  if (!normalizeTrailerRequestPriority(input.priority)) {
    return "Priority must be Low, Normal, High, or Urgent.";
  }

  if (!Number.isInteger(input.quantity) || input.quantity < TRAILER_REQUEST_MIN_QUANTITY || input.quantity > TRAILER_REQUEST_MAX_QUANTITY) {
    return `Quantity must be between ${TRAILER_REQUEST_MIN_QUANTITY} and ${TRAILER_REQUEST_MAX_QUANTITY}.`;
  }

  if (input.expectedReturnAt) {
    const parsed = new Date(input.expectedReturnAt);
    if (Number.isNaN(parsed.getTime())) {
      return "Expected Return is not a valid date.";
    }
  }

  return null;
}

export function explodeTrailerRequestQuantity(quantity: number): number {
  if (!Number.isInteger(quantity) || quantity < TRAILER_REQUEST_MIN_QUANTITY || quantity > TRAILER_REQUEST_MAX_QUANTITY) {
    throw new Error(`Quantity must be between ${TRAILER_REQUEST_MIN_QUANTITY} and ${TRAILER_REQUEST_MAX_QUANTITY}.`);
  }

  return quantity;
}

export type TrailerRequestBoardTrailer = TrailerAvailabilityInput & {
  id: string;
  trailer_number?: string | null;
  arrival_date?: string | null;
};

export type TrailerRequestBoardOptions = {
  hasActiveFormalWaiting?: boolean;
};

export function isTrailerShownOnTrailerRequestAvailableBoard(
  trailer: TrailerRequestBoardTrailer,
  commitment: ExportAvailabilityCommitment = {},
  options: TrailerRequestBoardOptions = {},
): boolean {
  if (!isTrailerAvailableForNewExportAllocation(trailer, commitment)) {
    return false;
  }

  return isCanonicalStockCheckExpectedTrailer(
    trailer,
    commitment.activeExportStatus ?? null,
    commitment.activeDeliveryStatus ?? null,
    { hasActiveFormalWaiting: options.hasActiveFormalWaiting === true },
  );
}

export function formatTrailerRequestBoardPosition(
  trailer: Pick<TrailerRequestBoardTrailer, "compound_position" | "operational_status">,
): string {
  if (hasCanonicalCompoundBay(trailer.compound_position)) {
    return (trailer.compound_position ?? "").trim().toUpperCase();
  }

  if (normalizeStockCheckOperationalStatus(trailer.operational_status) === "waiting for compound") {
    return "Waiting for Compound";
  }

  return "Awaiting Position";
}

export function requestedTrailerTypeDiffers(
  requestedTrailerType?: string | null,
  trailerType?: string | null,
): boolean {
  const requested = trimRequired(requestedTrailerType).toLowerCase();
  const actual = trimRequired(trailerType).toLowerCase();
  if (!requested || !actual) {
    return false;
  }

  return requested !== actual;
}

export function getTrailerRequestWeekKpis(lines: Array<{ status: TrailerRequestStatus }>): TrailerRequestWeekKpis {
  const planningLines = lines.filter((line) => line.status !== "cancelled");
  return {
    requested: planningLines.length,
    allocated: planningLines.filter((line) => line.status === "allocated").length,
    outstanding: planningLines.filter((line) => line.status === "outstanding").length,
  };
}

export type TrailerRequestCustomerGroup = {
  customer: string;
  requested: number;
  allocated: number;
  outstanding: number;
  days: Array<{
    collectionDate: string;
    label: string;
    lines: TrailerRequestLine[];
  }>;
};

export function groupTrailerRequestLines(lines: TrailerRequestLine[]): TrailerRequestCustomerGroup[] {
  const visible = lines.filter((line) => line.status !== "cancelled");
  const byCustomer = new Map<string, TrailerRequestLine[]>();

  for (const line of visible) {
    const customer = line.customer.trim() || "Unknown customer";
    const existing = byCustomer.get(customer) ?? [];
    existing.push(line);
    byCustomer.set(customer, existing);
  }

  return [...byCustomer.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([customer, customerLines]) => {
      const kpis = getTrailerRequestWeekKpis(customerLines);
      const byDay = new Map<string, TrailerRequestLine[]>();
      for (const line of customerLines) {
        const day = line.collection_date.slice(0, 10);
        const existing = byDay.get(day) ?? [];
        existing.push(line);
        byDay.set(day, existing);
      }

      const days = [...byDay.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([collectionDate, dayLines]) => ({
          collectionDate,
          label: formatCollectionDayLabel(collectionDate),
          lines: dayLines.sort((left, right) => {
            if (left.status !== right.status) {
              return left.status === "outstanding" ? -1 : 1;
            }
            return left.created_at.localeCompare(right.created_at);
          }),
        }));

      return {
        customer,
        ...kpis,
        days,
      };
    });
}

export function canUnassignTrailerRequest(input: {
  requestStatus: TrailerRequestStatus;
  allocationStatus?: string | null;
}): boolean {
  return input.requestStatus === "allocated" && (input.allocationStatus ?? "").trim().toLowerCase() === "allocated";
}

export function canCancelTrailerRequest(input: {
  requestStatus: TrailerRequestStatus;
  allocationStatus?: string | null;
}): boolean {
  if (input.requestStatus === "outstanding") {
    return true;
  }

  return canUnassignTrailerRequest(input);
}
