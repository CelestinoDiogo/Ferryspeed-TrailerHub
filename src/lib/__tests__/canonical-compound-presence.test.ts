import { describe, expect, it } from "vitest";
import {
  CANONICAL_COMPOUND_PRESENCE_RULE,
  isExportAllocationOffCompoundStatus,
  isTrailerAvailableForExportAllocation,
  isTrailerAvailableForNewExportAllocation,
  isTrailerEligibleForCompoundViews,
  isTrailerPresentInCompoundInventory,
} from "@/lib/export-allocation";

const compoundTrailer = {
  id: "fs-1",
  trailer_number: "FS1001",
  compound_position: "P01",
  departure_date: null,
  is_local: false,
  load_status: "Empty",
  operational_status: "In Compound",
};

describe("canonical Compound physical presence", () => {
  it("documents the shared current-presence rule", () => {
    expect(CANONICAL_COMPOUND_PRESENCE_RULE).toContain("delivered_empty");
    expect(CANONICAL_COMPOUND_PRESENCE_RULE).toContain("waiting_loading");
    expect(CANONICAL_COMPOUND_PRESENCE_RULE).toContain("collected_loaded");
    expect(CANONICAL_COMPOUND_PRESENCE_RULE).toContain("completed/collected are historical");
    expect(CANONICAL_COMPOUND_PRESENCE_RULE).toContain("on_delivery/delivered/waiting_collection");
  });

  it("keeps ALLOCATED trailers physically present", () => {
    expect(isExportAllocationOffCompoundStatus("allocated")).toBe(false);
    expect(isTrailerEligibleForCompoundViews(compoundTrailer, "allocated")).toBe(true);
    expect(isTrailerPresentInCompoundInventory(compoundTrailer, "allocated")).toBe(true);
  });

  it("treats Delivered Empty, Waiting Loading, and Collected Loaded as off-compound even with a leftover bay", () => {
    expect(isExportAllocationOffCompoundStatus("delivered_empty")).toBe(true);
    expect(isExportAllocationOffCompoundStatus("waiting_loading")).toBe(true);
    expect(isExportAllocationOffCompoundStatus("collected_loaded")).toBe(true);
    expect(isTrailerPresentInCompoundInventory(compoundTrailer, "delivered_empty")).toBe(false);
    expect(isTrailerPresentInCompoundInventory(compoundTrailer, "waiting_loading")).toBe(false);
    expect(isTrailerPresentInCompoundInventory(compoundTrailer, "collected_loaded")).toBe(false);
  });

  it("does not treat a completed historical allocation as physical absence", () => {
    expect(isExportAllocationOffCompoundStatus("completed")).toBe(false);
    expect(isTrailerPresentInCompoundInventory(compoundTrailer, "completed")).toBe(true);
    expect(
      isTrailerPresentInCompoundInventory(
        { ...compoundTrailer, compound_position: null },
        "completed",
      ),
    ).toBe(false);
  });
});

describe("canonical Export availability", () => {
  it("excludes Delivered Empty, Waiting Loading, Collected Loaded, and any active Export", () => {
    expect(isTrailerAvailableForExportAllocation(compoundTrailer, true)).toBe(false);
    expect(isTrailerAvailableForExportAllocation(compoundTrailer, false, "delivered_empty")).toBe(false);
    expect(isTrailerAvailableForExportAllocation(compoundTrailer, false, "waiting_loading")).toBe(false);
    expect(isTrailerAvailableForExportAllocation(compoundTrailer, false, "collected_loaded")).toBe(false);
  });

  it("excludes Loaded + Delivery Booked", () => {
    expect(
      isTrailerAvailableForNewExportAllocation(
        { ...compoundTrailer, load_status: "Loaded" },
        { hasActiveDelivery: true },
      ),
    ).toBe(false);
  });

  it("excludes leftover off-compound operational status even after the allocation is historical", () => {
    expect(
      isTrailerAvailableForNewExportAllocation(
        { ...compoundTrailer, compound_position: null, operational_status: "Delivered Empty" },
        { hasActiveAllocation: false, activeExportStatus: "completed" },
      ),
    ).toBe(false);
  });

  it("does not permanently exclude a completed trailer that has returned Empty to Compound", () => {
    expect(
      isTrailerAvailableForNewExportAllocation(compoundTrailer, {
        hasActiveAllocation: false,
        hasActiveDelivery: false,
        activeExportStatus: "completed",
      }),
    ).toBe(true);
    expect(
      isTrailerAvailableForNewExportAllocation(
        { ...compoundTrailer, operational_status: "Delivered Empty" },
        { hasActiveAllocation: false, activeExportStatus: "completed" },
      ),
    ).toBe(true);
  });

  it("keeps an Empty unallocated Compound trailer available", () => {
    expect(isTrailerAvailableForNewExportAllocation(compoundTrailer, {})).toBe(true);
  });

  it("blocks Loaded with or without Delivery", () => {
    expect(
      isTrailerAvailableForNewExportAllocation({ ...compoundTrailer, load_status: "Loaded" }, {}),
    ).toBe(false);
    expect(
      isTrailerAvailableForNewExportAllocation(
        { ...compoundTrailer, load_status: "Loaded" },
        { activeDeliveryStatus: "scheduled" },
      ),
    ).toBe(false);
  });

  it("blocks Empty trailers with active Delivery statuses, including scheduled and ready", () => {
    expect(
      isTrailerAvailableForNewExportAllocation(compoundTrailer, { activeDeliveryStatus: "scheduled" }),
    ).toBe(false);
    expect(
      isTrailerAvailableForNewExportAllocation(compoundTrailer, { activeDeliveryStatus: "ready" }),
    ).toBe(false);
    expect(
      isTrailerAvailableForNewExportAllocation(compoundTrailer, { activeDeliveryStatus: "on_delivery" }),
    ).toBe(false);
    expect(
      isTrailerAvailableForNewExportAllocation(compoundTrailer, { activeDeliveryStatus: "delivered" }),
    ).toBe(false);
    expect(
      isTrailerAvailableForNewExportAllocation(compoundTrailer, { activeDeliveryStatus: "waiting_collection" }),
    ).toBe(false);
  });

  it("does not treat collected or cancelled Delivery as a block by itself", () => {
    expect(
      isTrailerAvailableForNewExportAllocation(compoundTrailer, { activeDeliveryStatus: "collected" }),
    ).toBe(true);
    expect(
      isTrailerAvailableForNewExportAllocation(compoundTrailer, { activeDeliveryStatus: "cancelled" }),
    ).toBe(true);
    expect(
      isTrailerAvailableForNewExportAllocation(compoundTrailer, {
        hasActiveDelivery: false,
        activeDeliveryStatus: "collected",
      }),
    ).toBe(true);
  });

  it("blocks when hasActiveDelivery is true even without a status", () => {
    expect(
      isTrailerAvailableForNewExportAllocation(compoundTrailer, { hasActiveDelivery: true }),
    ).toBe(false);
  });

  it("blocks when activeDeliveryStatus is active even if hasActiveDelivery is false", () => {
    expect(
      isTrailerAvailableForNewExportAllocation(compoundTrailer, {
        hasActiveDelivery: false,
        activeDeliveryStatus: "scheduled",
      }),
    ).toBe(false);
  });
});

