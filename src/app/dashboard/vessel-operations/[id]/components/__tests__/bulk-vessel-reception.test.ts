import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { canConfirmVesselTrailerReception } from "@/lib/vessel-operations";

const arrivalsPage = readFileSync(
  path.resolve(process.cwd(), "src/app/dashboard/vessel-operations/[id]/arrivals/page.tsx"),
  "utf8",
);
const receptionHook = readFileSync(
  path.resolve(process.cwd(), "src/app/dashboard/vessel-operations/[id]/hooks/use-vessel-reception.ts"),
  "utf8",
);
const bulkModal = readFileSync(
  path.resolve(process.cwd(), "src/app/dashboard/vessel-operations/[id]/components/bulk-confirm-reception-modal.tsx"),
  "utf8",
);
const mobileService = readFileSync(
  path.resolve(process.cwd(), "src/lib/mobile/mobile-actions-service.ts"),
  "utf8",
);
const boatCheckListPage = readFileSync(
  path.resolve(process.cwd(), "src/app/dashboard/vessel-operations/[id]/boat-check/page.tsx"),
  "utf8",
);
const boatCheckDetailPage = readFileSync(
  path.resolve(process.cwd(), "src/app/dashboard/vessel-operations/[id]/boat-check/[vesselTrailerId]/page.tsx"),
  "utf8",
);
const actionsSource = readFileSync(
  path.resolve(process.cwd(), "src/app/dashboard/vessel-operations/[id]/components/vessel-arrival-trailer-actions.tsx"),
  "utf8",
);

describe("bulk vessel reception contracts", () => {
  it("only allows selection of reception-eligible trailers and keeps individual Confirm Reception", () => {
    expect(arrivalsPage).toContain("canConfirmVesselTrailerReception(trailer, operation)");
    expect(arrivalsPage).toContain("Select All Eligible");
    expect(arrivalsPage).toContain("Clear Selection");
    expect(arrivalsPage).toContain("Bulk Confirm Reception");
    expect(arrivalsPage).toContain("onConfirmReception={() => void reception.openReception(trailer)}");
    expect(actionsSource).toContain("Confirm Reception");
    expect(canConfirmVesselTrailerReception({ arrival_status: "expected", arrival_record_id: null, status: "expected" })).toBe(false);
    expect(canConfirmVesselTrailerReception({ arrival_status: "arrived", arrival_record_id: "already", status: "arrived" })).toBe(false);
    expect(canConfirmVesselTrailerReception({ arrival_status: "arrived", arrival_record_id: null, status: "arrived" })).toBe(true);
  });

  it("reuses the canonical reception function sequentially and maps Waiting Compound to awaiting_position", () => {
    expect(receptionHook).toContain("export async function confirmVesselTrailerReception");
    expect(receptionHook).toContain("confirm_vessel_trailer_arrival");
    expect(receptionHook).toContain('p_destination: destination === "hold" ? "awaiting_position" : destination');
    expect(receptionHook).toContain("for (const trailer of input.trailers)");
    expect(receptionHook).toContain("await confirmVesselTrailerReception");
    expect(receptionHook).not.toContain("Promise.all(input.trailers");
    expect(receptionHook).not.toContain("Promise.all(selected");
    expect(bulkModal).toContain("Waiting Compound");
    expect(bulkModal).toContain('onFieldChange("destination", "hold")');
    expect(arrivalsPage).toContain("loadAvailableCompoundPositionCount");
    expect(arrivalsPage).toContain("confirmVesselTrailersReceptionSequentially");
    const bulkHandlerAt = arrivalsPage.indexOf("const handleBulkReception");
    expect(bulkHandlerAt).toBeGreaterThan(0);
    expect(arrivalsPage.indexOf("loadAvailableCompoundPositionCount", bulkHandlerAt)).toBeGreaterThan(bulkHandlerAt);
    expect(arrivalsPage.indexOf("confirmVesselTrailersReceptionSequentially", bulkHandlerAt)).toBeGreaterThan(
      arrivalsPage.indexOf("loadAvailableCompoundPositionCount", bulkHandlerAt),
    );
  });

  it("aborts Compound bulk before the first write when positions are insufficient", () => {
    expect(arrivalsPage).toContain("Use Waiting Compound or reduce the selection.");
    expect(arrivalsPage).toContain("if (available < selectedReceptionTrailers.length)");
    expect(arrivalsPage).toContain("return;");
  });

  it("keeps normal bulk reception and refuses planned Full Load trailers", () => {
    const bulkStart = receptionHook.indexOf("export async function confirmVesselTrailersReceptionSequentially");
    const bulkEnd = receptionHook.indexOf("export function useVesselReception");
    const bulk = receptionHook.slice(bulkStart, bulkEnd);
    expect(bulkStart).toBeGreaterThan(0);
    expect(bulk).toContain("await confirmVesselTrailerReception");
    expect(bulk).toContain("isPlannedFullLoadForCustomer(trailer)");
    expect(bulk).toContain("BULK_RECEPTION_FULL_LOAD_REASON");
    expect(bulk).not.toContain("confirmVesselTrailerFullLoadForCustomer");
    expect(bulk).not.toContain("confirm_vessel_trailer_full_load_for_customer");
    expect(bulkModal).not.toContain("full_load_for_customer");
    expect(bulkModal).not.toContain("Full Load for Customer");
    expect(arrivalsPage).toContain("canBulkConfirmVesselTrailerReception");
    expect(arrivalsPage).toContain("confirmVesselTrailersReceptionSequentially");
    expect(arrivalsPage).toContain("onConfirmReception={() => void reception.openReception(trailer)}");
    expect(arrivalsPage).not.toContain("confirmVesselTrailerFullLoadForCustomer");
  });

  it("does not add trailer_activity_log writes and keeps Vessel Mobile discharge-only", () => {
    expect(receptionHook).not.toContain("trailer_activity_log");
    expect(mobileService).not.toContain("confirm_vessel_trailer_arrival");
    expect(mobileService).toContain("markVesselTrailerDischarged");
    expect(boatCheckListPage).not.toContain("confirmVesselTrailersReceptionSequentially");
    expect(boatCheckListPage).toContain("canStartVesselTrailerInspection");
    expect(boatCheckDetailPage).not.toContain("confirmVesselTrailersReceptionSequentially");
    expect(boatCheckDetailPage).toContain("canStartInspectionNow");
  });
});
