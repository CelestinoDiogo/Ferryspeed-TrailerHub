import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { COMPOUND_CAPACITY } from "@/lib/compound-capacity";
import { assembleDailyOperationsReport, type DailyOperationsTrailerRow } from "@/lib/reports/daily-operations-report";

const querySource = readFileSync(path.resolve(process.cwd(), "src/lib/reports/daily-operations-report-query.ts"), "utf8");
const reportSource = readFileSync(path.resolve(process.cwd(), "src/lib/reports/daily-operations-report.ts"), "utf8");

const trailer = (overrides: Partial<DailyOperationsTrailerRow> & { id: string }): DailyOperationsTrailerRow => ({
  departure_date: null,
  is_local: false,
  load_status: "empty",
  operational_status: "in_compound",
  compound_position: "P01",
  arrival_date: "2026-10-01",
  ...overrides,
});

describe("Daily Operations KPI assembly", () => {
  it("matches the Production dashboard definitions and capacity constant", () => {
    const report = assembleDailyOperationsReport({
      reportDate: "2026-10-04",
      stoppedCount: 7,
      trailers: [
        trailer({ id: "arrived", arrival_date: "2026-10-04", compound_position: "P01", load_status: "empty" }),
        trailer({ id: "departed", departure_date: "2026-10-04", compound_position: "P02", load_status: "loaded" }),
        trailer({ id: "empty-allocated", compound_position: "P03", load_status: "empty" }),
        trailer({ id: "loaded", compound_position: "P04", load_status: "loaded" }),
        trailer({ id: "maintenance", compound_position: "", operational_status: "maintenance" }),
        trailer({ id: "awaiting", compound_position: "  ", operational_status: "in_compound" }),
        trailer({ id: "local-maintenance", is_local: true, compound_position: "", operational_status: "maintenance" }),
      ],
      deliveries: [
        { id: "today-open", delivery_date: "2026-10-04", status: "scheduled" },
        { id: "today-cancelled", delivery_date: "2026-10-04", status: "cancelled" },
        { id: "yesterday-open", delivery_date: "2026-10-03", status: "scheduled" },
      ],
      collectionBookings: [
        { id: "waiting", status: "waiting_collection", collected_at: null, trailer_id: "off-yard-a" },
        { id: "delivered", status: "delivered", collected_at: null, trailer_id: "off-yard-b" },
        { id: "out", status: "on_delivery", collected_at: null, trailer_id: "off-yard-c" },
      ],
      exportAllocations: [
        { trailer_id: "empty-allocated", status: "allocated" },
        { trailer_id: "customer-a", status: "delivered_empty" },
        { trailer_id: "customer-b", status: "waiting_loading" },
      ],
      vesselOperations: [
        { vessel_name: "Huelin Dispatch", sailing_reference: "HD-1", expected_arrival_at: "2026-10-04T06:00:00", status: "expected" },
        { vessel_name: "Cancelled Tide", sailing_reference: "CX", expected_arrival_at: "2026-10-04T08:00:00", status: "cancelled" },
        { vessel_name: "Yesterday", sailing_reference: "YD", expected_arrival_at: "2026-10-03T18:00:00", actual_arrival_at: "2026-10-04T01:00:00", status: "arrived" },
      ],
    });

    expect(report.compoundCapacity).toBe(COMPOUND_CAPACITY);
    expect(report.compoundCapacity).toBe(80);
    expect(report.arrivals).toBe(1);
    expect(report.departures).toBe(1);
    expect(report.deliveries).toBe(2);
    expect(report.outstandingCollections).toBe(4);
    expect(report.compoundOccupied).toBe(3);
    expect(report.compoundOccupancyPercent).toBe(4);
    expect(report.availableEmpty).toBe(1);
    expect(report.loaded).toBe(1);
    expect(report.maintenance).toBe(1);
    expect(report.awaitingPosition).toBe(2);
    expect(report.stoppedMoreThanThreeDays).toBe(7);
    expect(report.vesselOperations).toEqual([{ vesselName: "Huelin Dispatch", sailingReference: "HD-1" }]);
  });

  it("counts timestamp arrivals and departures on the Guernsey date during BST", () => {
    const lateEvening = assembleDailyOperationsReport({
      reportDate: "2026-06-21",
      stoppedCount: 0,
      trailers: [
        trailer({
          id: "bst-boundary",
          arrival_date: "2026-06-21T23:30:00.000Z",
          departure_date: "2026-06-21T23:45:00.000Z",
        }),
      ],
      deliveries: [],
      collectionBookings: [],
      exportAllocations: [],
      vesselOperations: [],
    });
    const guernseyMorning = assembleDailyOperationsReport({
      reportDate: "2026-06-22",
      stoppedCount: 0,
      trailers: [
        trailer({
          id: "bst-boundary",
          arrival_date: "2026-06-21T23:30:00.000Z",
          departure_date: "2026-06-21T23:45:00.000Z",
        }),
      ],
      deliveries: [],
      collectionBookings: [],
      exportAllocations: [],
      vesselOperations: [],
    });

    expect(lateEvening.arrivals).toBe(0);
    expect(lateEvening.departures).toBe(0);
    expect(guernseyMorning.arrivals).toBe(1);
    expect(guernseyMorning.departures).toBe(1);
  });

  it("reuses the canonical stopped-trailer loader and capacity module", () => {
    expect(querySource).toContain("loadStoppedCompoundTrailers");
    expect(reportSource).toContain('from "@/lib/compound-capacity"');
    expect(reportSource).not.toContain("COMPOUND_CAPACITY = 80");
    expect(reportSource).toContain("isVesselOperationScheduledOnLocalDate");
    expect(querySource).not.toContain("selectOperationalDeliveriesForDay");
    expect(reportSource).not.toContain("Direct Trailers");
  });
});
