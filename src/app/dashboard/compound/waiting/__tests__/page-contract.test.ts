import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isTrailerEligibleForWaitingCompoundAssignment } from "@/lib/export-allocation";

const waitingPage = readFileSync(
  path.resolve(process.cwd(), "src/app/dashboard/compound/waiting/page.tsx"),
  "utf8",
);

describe("Waiting for Compound UI eligibility contract", () => {
  it("filters implicit and formal queues with the shared waiting assignment helper", () => {
    expect(waitingPage).toContain("isTrailerEligibleForWaitingCompoundAssignment");
    expect(waitingPage).toContain("DELIVERY_OFF_COMPOUND_STATUS_QUERY_VALUES");
    expect(waitingPage).toContain("buildActiveDeliveryStatusByTrailerId");
    expect(waitingPage).toContain("buildActiveExportStatusByTrailerId");
    expect(waitingPage).not.toContain("isExportAllocationActive");
  });

  it("implicit queue excludes ineligible Delivery trailers", () => {
    const noPositionTrailer = {
      id: "delivery-1",
      departure_date: null,
      is_local: false,
      compound_position: null,
    };

    expect(isTrailerEligibleForWaitingCompoundAssignment(noPositionTrailer, null, "on_delivery")).toBe(false);
    expect(isTrailerEligibleForWaitingCompoundAssignment(noPositionTrailer, null, "delivered")).toBe(false);
    expect(isTrailerEligibleForWaitingCompoundAssignment(noPositionTrailer, null, "waiting_collection")).toBe(false);
    expect(isTrailerEligibleForWaitingCompoundAssignment(noPositionTrailer)).toBe(true);
  });
});