describe("Delivery off-compound canonical presence", () => {
  it("A: scheduled Delivery + valid bay is present but not available for new Export", () => {
    expect(isTrailerEligibleForCompoundViews(compoundTrailer, null, "scheduled")).toBe(true);
    expect(isTrailerPresentInCompoundInventory(compoundTrailer, null, "scheduled")).toBe(true);
    expect(
      isTrailerAvailableForNewExportAllocation(compoundTrailer, { activeDeliveryStatus: "scheduled" }),
    ).toBe(false);
  });

  it("B: ready Delivery + valid bay is present but not available for new Export", () => {
    expect(isTrailerEligibleForCompoundViews(compoundTrailer, null, "ready")).toBe(true);
    expect(isTrailerPresentInCompoundInventory(compoundTrailer, null, "ready")).toBe(true);
    expect(
      isTrailerAvailableForNewExportAllocation(compoundTrailer, { activeDeliveryStatus: "ready" }),
    ).toBe(false);
  });

  it("C: on_delivery + stale valid bay is not present", () => {
    expect(isTrailerPresentInCompoundInventory(compoundTrailer, null, "on_delivery")).toBe(false);
  });

  it("D: delivered + stale valid bay is not present", () => {
    expect(isTrailerPresentInCompoundInventory(compoundTrailer, null, "delivered")).toBe(false);
  });

  it("E: delivered + delivered_at NULL is still not present", () => {
    expect(
      isTrailerPresentInCompoundInventory(
        { ...compoundTrailer, activeDeliveryStatus: "delivered" },
        null,
      ),
    ).toBe(false);
  });

  it("F: waiting_collection + stale bay is not present", () => {
    expect(isTrailerPresentInCompoundInventory(compoundTrailer, null, "waiting_collection")).toBe(false);
  });

  it("G: collected does not automatically become present without a valid physical return bay", () => {
    expect(
      isTrailerPresentInCompoundInventory(
        { ...compoundTrailer, compound_position: null },
        null,
        "collected",
      ),
    ).toBe(false);
  });

  it("N: canonical occupancy excludes Delivery ghosts even with leftover bays", () => {
    const occupants = [
      { ...compoundTrailer, id: "pfc01", compound_position: "P01" },
      { ...compoundTrailer, id: "pfc16", compound_position: "P11" },
      { ...compoundTrailer, id: "pfc24", compound_position: "P30" },
      { ...compoundTrailer, id: "keep", compound_position: "P02" },
    ];
    const deliveryStatus = new Map([
      ["pfc01", "delivered"],
      ["pfc16", "delivered"],
      ["pfc24", "delivered"],
    ]);
    const present = occupants.filter((row) =>
      isTrailerPresentInCompoundInventory(row, null, deliveryStatus.get(row.id) ?? null),
    );
    expect(present.map((row) => row.id)).toEqual(["keep"]);
    expect(present).toHaveLength(1);
  });

  it("R: Export availability still excludes active Delivery", () => {
    expect(
      isTrailerAvailableForNewExportAllocation(compoundTrailer, { hasActiveDelivery: true }),
    ).toBe(false);
    expect(
      isTrailerAvailableForNewExportAllocation(compoundTrailer, {
        hasActiveDelivery: false,
        activeExportStatus: "allocated",
        hasActiveAllocation: true,
      }),
    ).toBe(false);
  });
});
