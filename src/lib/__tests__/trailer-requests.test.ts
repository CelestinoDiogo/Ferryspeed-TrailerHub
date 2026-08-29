import { describe, expect, it } from "vitest";
import {
  isTrailerAvailableForNewExportAllocation,
  isTrailerPresentInCompoundInventory,
} from "@/lib/export-allocation";
import {
  canCancelTrailerRequest,
  canUnassignTrailerRequest,
  explodeTrailerRequestQuantity,
  getTrailerRequestWeekKpis,
  getWeekCommencing,
  groupTrailerRequestLines,
  isCollectionDateInWeek,
  isTrailerShownOnTrailerRequestAvailableBoard,
  requestedTrailerTypeDiffers,
  shiftWeekCommencing,
  validateTrailerRequestCreateInput,
  type TrailerRequestCreateInput,
  type TrailerRequestLine,
} from "@/lib/trailer-requests";

const compoundTrailer = {
  id: "fs-1",
  trailer_number: "FS1001",
  compound_position: "P01",
  departure_date: null,
  is_local: false,
  load_status: "Empty",
  operational_status: "In Compound",
  trailer_type: "Dry",
};

const validCreate = (): TrailerRequestCreateInput => ({
  customer: "STATES",
  weekCommencing: "2026-08-24",
  collectionDate: "2026-08-24",
  collectionAddress: "North Quay",
  loadType: "General",
  requestedTrailerType: "Dry",
  priority: "normal",
  quantity: 1,
});

const line = (overrides: Partial<TrailerRequestLine> = {}): TrailerRequestLine => ({
  id: overrides.id ?? "line-1",
  customer: "STATES",
  week_commencing: "2026-08-24",
  collection_date: "2026-08-24",
  collection_address: "North Quay",
  load_type: "General",
  requested_trailer_type: "Dry",
  priority: "normal",
  booking_reference: null,
  expected_return_at: null,
  notes: null,
  status: "outstanding",
  export_allocation_id: null,
  created_by: "Operator",
  created_at: "2026-08-24T08:00:00.000Z",
  updated_at: "2026-08-24T08:00:00.000Z",
  ...overrides,
});

describe("Trailer Request creation", () => {
  it("accepts quantity 1 and required V1 fields only", () => {
    expect(validateTrailerRequestCreateInput(validCreate())).toBeNull();
    expect(explodeTrailerRequestQuantity(1)).toBe(1);
  });

  it("explodes quantity greater than 1 into N individual lines", () => {
    expect(explodeTrailerRequestQuantity(5)).toBe(5);
    expect(validateTrailerRequestCreateInput({ ...validCreate(), quantity: 5 })).toBeNull();
  });

  it("rejects missing required fields, invalid dates, and quantity bounds", () => {
    expect(validateTrailerRequestCreateInput({ ...validCreate(), customer: "  " })).toBe("Customer is required.");
    expect(validateTrailerRequestCreateInput({ ...validCreate(), collectionAddress: "" })).toBe("Collection Address is required.");
    expect(validateTrailerRequestCreateInput({ ...validCreate(), loadType: "" })).toBe("Load Type is required.");
    expect(validateTrailerRequestCreateInput({ ...validCreate(), requestedTrailerType: "" })).toBe("Requested Trailer Type is required.");
    expect(validateTrailerRequestCreateInput({ ...validCreate(), quantity: 0 })).toContain("Quantity must be between");
    expect(validateTrailerRequestCreateInput({ ...validCreate(), quantity: 41 })).toContain("Quantity must be between");
    expect(validateTrailerRequestCreateInput({ ...validCreate(), collectionDate: "2026-08-31" })).toBe("Collection Date must fall in the selected week.");
    expect(() => explodeTrailerRequestQuantity(0)).toThrow(/Quantity must be between/);
  });

  it("does not model Haulier or Temperature on the create payload", () => {
    const payload = validCreate() as Record<string, unknown>;
    expect(payload).not.toHaveProperty("haulier");
    expect(payload).not.toHaveProperty("temperature");
    expect(payload).not.toHaveProperty("escortNeeded");
  });
});

describe("Trailer Request week selection", () => {
  it("uses Monday week_commencing and keeps collection dates inside that week", () => {
    expect(getWeekCommencing(new Date(2026, 7, 28))).toBe("2026-08-24");
    expect(shiftWeekCommencing("2026-08-24", 1)).toBe("2026-08-31");
    expect(isCollectionDateInWeek("2026-08-30", "2026-08-24")).toBe(true);
    expect(isCollectionDateInWeek("2026-08-31", "2026-08-24")).toBe(false);
  });
});

