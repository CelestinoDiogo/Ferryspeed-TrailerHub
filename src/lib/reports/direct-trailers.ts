import { isCurrentStockCheckAwaitingStatus } from "@/lib/compound-stock-check-expected";
import { isDepartedHistoricalTrailer } from "@/lib/imports/current-trailer-match";
import { buildCsv } from "@/lib/reports/csv-export";
import { normalizeCompoundPosition, VESSEL_OPERATIONAL_TIMEZONE, formatVesselDate, formatVesselDateTime } from "@/lib/vessel-operations";

export const DIRECT_TRAILERS_REPORT_PATH = "/dashboard/reports/direct-trailers";
export const DIRECT_TRAILERS_REPORT_TITLE = "Direct Trailers / Full Loads";
export const DIRECT_TRAILERS_MARK_NOTE =
  "Trailers marked Full Load for Customer before reception. Direct is the operational name for that mark. A row does not by itself prove Full Load reception was completed.";

export const DIRECT_TRAILER_DEPARTED = "Departed";
export const DIRECT_TRAILER_NOT_RECEIVED = "Not yet received";
export const DIRECT_TRAILER_WAITING_COMPOUND = "Waiting Compound";
export const DIRECT_TRAILER_NO_POSITION = "No current position";
export const DIRECT_TRAILER_NO_DELIVERY = "No delivery";

const RELEASED_DELIVERY_STATUSES = new Set(["collected", "cancelled"]);

const DELIVERY_STATUS_LABELS: Record<string, string> = {
  scheduled: "Scheduled",
  ready: "Ready",
  on_delivery: "On Delivery",
  delivered: "Delivered",
  waiting_collection: "Waiting Collection",
  collected: "Collected",
  cancelled: "Cancelled",
};

const vesselDateKeyFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: VESSEL_OPERATIONAL_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export type DirectTrailerReceptionFilter = "all" | "received" | "not_received";

export type DirectTrailerDeliveryFilter =
  | "all"
  | "none"
  | "scheduled"
  | "ready"
  | "on_delivery"
  | "delivered"
  | "waiting_collection"
  | "collected"
  | "cancelled";

export type DirectTrailerFilters = {
  startDate: string;
  endDate: string;
  customer: string;
  vessel: string;
  reception: DirectTrailerReceptionFilter;
  deliveryStatus: DirectTrailerDeliveryFilter;
  search: string;
};

export const EMPTY_DIRECT_TRAILER_FILTERS: DirectTrailerFilters = {
  startDate: "",
  endDate: "",
  customer: "",
  vessel: "",
  reception: "all",
  deliveryStatus: "all",
  search: "",
};

export type DirectTrailerVesselTrailerInput = {
  id: string;
  vessel_operation_id: string;
  trailer_number: string | null;
  customer: string | null;
  full_load_for_customer: boolean;
  load_status: string | null;
  discharged_at: string | null;
  arrival_confirmed_at: string | null;
  arrival_record_id: string | null;
};

export type DirectTrailerOperationInput = {
  id: string;
  vessel_name: string | null;
  sailing_reference: string | null;
  expected_arrival_at: string | null;
};

export type DirectTrailerCurrentInput = {
  id: string;
  compound_position: string | null;
  load_status: string | null;
  operational_status: string | null;
  departure_date: string | null;
  consignee: string | null;
  customer: string | null;
};

export type DirectTrailerBookingInput = {
  id: string;
  trailer_id: string;
  status: string | null;
  delivery_date: string | null;
  delivery_time: string | null;
  consignee: string | null;
  delivery_location: string | null;
  created_at: string | null;
};

export type DirectTrailerReportRow = {
  id: string;
  trailerNumber: string | null;
  customer: string | null;
  vesselName: string | null;
  sailingReference: string | null;
  vesselDate: string | null;
  dischargedAt: string | null;
  receptionAt: string | null;
  receptionStatus: "Received" | "Not yet received";
  currentPosition: string;
  loadStatus: string | null;
  deliveryStatus: string | null;
  deliveryDate: string | null;
  deliveryTime: string | null;
  consignee: string | null;
  deliveryLocation: string | null;
};

