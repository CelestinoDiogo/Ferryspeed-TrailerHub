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
    expect(CANONICAL_COMPOUND_PRESENCE_RULE).toContain("completed is historical");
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
});
