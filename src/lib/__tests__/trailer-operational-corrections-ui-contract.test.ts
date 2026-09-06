import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (relativePath: string) => readFileSync(path.resolve(process.cwd(), relativePath), "utf8");

describe("trailer operational correction UI contracts", () => {
  it("Trailer 360 shows authorized operational actions and refreshes after success", () => {
    const source = read("src/components/dashboard/trailer-360-page.tsx");
    expect(source).toContain("TrailerOperationalCorrectionActions");
    expect(source).toContain("canPerformAction(roleKey, \"compound\", \"edit\")");
    expect(source).toContain("loadTrailer({ showLoading: false })");
  });

  it("Compound selected-card reuses the same correction actions and refreshes occupancy", () => {
    const source = read("src/app/dashboard/compound/page.tsx");
    expect(source).toContain("TrailerOperationalCorrectionActions");
    expect(source).toContain("await loadData()");
    expect(source).toContain("setSelectedPosition(null)");
    expect(source).not.toContain("correctTrailerLoadStatus(supabase");
  });

  it("confirmation dialogs show current/new values, bay warning, and blockers", () => {
    const source = read("src/components/operations/trailer-operational-correction-actions.tsx");
    expect(source).toContain("Change Load Status");
    expect(source).toContain("Mark Loaded");
    expect(source).toContain("Mark Empty");
    expect(source).toContain("Change to Local");
    expect(source).toContain("Current classification");
    expect(source).toContain("This trailer will be removed from Compound inventory and its bay will be released.");
    expect(source).toContain("role=\"alert\"");
    expect(source).toContain("Confirm Change to Local");
  });

  it("Master Mobile exposes Change Load Status via RPC and not Change to Local", () => {
    const dashboard = read("src/components/mobile/supervisor-mobile-dashboard.tsx");
    const service = read("src/lib/mobile/mobile-actions-service.ts");
    expect(dashboard).toContain("CHANGE_LOAD_STATUS");
    expect(dashboard).toContain("Mark Loaded");
    expect(dashboard).toContain("isTrailerReservedByActiveJob");
    expect(dashboard).not.toContain("Change to Local");
    expect(dashboard).not.toContain("convertTrailerToLocal");
    expect(service).toContain("correctTrailerLoadStatus");
    expect(service).not.toContain("payload.nextLoadStatus === \"Loaded\"");
    expect(service).not.toContain("updatePayload.customer");
  });

  it("Driver Mobile does not expose general correction actions", () => {
    const driverDashboard = read("src/components/mobile/driver-mobile-dashboard.tsx");
    const driverService = read("src/lib/driver-mobile-service.ts");
    expect(driverDashboard).not.toContain("correctTrailerLoadStatus");
    expect(driverDashboard).not.toContain("convertTrailerToLocal");
    expect(driverDashboard).not.toContain("CHANGE_LOAD_STATUS");
    expect(driverService).not.toContain("correct_trailer_load_status");
    expect(driverService).not.toContain("convert_trailer_to_local");
    expect(driverService).toContain("complete_delivery_customer_collection");
  });

  it("Edit Trailer cannot bypass load_status or is_local", () => {
    const source = read("src/app/dashboard/edit-trailer/page.tsx");
    expect(source).toContain("Use Change Load Status");
    expect(source).toContain("Use Change to Local / Local Trailers Return to Main");
    expect(source).not.toContain("load_status: formValues.loadStatus");
    expect(source).not.toContain("is_local: targetIsLocal");
    expect(source).not.toContain("is_local: formValues.isLocal");
    expect(source).not.toContain("<option value=\"Empty\">Empty</option>");
    expect(source).not.toContain("handleChange(\"isLocal\", true)");
  });

  it("keeps Load Trailer dedicated writes and routes Stock Check Empty↔Loaded through the protected correction", () => {
    const loadTrailer = read("src/app/dashboard/load-trailer/page.tsx");
    const stockCheck = read("src/app/dashboard/compound/stock-check/page.tsx");
    const localTrailers = read("src/app/dashboard/local-trailers/page.tsx");
    expect(loadTrailer).toContain("load_status: \"Loaded\"");
    expect(loadTrailer).toContain("customer: customer.trim()");
    expect(stockCheck).toContain("correct_stock_check_trailer_load_status");
    expect(stockCheck).not.toContain("change_stock_check_trailer_load_status");
    expect(localTrailers).toContain("returnLocalTrailerToMainList");
  });
});