const trimToNull = (value?: string | null) => {
  const text = value?.trim() ?? "";
  return text || null;
};

const normalizeStatus = (value?: string | null) => (value ?? "").trim().toLowerCase();

export const isReservingDeliveryStatus = (status?: string | null) => {
  const normalized = normalizeStatus(status);
  return normalized !== "" && !RELEASED_DELIVERY_STATUSES.has(normalized);
};

const createdAtMillis = (value?: string | null) => {
  if (!value) {
    return Number.NEGATIVE_INFINITY;
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed;
};

const compareBookingRecency = (left: DirectTrailerBookingInput, right: DirectTrailerBookingInput) => {
  const byTime = createdAtMillis(right.created_at) - createdAtMillis(left.created_at);
  if (byTime !== 0) {
    return byTime;
  }
  return right.id.localeCompare(left.id);
};

export function selectDirectTrailerDelivery(bookings: DirectTrailerBookingInput[]): DirectTrailerBookingInput | null {
  if (bookings.length === 0) {
    return null;
  }

  const reserving = bookings.filter((booking) => isReservingDeliveryStatus(booking.status));
  const pool = reserving.length > 0 ? reserving : bookings;
  return [...pool].sort(compareBookingRecency)[0] ?? null;
}

export function directTrailerCurrentPosition(input: {
  arrivalRecordId?: string | null;
  compoundPosition?: string | null;
  operationalStatus?: string | null;
  departureDate?: string | null;
}) {
  if (isDepartedHistoricalTrailer({
    departure_date: input.departureDate,
    operational_status: input.operationalStatus,
  })) {
    return DIRECT_TRAILER_DEPARTED;
  }

  if (isCurrentStockCheckAwaitingStatus(input.operationalStatus)) {
    return DIRECT_TRAILER_WAITING_COMPOUND;
  }

  const bay = normalizeCompoundPosition(input.compoundPosition);
  if (bay) {
    return bay;
  }

  if (!input.arrivalRecordId) {
    return DIRECT_TRAILER_NOT_RECEIVED;
  }

  return DIRECT_TRAILER_NO_POSITION;
}

export function directTrailerVesselDateKey(value?: string | null) {
  if (!value?.trim()) {
    return "";
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return "";
  }

  return vesselDateKeyFormatter.format(parsed);
}

export function formatDirectDeliveryStatus(status?: string | null) {
  const normalized = normalizeStatus(status);
  if (!normalized) {
    return DIRECT_TRAILER_NO_DELIVERY;
  }

  return DELIVERY_STATUS_LABELS[normalized] ?? normalized.split("_").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

const formatDateKey = (value?: string | null) => {
  const match = (value ?? "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) {
    return "";
  }

  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12));
  return date.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
};

const formatClock = (value?: string | null) => {
  const match = (value ?? "").trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) {
    return "";
  }

  return `${match[1].padStart(2, "0")}:${match[2]}`;
};

export function formatDirectDeliveryDateTime(date?: string | null, time?: string | null) {
  const dateLabel = formatDateKey(date);
  if (!dateLabel) {
    return "-";
  }

  const timeLabel = formatClock(time);
  return timeLabel ? `${dateLabel} ${timeLabel}` : dateLabel;
}

export function formatDirectConsigneeDestination(consignee?: string | null, location?: string | null) {
  const parts = [consignee?.trim(), location?.trim()].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(" · ") : "-";
}

