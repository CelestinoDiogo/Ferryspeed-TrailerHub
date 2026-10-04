import { COMPOUND_CAPACITY } from "@/lib/compound-capacity";
import {
  buildActiveDeliveryStatusByTrailerId,
  buildActiveExportStatusByTrailerId,
  isExportAllocationActive,
  isExportAllocationAtCustomer,
  isTrailerEligibleForCompoundViews,
  isTrailerPresentInCompoundInventory,
  normalizeExportAllocationRecord,
  type ExportAllocationStatus,
  type TrailerAvailabilityInput,
} from "@/lib/export-allocation";
import { isDeliveryPendingMandatoryCollection } from "@/lib/mandatory-collections";
import { isMaintenanceOperationalStatus } from "@/lib/operations/trailer-current-state";
import { toGuernseyDateKey } from "@/lib/reports/guernsey-date";
import { isVesselOperationScheduledOnLocalDate } from "@/lib/vessel-operations";

export type DailyOperationsTrailerRow = TrailerAvailabilityInput & {
  id: string;
  arrival_date?: string | null;
};

export type DailyOperationsDeliveryRow = {
  id?: string | null;
  delivery_date?: string | null;
  status?: string | null;
  collected_at?: string | null;
  trailer_id?: string | null;
};

export type DailyOperationsExportRow = {
  trailer_id?: string | null;
  status?: string | null;
};

export type DailyOperationsVesselRow = {
  vessel_name?: string | null;
  sailing_reference?: string | null;
  expected_arrival_at?: string | null;
  actual_arrival_at?: string | null;
  created_at?: string | null;
  status?: string | null;
};

export type DailyOperationsVesselSummary = {
  vesselName: string;
  sailingReference: string;
};

export type DailyOperationsReport = {
  reportDate: string;
  arrivals: number;
  departures: number;
  deliveries: number;
  outstandingCollections: number;
  compoundOccupied: number;
  compoundCapacity: number;
  compoundOccupancyPercent: number;
  availableEmpty: number;
  loaded: number;
  maintenance: number;
  awaitingPosition: number;
  stoppedMoreThanThreeDays: number;
  vesselOperations: DailyOperationsVesselSummary[];
};

const normalizeLoadStatus = (value?: string | null) => value?.trim().toLowerCase() ?? "";

const hasBlankCompoundPosition = (value?: string | null) => !(value ?? "").trim();

const deliveryDateKey = (value?: string | null) => {
  const match = (value ?? "").trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return match?.[1] ?? null;
};

const displayValue = (value?: string | null, fallback = "Not recorded") => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : fallback;
};

export function assembleDailyOperationsReport(input: {
  reportDate: string;
  trailers: DailyOperationsTrailerRow[];
  deliveries: DailyOperationsDeliveryRow[];
  collectionBookings: DailyOperationsDeliveryRow[];
  exportAllocations: DailyOperationsExportRow[];
  vesselOperations: DailyOperationsVesselRow[];
  stoppedCount: number;
}): DailyOperationsReport {
  const exportAllocations = input.exportAllocations.map((row) => normalizeExportAllocationRecord(row));
  const activeExportAllocations = exportAllocations.filter((row) => isExportAllocationActive(row.status));
  const activeExportStatusByTrailerId = buildActiveExportStatusByTrailerId(activeExportAllocations);
  const activeDeliveryStatusByTrailerId = buildActiveDeliveryStatusByTrailerId(input.collectionBookings);
  const trailersWithActiveExportAllocation = new Set(
    activeExportAllocations.map((row) => row.trailer_id).filter((value): value is string => Boolean(value)),
  );

  const visibleTrailers = input.trailers.filter(
    (trailer) =>
      trailer.is_local === true ||
      isTrailerEligibleForCompoundViews(
        trailer,
        activeExportStatusByTrailerId.get(trailer.id),
        activeDeliveryStatusByTrailerId.get(trailer.id),
      ),
  );
  const activeCompoundTrailers = visibleTrailers.filter((trailer) => {
    const departureDate = trailer.departure_date;
    const active = departureDate === null || departureDate === undefined || departureDate === "";
    return active && trailer.is_local !== true;
  });
  const compoundInventoryTrailers = activeCompoundTrailers.filter((trailer) =>
    isTrailerPresentInCompoundInventory(
      trailer,
      activeExportStatusByTrailerId.get(trailer.id),
      activeDeliveryStatusByTrailerId.get(trailer.id),
    ),
  );

  const occupied = compoundInventoryTrailers.length;
  const outstandingDeliveryCollections = input.collectionBookings.filter((row) =>
    isDeliveryPendingMandatoryCollection({
      status: row.status ?? "",
      collected_at: row.collected_at ?? null,
    }),
  ).length;
  const outstandingExportCollections = activeExportAllocations.filter((row) =>
    isExportAllocationAtCustomer(row.status as ExportAllocationStatus),
  ).length;

  return {
    reportDate: input.reportDate,
    arrivals: input.trailers.filter((trailer) => toGuernseyDateKey(trailer.arrival_date) === input.reportDate).length,
    departures: input.trailers.filter((trailer) => toGuernseyDateKey(trailer.departure_date) === input.reportDate).length,
    deliveries: input.deliveries.filter((booking) => deliveryDateKey(booking.delivery_date) === input.reportDate).length,
    outstandingCollections: outstandingDeliveryCollections + outstandingExportCollections,
    compoundOccupied: occupied,
    compoundCapacity: COMPOUND_CAPACITY,
    compoundOccupancyPercent: Math.min(100, Math.round((occupied / COMPOUND_CAPACITY) * 100)),
    availableEmpty: compoundInventoryTrailers.filter(
      (trailer) => normalizeLoadStatus(trailer.load_status) === "empty" && !trailersWithActiveExportAllocation.has(trailer.id),
    ).length,
    loaded: compoundInventoryTrailers.filter((trailer) => normalizeLoadStatus(trailer.load_status) === "loaded").length,
    maintenance: activeCompoundTrailers.filter((trailer) => isMaintenanceOperationalStatus(trailer.operational_status)).length,
    awaitingPosition: activeCompoundTrailers.filter((trailer) => hasBlankCompoundPosition(trailer.compound_position)).length,
    stoppedMoreThanThreeDays: input.stoppedCount,
    vesselOperations: input.vesselOperations
      .filter((operation) => isVesselOperationScheduledOnLocalDate(operation, input.reportDate))
      .map((operation) => ({
        vesselName: displayValue(operation.vessel_name, "Unnamed vessel"),
        sailingReference: displayValue(operation.sailing_reference, "No sailing reference"),
      })),
  };
}
