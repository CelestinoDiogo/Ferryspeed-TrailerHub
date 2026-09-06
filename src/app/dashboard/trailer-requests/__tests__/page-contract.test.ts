import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const pageSource = readFileSync(
  path.resolve(process.cwd(), "src/app/dashboard/trailer-requests/page.tsx"),
  "utf8",
);
const createRoute = readFileSync(
  path.resolve(process.cwd(), "src/app/api/trailer-requests/route.ts"),
  "utf8",
);
const allocateRoute = readFileSync(
  path.resolve(process.cwd(), "src/app/api/trailer-requests/allocate/route.ts"),
  "utf8",
);
const unassignRoute = readFileSync(
  path.resolve(process.cwd(), "src/app/api/trailer-requests/unassign/route.ts"),
  "utf8",
);
const cancelRoute = readFileSync(
  path.resolve(process.cwd(), "src/app/api/trailer-requests/cancel/route.ts"),
  "utf8",
);
const sidebarSource = readFileSync(
  path.resolve(process.cwd(), "src/components/layout/sidebar.tsx"),
  "utf8",
);
const driverMobileSource = readFileSync(
  path.resolve(process.cwd(), "src/app/dashboard/driver/page.tsx"),
  "utf8",
);

describe("Trailer Request desktop board", () => {
  it("exposes the approved V1 fields and weekly board, without Haulier or Temperature", () => {
    expect(pageSource).toContain("New Trailer Request");
    expect(pageSource).toContain("Customer");
    expect(pageSource).toContain("Quantity");
    expect(pageSource).toContain("Collection Date");
    expect(pageSource).toContain("Collection Address");
    expect(pageSource).toContain("Load Type");
    expect(pageSource).toContain("Requested Trailer Type");
    expect(pageSource).toContain("Priority");
    expect(pageSource).toContain("Booking / Reference");
    expect(pageSource).toContain("Expected Return");
    expect(pageSource).toContain("Notes");
    expect(pageSource).not.toContain("Haulier");
    expect(pageSource).not.toContain("Temperature");
    expect(pageSource).not.toContain("Escort");
    expect(pageSource).toContain("Requested");
    expect(pageSource).toContain("Allocated");
    expect(pageSource).toContain("Outstanding");
    expect(pageSource).toContain("Available Trailers");
    expect(pageSource).toContain("Previous week");
    expect(pageSource).toContain("weekCommencing");
  });

  it("uses native HTML5 drag/drop onto outstanding lines and calls the atomic allocate API", () => {
    expect(pageSource).toContain("draggable={!busyLineId}");
    expect(pageSource).toContain("onDragStart");
    expect(pageSource).toContain("onDrop");
    expect(pageSource).toContain("Drop an available trailer here");
    expect(pageSource).toContain("/api/trailer-requests/allocate");
    expect(pageSource).toContain("isTrailerShownOnTrailerRequestAvailableBoard");
    expect(pageSource).toContain("buildActiveFormalWaitingTrailerIds");
    expect(pageSource).toContain("compound_waiting_list");
    expect(pageSource).toContain("formatTrailerRequestBoardPosition");
    expect(pageSource).toContain("buildActiveDeliveryStatusByTrailerId");
    expect(pageSource).not.toContain("No bay");
    expect(pageSource).not.toContain("@dnd-kit");
    expect(pageSource).not.toContain("from(\"export_allocations\").insert");
  });

  it("links allocated requests to Export Operations and keeps Unassign/Cancel on the board", () => {
    expect(pageSource).toContain("/dashboard/export-operations/");
    expect(pageSource).toContain("Open Export");
    expect(pageSource).toContain("/api/trailer-requests/unassign");
    expect(pageSource).toContain("/api/trailer-requests/cancel");
    expect(pageSource).not.toContain("Confirm Delivered Empty");
    expect(pageSource).not.toContain("Mark Waiting Loading");
  });
});

describe("Trailer Request APIs and navigation", () => {
  it("uses the existing export_operations permission model", () => {
    expect(createRoute).toContain('"export_operations"');
    expect(createRoute).toContain('"create"');
    expect(createRoute).toContain("createTrailerRequestLines");
    expect(allocateRoute).toContain('"export_operations"');
    expect(allocateRoute).toContain('"edit"');
    expect(allocateRoute).toContain("allocateTrailerRequestLine");
    expect(unassignRoute).toContain("unassignTrailerRequestLine");
    expect(unassignRoute).toContain('"export_operations"');
    expect(cancelRoute).toContain("cancelTrailerRequestLine");
    expect(cancelRoute).toContain('"export_operations"');
  });

  it("adds Trailer Requests next to Export Operations and keeps it off Driver Mobile", () => {
    expect(sidebarSource).toContain('label: "Trailer Requests"');
    expect(sidebarSource).toContain('href: "/dashboard/trailer-requests"');
    expect(sidebarSource).toContain('moduleKey: "export_operations"');
    expect(driverMobileSource).not.toContain("trailer-requests");
    expect(driverMobileSource).not.toContain("Trailer Requests");
  });
});