export function assembleDirectTrailerReport(input: {
  vesselTrailers: DirectTrailerVesselTrailerInput[];
  operations: DirectTrailerOperationInput[];
  trailers: DirectTrailerCurrentInput[];
  bookings: DirectTrailerBookingInput[];
}): DirectTrailerReportRow[] {
  const operationsById = new Map(input.operations.map((operation) => [operation.id, operation]));
  const trailersById = new Map(input.trailers.map((trailer) => [trailer.id, trailer]));
  const bookingsByTrailerId = new Map<string, DirectTrailerBookingInput[]>();

  for (const booking of input.bookings) {
    const existing = bookingsByTrailerId.get(booking.trailer_id) ?? [];
    existing.push(booking);
    bookingsByTrailerId.set(booking.trailer_id, existing);
  }

  const byVesselTrailerId = new Map<string, DirectTrailerVesselTrailerInput>();
  for (const vesselTrailer of input.vesselTrailers) {
    if (vesselTrailer.full_load_for_customer !== true || byVesselTrailerId.has(vesselTrailer.id)) {
      continue;
    }
    byVesselTrailerId.set(vesselTrailer.id, vesselTrailer);
  }

  return Array.from(byVesselTrailerId.values())
    .map((vesselTrailer) => {
      const operation = operationsById.get(vesselTrailer.vessel_operation_id) ?? null;
      const trailer = vesselTrailer.arrival_record_id ? trailersById.get(vesselTrailer.arrival_record_id) ?? null : null;
      const booking = vesselTrailer.arrival_record_id
        ? selectDirectTrailerDelivery(bookingsByTrailerId.get(vesselTrailer.arrival_record_id) ?? [])
        : null;

      return {
        id: vesselTrailer.id,
        trailerNumber: trimToNull(vesselTrailer.trailer_number),
        customer: trimToNull(vesselTrailer.customer) ?? trimToNull(trailer?.customer),
        vesselName: trimToNull(operation?.vessel_name),
        sailingReference: trimToNull(operation?.sailing_reference),
        vesselDate: operation?.expected_arrival_at ?? null,
        dischargedAt: vesselTrailer.discharged_at,
        receptionAt: vesselTrailer.arrival_confirmed_at,
        receptionStatus: vesselTrailer.arrival_record_id ? "Received" as const : "Not yet received" as const,
        currentPosition: directTrailerCurrentPosition({
          arrivalRecordId: vesselTrailer.arrival_record_id,
          compoundPosition: trailer?.compound_position,
          operationalStatus: trailer?.operational_status,
          departureDate: trailer?.departure_date,
        }),
        loadStatus: trailer ? trimToNull(trailer.load_status) ?? trimToNull(vesselTrailer.load_status) : trimToNull(vesselTrailer.load_status),
        deliveryStatus: normalizeStatus(booking?.status) || null,
        deliveryDate: booking?.delivery_date ?? null,
        deliveryTime: booking?.delivery_time ?? null,
        consignee: trimToNull(booking?.consignee) ?? trimToNull(trailer?.consignee),
        deliveryLocation: trimToNull(booking?.delivery_location),
      };
    })
    .sort((left, right) => {
      const leftDate = directTrailerVesselDateKey(left.vesselDate);
      const rightDate = directTrailerVesselDateKey(right.vesselDate);
      if (leftDate !== rightDate) {
        if (!leftDate) return 1;
        if (!rightDate) return -1;
        return rightDate.localeCompare(leftDate);
      }
      return (left.trailerNumber ?? "").localeCompare(right.trailerNumber ?? "", undefined, { numeric: true, sensitivity: "base" });
    });
}

const includesText = (value: string | null | undefined, term: string) => {
  const needle = term.trim().toLowerCase();
  if (!needle) {
    return true;
  }
  return (value ?? "").toLowerCase().includes(needle);
};

const trailerSearchText = (value?: string | null) => (value ?? "").replace(/\s+/g, "").toLowerCase();

export function filterDirectTrailers(rows: DirectTrailerReportRow[], filters: DirectTrailerFilters) {
  let startDate = filters.startDate.trim();
  let endDate = filters.endDate.trim();
  if (startDate && endDate && startDate > endDate) {
    [startDate, endDate] = [endDate, startDate];
  }

  const search = trailerSearchText(filters.search);

  return rows.filter((row) => {
    if (startDate || endDate) {
      const vesselDate = directTrailerVesselDateKey(row.vesselDate);
      if (!vesselDate) {
        return false;
      }
      if (startDate && vesselDate < startDate) {
        return false;
      }
      if (endDate && vesselDate > endDate) {
        return false;
      }
    }

    if (!includesText(row.customer, filters.customer)) {
      return false;
    }

    if (filters.vessel.trim()) {
      const vesselHaystack = `${row.vesselName ?? ""} ${row.sailingReference ?? ""}`;
      if (!includesText(vesselHaystack, filters.vessel)) {
        return false;
      }
    }

    if (filters.reception === "received" && row.receptionStatus !== "Received") {
      return false;
    }
    if (filters.reception === "not_received" && row.receptionStatus !== "Not yet received") {
      return false;
    }

    if (filters.deliveryStatus === "none" && row.deliveryStatus) {
      return false;
    }
    if (filters.deliveryStatus !== "all" && filters.deliveryStatus !== "none" && row.deliveryStatus !== filters.deliveryStatus) {
      return false;
    }

    if (search && !trailerSearchText(row.trailerNumber).includes(search)) {
      return false;
    }

    return true;
  });
}