describe("Trailer Request available trailers", () => {
  it("reuses canonical Export availability and Compound presence helpers", () => {
    expect(isTrailerShownOnTrailerRequestAvailableBoard(compoundTrailer, {})).toBe(true);
    expect(isTrailerAvailableForNewExportAllocation(compoundTrailer, {})).toBe(true);
    expect(isTrailerPresentInCompoundInventory(compoundTrailer, null)).toBe(true);
  });

  it("blocks active Export, Delivered Empty, Waiting Loading, Collected Loaded, and Loaded", () => {
    expect(isTrailerShownOnTrailerRequestAvailableBoard(compoundTrailer, { hasActiveAllocation: true, activeExportStatus: "allocated" })).toBe(false);
    expect(isTrailerShownOnTrailerRequestAvailableBoard(compoundTrailer, { activeExportStatus: "delivered_empty" })).toBe(false);
    expect(isTrailerShownOnTrailerRequestAvailableBoard(compoundTrailer, { activeExportStatus: "waiting_loading" })).toBe(false);
    expect(isTrailerShownOnTrailerRequestAvailableBoard(compoundTrailer, { activeExportStatus: "collected_loaded" })).toBe(false);
    expect(
      isTrailerShownOnTrailerRequestAvailableBoard(
        { ...compoundTrailer, load_status: "Loaded" },
        {},
      ),
    ).toBe(false);
  });

  it("blocks Delivery Booked, departed, Local, and off-compound trailers", () => {
    expect(isTrailerShownOnTrailerRequestAvailableBoard(compoundTrailer, { hasActiveDelivery: true })).toBe(false);
    expect(isTrailerPresentInCompoundInventory(compoundTrailer, null, "delivered")).toBe(false);
    expect(
      isTrailerShownOnTrailerRequestAvailableBoard(compoundTrailer, {
        hasActiveDelivery: true,
        activeDeliveryStatus: "delivered",
      }),
    ).toBe(false);
    expect(isTrailerShownOnTrailerRequestAvailableBoard({ ...compoundTrailer, departure_date: "2026-08-20" }, {})).toBe(false);
    expect(isTrailerShownOnTrailerRequestAvailableBoard({ ...compoundTrailer, is_local: true }, {})).toBe(false);
    expect(isTrailerShownOnTrailerRequestAvailableBoard({ ...compoundTrailer, compound_position: null }, {})).toBe(false);
  });

  it("allows a returned Empty completed trailer that is otherwise eligible", () => {
    expect(
      isTrailerShownOnTrailerRequestAvailableBoard(compoundTrailer, {
        hasActiveAllocation: false,
        hasActiveDelivery: false,
        activeExportStatus: "completed",
      }),
    ).toBe(true);
    expect(
      isTrailerAvailableForNewExportAllocation(compoundTrailer, {
        hasActiveAllocation: false,
        hasActiveDelivery: false,
        activeExportStatus: "completed",
      }),
    ).toBe(true);
  });
});

describe("Trailer Request grouping and actions", () => {
  it("groups by customer and collection day with weekly KPIs", () => {
    const groups = groupTrailerRequestLines([
      line({ id: "1", status: "outstanding", collection_date: "2026-08-24" }),
      line({ id: "2", status: "allocated", collection_date: "2026-08-24" }),
      line({ id: "3", status: "outstanding", collection_date: "2026-08-25" }),
      line({ id: "4", status: "cancelled" }),
    ]);

    expect(getTrailerRequestWeekKpis(groups.flatMap((group) => group.days.flatMap((day) => day.lines)))).toEqual({
      requested: 3,
      allocated: 1,
      outstanding: 2,
    });
    expect(groups[0]?.customer).toBe("STATES");
    expect(groups[0]?.days.map((day) => day.collectionDate)).toEqual(["2026-08-24", "2026-08-25"]);
  });

  it("allows unassign only while the linked Export is still allocated", () => {
    expect(canUnassignTrailerRequest({ requestStatus: "allocated", allocationStatus: "allocated" })).toBe(true);
    expect(canUnassignTrailerRequest({ requestStatus: "allocated", allocationStatus: "delivered_empty" })).toBe(false);
    expect(canUnassignTrailerRequest({ requestStatus: "allocated", allocationStatus: "waiting_loading" })).toBe(false);
    expect(canUnassignTrailerRequest({ requestStatus: "allocated", allocationStatus: "collected_loaded" })).toBe(false);
    expect(canUnassignTrailerRequest({ requestStatus: "allocated", allocationStatus: "completed" })).toBe(false);
    expect(canCancelTrailerRequest({ requestStatus: "outstanding" })).toBe(true);
    expect(canCancelTrailerRequest({ requestStatus: "allocated", allocationStatus: "delivered_empty" })).toBe(false);
  });

  it("warns when requested trailer type differs but does not treat blank types as a mismatch", () => {
    expect(requestedTrailerTypeDiffers("Dry", "Reefer")).toBe(true);
    expect(requestedTrailerTypeDiffers("Dry", "Dry")).toBe(false);
    expect(requestedTrailerTypeDiffers("Dry", null)).toBe(false);
  });
});
