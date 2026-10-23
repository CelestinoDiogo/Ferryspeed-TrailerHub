import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const boatCheckList = readFileSync(join(process.cwd(), "src/app/dashboard/vessel-operations/[id]/boat-check/page.tsx"), "utf8");
const inspectionPage = readFileSync(join(process.cwd(), "src/app/dashboard/vessel-operations/[id]/boat-check/[vesselTrailerId]/page.tsx"), "utf8");
const header = readFileSync(join(process.cwd(), "src/app/dashboard/vessel-operations/[id]/components/vessel-operation-header.tsx"), "utf8");
const arrivalsPage = readFileSync(join(process.cwd(), "src/app/dashboard/vessel-operations/[id]/arrivals/page.tsx"), "utf8");
const trailerList = readFileSync(join(process.cwd(), "src/app/dashboard/vessel-operations/[id]/components/vessel-trailer-list.tsx"), "utf8");

describe("Vessel boat-check Checks queue contract", () => {
  it("shows checkable reception_pending and inspection_pending trailers on the operation Checks page", () => {
    expect(boatCheckList).toContain("canStartVesselTrailerInspection");
    expect(boatCheckList).toContain("trailers.filter((item) => canStartVesselTrailerInspection(item))");
    expect(boatCheckList).not.toContain("filter((item) => getVesselOperationalQueueStage(item) === \"inspection_pending\")");
    expect(boatCheckList).not.toContain("Confirm reception first");
    expect(boatCheckList).toContain(".eq(\"vessel_operation_id\", operationId)");
    expect(boatCheckList).toContain("discharged_at");
  });

  it("keeps the workflow Checks step on the operation-level queue without inventing a selected trailer", () => {
    expect(header).toContain("checks: `/dashboard/vessel-operations/${operationId}/boat-check`");
    expect(header).not.toContain("boat-check/${trailer");
  });

  it("loads existing inspection results by vessel_operation_trailers.id and preserves returnTo on save", () => {
    expect(inspectionPage).toContain(".eq(\"id\", vesselTrailerId)");
    expect(inspectionPage).toContain(".eq(\"vessel_trailer_id\", vesselTrailerId)");
    expect(inspectionPage).toContain("vessel_inspection_temperatures");
    expect(inspectionPage).toContain("vessel_inspection_damages");
    expect(inspectionPage).toContain("loadInspectionPhotoRows(vesselTrailerId)");
    expect(inspectionPage).toContain("router.replace(appendDamageEmailNotice(returnTo, emailStatus))");
    expect(inspectionPage).toContain("href={returnTo}");
    expect(inspectionPage).toContain("getVesselInspectionNavigationTrailers");
    expect(inspectionPage).toContain(".eq(\"vessel_operation_id\", operationId)");
    expect(inspectionPage).toContain("persistVesselInspectionDamage");
    expect(inspectionPage).not.toContain("from(\"trailers\")");
  });

  it("does not add a new inspection write path or change discharge/reception writes", () => {
    expect(inspectionPage).toContain("persistVesselInspectionDamage");
    expect(inspectionPage).toContain('.from("vessel_operation_trailers")');
    expect(inspectionPage).not.toContain("markVesselTrailerDischarged");
    expect(inspectionPage).not.toContain("confirm_vessel_trailer_arrival");
    expect(boatCheckList).not.toContain("markVesselTrailerDischarged");
    expect(boatCheckList).toContain("canConfirmReception = false");
  });

  it("keeps Discharge Checks, Trailer Check, and Open Workspace on the same boat-check trailer route", () => {
    expect(arrivalsPage).toContain("/boat-check/${trailer.id}?returnTo=");
    expect(arrivalsPage).toContain("`/dashboard/vessel-operations/${operationId}/arrivals`");
    expect(trailerList).toContain("Trailer Check");
    expect(trailerList).toContain("/boat-check/${trailer.id}?returnTo=");
    expect(trailerList).toContain("Open Workspace");
    expect(trailerList).toContain("/boat-check/${panelTrailer.id}?returnTo=");
  });
});
