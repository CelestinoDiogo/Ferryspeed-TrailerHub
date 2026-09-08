import { describe, expect, it } from "vitest";
import {
  buildVesselOperationListItems,
  fetchAllVesselPagedRows,
  VESSEL_OPERATION_LIST_PAGE_SIZE,
  type VesselOperationRecord,
  type VesselOperationTrailerRecord,
} from "@/lib/vessel-operations";

const makeOperation = (overrides: Partial<VesselOperationRecord> = {}): VesselOperationRecord => ({
  id: "op-1",
  vessel_name: "ISLANDER",
  sailing_reference: "PORTSMOUTH - GSY",
  status: "completed",
  list_status: "confirmed",
  ...overrides,
});

const makeTrailer = (overrides: Partial<VesselOperationTrailerRecord> = {}): VesselOperationTrailerRecord => ({
  id: "vt-1",
  vessel_operation_id: "op-1",
  trailer_number: "PRO100",
  priority_level: "normal",
  status: "expected",
  arrival_status: "expected",
  has_damage: false,
  has_temperature_alert: false,
  ...overrides,
});

describe("vessel operations list summary aggregation", () => {
  it("keeps a 38-trailer completed operation at full expected, arrived, inspected, damage, and temperature counts", () => {
    const trailers = Array.from({ length: 38 }, (_, index) =>
      makeTrailer({
        id: `vt-${index + 1}`,
        trailer_number: `PFC${String(index + 1).padStart(3, "0")}`,
        status: "inspected",
        arrival_status: "arrived",
        priority_level: index === 0 ? "priority" : "normal",
        has_damage: index === 4,
        has_temperature_alert: index >= 10 && index <= 14,
      }),
    );

    const [item] = buildVesselOperationListItems([makeOperation()], trailers);

    expect(item.summary.expected).toBe(38);
    expect(item.summary.arrived).toBe(38);
    expect(item.summary.inspected).toBe(38);
    expect(item.trailerCount).toBe(38);
    expect(item.damageCount).toBe(1);
    expect(item.temperatureCount).toBe(5);
    expect(item.summary.priority).toBe(1);
    expect(item.priorityPending).toBe(0);
    expect(item.inspectionPending).toBe(0);
  });

  it("aggregates mixed trailer states instead of collapsing to a single representative row", () => {
    const trailers = [
      makeTrailer({
        id: "arrived-inspected-1",
        status: "inspected",
        arrival_status: "arrived",
        priority_level: "priority",
      }),
      makeTrailer({ id: "arrived-inspected-2", status: "inspected", arrival_status: "arrived" }),
      makeTrailer({ id: "arrived-inspected-3", status: "inspected", arrival_status: "arrived" }),
      makeTrailer({ id: "arrived-inspected-4", status: "inspected", arrival_status: "arrived" }),
      makeTrailer({ id: "arrived-inspected-5", status: "inspected", arrival_status: "arrived" }),
      makeTrailer({ id: "arrived-pending-1", status: "arrived", arrival_status: "arrived" }),
      makeTrailer({
        id: "arrived-pending-2",
        status: "arrived",
        arrival_status: "arrived",
        arrival_record_id: "arrival-1",
        discharged_at: "2026-09-08T06:00:00.000Z",
      }),
      makeTrailer({ id: "expected-normal-1", status: "expected", arrival_status: "available_for_arrival" }),
      makeTrailer({
        id: "priority-pending",
        status: "expected",
        arrival_status: "available_for_arrival",
        priority_level: "priority",
      }),
      makeTrailer({ id: "expected-normal-2", status: "expected", arrival_status: "available_for_arrival" }),
    ];

    const [item] = buildVesselOperationListItems([makeOperation({ status: "confirmed" })], trailers);

    expect(item.trailerCount).toBe(10);
    expect(item.summary.expected).toBe(10);
    expect(item.summary.arrived).toBe(7);
    expect(item.summary.inspected).toBe(5);
    expect(item.summary.priority).toBe(2);
    expect(item.priorityPending).toBe(1);
    expect(item.inspectionPending).toBe(1);
  });

  it("still counts an operation that has exactly one trailer", () => {
    const [item] = buildVesselOperationListItems(
      [makeOperation({ id: "op-single" })],
      [
        makeTrailer({
          id: "only",
          vessel_operation_id: "op-single",
          status: "inspected",
          arrival_status: "arrived",
          has_damage: true,
          has_temperature_alert: true,
        }),
      ],
    );

    expect(item.summary.expected).toBe(1);
    expect(item.summary.arrived).toBe(1);
    expect(item.summary.inspected).toBe(1);
    expect(item.damageCount).toBe(1);
    expect(item.temperatureCount).toBe(1);
  });

  it("does not let a truncated sibling page steal or overwrite another operation's trailers", () => {
    const largeOperationTrailers = Array.from({ length: 38 }, (_, index) =>
      makeTrailer({
        id: `large-${index + 1}`,
        vessel_operation_id: "op-large",
        status: "inspected",
        arrival_status: "arrived",
      }),
    );

    const items = buildVesselOperationListItems(
      [makeOperation({ id: "op-large" }), makeOperation({ id: "op-single", vessel_name: "COMMODORE" })],
      [
        ...largeOperationTrailers,
        makeTrailer({
          id: "single",
          vessel_operation_id: "op-single",
          status: "arrived",
          arrival_status: "arrived",
        }),
      ],
    );

    expect(items).toHaveLength(2);
    expect(items[0]?.summary.expected).toBe(38);
    expect(items[0]?.summary.arrived).toBe(38);
    expect(items[0]?.summary.inspected).toBe(38);
    expect(items[1]?.summary.expected).toBe(1);
    expect(items[1]?.summary.arrived).toBe(1);
    expect(items[1]?.summary.inspected).toBe(0);
  });
});

describe("vessel operations list paging", () => {
  it("does not silently stop at the Supabase 1000-row page size", async () => {
    const first = Array.from({ length: VESSEL_OPERATION_LIST_PAGE_SIZE }, (_, index) => index);
    const second = Array.from({ length: 37 }, (_, index) => 1000 + index);
    const pages = [first, second];

    const rows = await fetchAllVesselPagedRows(async (from) => {
      const page = from === 0 ? pages[0] : pages[1];
      return { data: page, error: null };
    });

    expect(rows).toHaveLength(1037);
    expect(rows.at(0)).toBe(0);
    expect(rows.at(-1)).toBe(1036);
  });
});