export function directTrailerDateFilterLabel(filters: Pick<DirectTrailerFilters, "startDate" | "endDate">) {
  const startDate = filters.startDate.trim();
  const endDate = filters.endDate.trim();
  if (!startDate && !endDate) {
    return "All dates";
  }
  if (startDate && endDate) {
    return `${startDate} to ${endDate}`;
  }
  return startDate ? `From ${startDate}` : `Until ${endDate}`;
}

export function directTrailerReceptionFilterLabel(value: DirectTrailerReceptionFilter) {
  if (value === "received") return "Received";
  if (value === "not_received") return "Not yet received";
  return "All";
}

export function directTrailerDeliveryFilterLabel(value: DirectTrailerDeliveryFilter) {
  if (value === "all") return "All";
  if (value === "none") return DIRECT_TRAILER_NO_DELIVERY;
  return formatDirectDeliveryStatus(value);
}

const displayText = (value?: string | null) => value?.trim() || "-";

export const DIRECT_TRAILER_COLUMNS: Array<{ key: string; header: string; value: (row: DirectTrailerReportRow) => string }> = [
  { key: "trailer", header: "Trailer Number", value: (row) => displayText(row.trailerNumber) },
  { key: "customer", header: "Customer", value: (row) => displayText(row.customer) },
  { key: "vessel", header: "Vessel", value: (row) => displayText(row.vesselName) },
  { key: "sailing", header: "Sailing Reference", value: (row) => displayText(row.sailingReference) },
  { key: "vesselDate", header: "Vessel Date", value: (row) => (row.vesselDate ? formatVesselDate(row.vesselDate) : "-") },
  { key: "discharged", header: "Discharged At", value: (row) => (row.dischargedAt ? formatVesselDateTime(row.dischargedAt) : "-") },
  { key: "reception", header: "Reception Time", value: (row) => (row.receptionAt ? formatVesselDateTime(row.receptionAt) : "-") },
  { key: "receptionStatus", header: "Reception Status", value: (row) => row.receptionStatus },
  { key: "position", header: "Current Position", value: (row) => row.currentPosition },
  { key: "load", header: "Load Status", value: (row) => displayText(row.loadStatus) },
  { key: "deliveryStatus", header: "Delivery Status", value: (row) => formatDirectDeliveryStatus(row.deliveryStatus) },
  { key: "deliveryWhen", header: "Delivery Date / Time", value: (row) => formatDirectDeliveryDateTime(row.deliveryDate, row.deliveryTime) },
  { key: "consignee", header: "Consignee / Delivery Destination", value: (row) => formatDirectConsigneeDestination(row.consignee, row.deliveryLocation) },
];

export const summarizeDirectTrailers = (rows: DirectTrailerReportRow[]) => ({
  total: rows.length,
  received: rows.filter((row) => row.receptionStatus === "Received").length,
  notYetReceived: rows.filter((row) => row.receptionStatus === DIRECT_TRAILER_NOT_RECEIVED).length,
  waitingCompound: rows.filter((row) => row.currentPosition === DIRECT_TRAILER_WAITING_COMPOUND).length,
  withDelivery: rows.filter((row) => Boolean(row.deliveryStatus)).length,
});

export function buildDirectTrailerCsv(rows: DirectTrailerReportRow[]) {
  return buildCsv(
    DIRECT_TRAILER_COLUMNS.map((column) => column.header),
    rows.map((row) => DIRECT_TRAILER_COLUMNS.map((column) => column.value(row))),
  );
}
