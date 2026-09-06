import { describe, expect, it } from "vitest";
import {
  isCanonicalStockCheckExpectedTrailer,
  isTrailerAwaitingPositionForStockCheck,
} from "@/lib/compound-stock-check-expected";
import {
  isTrailerAvailableForNewExportAllocation,
  isTrailerPresentInCompoundInventory,
} from "@/lib/export-allocation";
import {
  canCancelTrailerRequest,
  canUnassignTrailerRequest,
  explodeTrailerRequestQuantity,
  formatTrailerRequestBoardPosition,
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

const awaitingTrailer = {
  id: "fs-await",
  trailer_number: "FS2001",
  compound_position: null,
  departure_date: null,
  is_local: false,
  load_status: "Empty",
  operational_status: "Awaiting Position",
  trailer_type: "Dry",
};

const waitingForCompoundTrailer = {
  ...awaitingTrailer,
  id: "fs-wait",
  trailer_number: "FS2002",
  operational_status: "Waiting for Compound",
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

  it("keeps scheduled/ready Compound-present trailers off the request board and off new Export", () => {
    expect(isTrailerPresentInCompoundInventory(compoundTrailer, null, "scheduled")).toBe(true);
    expect(isTrailerPresentInCompoundInventory(compoundTrailer, null, "ready")).toBe(true);
    expect(
      isTrailerAvailableForNewExportAllocation(compoundTrailer, { activeDeliveryStatus: "scheduled" }),
    ).toBe(false);
    expect(
      isTrailerShownOnTrailerRequestAvailableBoard(compoundTrailer, { activeDeliveryStatus: "scheduled" }),
    ).toBe(false);
    expect(
      isTrailerShownOnTrailerRequestAvailableBoard(compoundTrailer, { activeDeliveryStatus: "ready" }),
    ).toBe(false);
  });

  it("includes Awaiting Position, Waiting for Compound, and active formal waiting no-bay trailers", () => {
    expect(isTrailerShownOnTrailerRequestAvailableBoard(awaitingTrailer, {})).toBe(true);
    expect(isTrailerShownOnTrailerRequestAvailableBoard(waitingForCompoundTrailer, {})).toBe(true);
    expect(
      isTrailerShownOnTrailerRequestAvailableBoard(
        { ...awaitingTrailer, id: "fs-formal", operational_status: "In Compound" },
        {},
        { hasActiveFormalWaiting: true },
      ),
    ).toBe(true);
    expect(isTrailerAwaitingPositionForStockCheck(awaitingTrailer, null, null)).toBe(true);
    expect(isCanonicalStockCheckExpectedTrailer(awaitingTrailer, null, null)).toBe(true);
  });

  it("does not treat a null bay or arrival_date-only row as present without a current awaiting signal", () => {
    expect(isTrailerShownOnTrailerRequestAvailableBoard({ ...compoundTrailer, compound_position: null }, {})).toBe(false);
    expect(
      isTrailerShownOnTrailerRequestAvailableBoard(
        {
          ...compoundTrailer,
          compound_position: null,
          operational_status: "In Compound",
          arrival_date: "2026-08-01T08:00:00.000Z",
        },
        {},
      ),
    ).toBe(false);
    expect(
      isCanonicalStockCheckExpectedTrailer(
        {
          ...compoundTrailer,
          compound_position: null,
          operational_status: "In Compound",
          arrival_date: "2026-08-01T08:00:00.000Z",
        },
        null,
        null,
      ),
    ).toBe(false);
  });

  it("keeps Awaiting Position trailers behind normal availability guards", () => {
    expect(isTrailerShownOnTrailerRequestAvailableBoard({ ...awaitingTrailer, departure_date: "2026-08-20" }, {})).toBe(false);
    expect(isTrailerShownOnTrailerRequestAvailableBoard({ ...awaitingTrailer, is_local: true }, {})).toBe(false);
    expect(isTrailerShownOnTrailerRequestAvailableBoard({ ...awaitingTrailer, load_status: "Loaded" }, {})).toBe(false);
    expect(isTrailerShownOnTrailerRequestAvailableBoard(awaitingTrailer, { hasActiveDelivery: true, activeDeliveryStatus: "scheduled" })).toBe(false);
    expect(isTrailerShownOnTrailerRequestAvailableBoard(awaitingTrailer, { hasActiveAllocation: true, activeExportStatus: "allocated" })).toBe(false);
    expect(isTrailerShownOnTrailerRequestAvailableBoard(awaitingTrailer, { activeExportStatus: "delivered_empty" })).toBe(false);
    expect(isTrailerShownOnTrailerRequestAvailableBoard(awaitingTrailer, { activeExportStatus: "waiting_loading" })).toBe(false);
    expect(isTrailerAvailableForNewExportAllocation(awaitingTrailer, {})).toBe(true);
    expect(isTrailerAvailableForNewExportAllocation(awaitingTrailer, { hasActiveAllocation: true, activeExportStatus: "allocated" })).toBe(false);
  });

  it("labels no-bay board rows Awaiting Position or Waiting for Compound instead of a blank bay", () => {
    expect(formatTrailerRequestBoardPosition(compoundTrailer)).toBe("P01");
    expect(formatTrailerRequestBoardPosition(awaitingTrailer)).toBe("Awaiting Position");
    expect(formatTrailerRequestBoardPosition(waitingForCompoundTrailer)).toBe("Waiting for Compound");
    expect(formatTrailerRequestBoardPosition({ compound_position: null, operational_status: "In Compound" })).toBe("Awaiting Position");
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
