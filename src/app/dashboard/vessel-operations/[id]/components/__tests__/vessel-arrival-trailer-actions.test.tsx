// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { join } from "node:path";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VesselArrivalTrailerActions } from "@/app/dashboard/vessel-operations/[id]/components/vessel-arrival-trailer-actions";

const arrivalsPage = readFileSync(join(process.cwd(), "src/app/dashboard/vessel-operations/[id]/arrivals/page.tsx"), "utf8");
const boatCheckPage = readFileSync(join(process.cwd(), "src/app/dashboard/vessel-operations/[id]/boat-check/[vesselTrailerId]/page.tsx"), "utf8");
const desktopList = readFileSync(join(process.cwd(), "src/app/dashboard/vessel-operations/[id]/components/vessel-trailer-list.tsx"), "utf8");

const inspectionHref =
  "/dashboard/vessel-operations/op-1/boat-check/vt-1?returnTo=%2Fdashboard%2Fvessel-operations%2Fop-1%2Farrivals%3Fstatus%3Darrived";

const renderActions = (overrides: Partial<Parameters<typeof VesselArrivalTrailerActions>[0]> = {}) => {
  render(
    <VesselArrivalTrailerActions
      actioningTrailerId={null}
      assignedPosition={null}
      canConfirmReception={false}
      canMarkArrived={false}
      canStartInspection={false}
      canUndoArrived={false}
      canViewInspection={false}
      inspectionHref={inspectionHref}
      isReceived={false}
      trailerId="vt-1"
      onConfirmReception={vi.fn()}
      onMarkArrived={vi.fn()}
      onOpenHistory={vi.fn()}
      onUndoArrived={vi.fn()}
      {...overrides}
    />,
  );
};

afterEach(() => cleanup());

describe("VesselArrivalTrailerActions", () => {
  it("shows Mark Arrived as the direct action before discharge", () => {
    renderActions({ canMarkArrived: true });

    expect(screen.getByRole("button", { name: "Mark Arrived" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Checks" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Inspection" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirm Reception" })).not.toBeInTheDocument();
    expect(screen.getByText("More Actions")).toBeInTheDocument();
  });

  it("shows Confirm Reception and Checks together for arrived trailers with reception pending", () => {
    renderActions({
      canConfirmReception: true,
      canStartInspection: true,
      canUndoArrived: true,
    });

    const checks = screen.getByRole("link", { name: "Checks" });
    expect(checks).toHaveAttribute("href", inspectionHref);
    expect(screen.getByRole("button", { name: "Confirm Reception" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark Arrived" })).not.toBeInTheDocument();

    const moreActions = screen.getByText("More Actions").closest("details");
    expect(moreActions).toBeTruthy();
    expect(moreActions).not.toContainElement(checks);
    expect(moreActions?.querySelector('a[href*="boat-check"]')).toBeNull();
  });

  it("keeps Checks as a direct action after reception when inspection is still pending", () => {
    renderActions({
      canStartInspection: true,
      isReceived: true,
      assignedPosition: "P12",
    });

    const checks = screen.getByRole("link", { name: "Checks" });
    expect(checks).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirm Reception" })).not.toBeInTheDocument();
    expect(screen.getByText("Received")).toBeInTheDocument();

    const moreActions = screen.getByText("More Actions").closest("details");
    expect(moreActions).not.toContainElement(checks);
  });

  it("does not hide Checks behind More Actions", () => {
    renderActions({
      canConfirmReception: true,
      canStartInspection: true,
    });

    const checks = screen.getByRole("link", { name: "Checks" });
    const moreActions = screen.getByText("More Actions").closest("details");

    expect(checks).toBeVisible();
    expect(moreActions).not.toContainElement(checks);
    expect(screen.queryByRole("link", { name: "Start Inspection" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "View Inspection" })).not.toBeInTheDocument();
  });

  it("keeps completed inspections as a secondary View Inspection action", () => {
    renderActions({
      canViewInspection: true,
      isReceived: true,
      assignedPosition: "P04",
    });

    const viewInspection = screen.getByRole("link", { name: "View Inspection" });
    const moreActions = screen.getByText("More Actions").closest("details");

    expect(screen.queryByRole("link", { name: "Checks" })).not.toBeInTheDocument();
    expect(moreActions).toContainElement(viewInspection);
  });

  it("deep-links Checks to the selected vessel_operation_trailers.id and returns to arrivals", () => {
    renderActions({ canStartInspection: true });

    expect(screen.getByRole("link", { name: "Checks" })).toHaveAttribute(
      "href",
      "/dashboard/vessel-operations/op-1/boat-check/vt-1?returnTo=%2Fdashboard%2Fvessel-operations%2Fop-1%2Farrivals%3Fstatus%3Darrived",
    );
  });

  it("reuses the existing boat-check inspection route and returns to the same arrivals list", () => {
    expect(arrivalsPage).toContain("VesselArrivalTrailerActions");
    expect(arrivalsPage).toContain("canStartVesselTrailerInspection");
    expect(arrivalsPage).toContain("/boat-check/${trailer.id}?returnTo=");
    expect(arrivalsPage).toContain("`/dashboard/vessel-operations/${operationId}/arrivals`");
    expect(arrivalsPage).toContain("buildArrivalListSearchParams");
    expect(arrivalsPage).toContain("/boat-check/${trailer.id}?returnTo=");
    expect(arrivalsPage).not.toContain("/boat-check/${trailer.trailer_number}");
    expect(arrivalsPage).not.toContain(") : canConfirmReception ?");
    expect(arrivalsPage).not.toContain("canOpenInspection");

    expect(boatCheckPage).toContain("router.replace(appendDamageEmailNotice(returnTo, emailStatus))");
    expect(boatCheckPage).toContain('href={returnTo}');
    expect(boatCheckPage).toContain("getVesselInspectionNavigationTrailers");
    expect(boatCheckPage).toContain(".eq(\"vessel_operation_id\", operationId)");

    expect(desktopList).toContain("Trailer Check");
    expect(desktopList).toContain("canStartVesselTrailerInspection");
    expect(desktopList).toContain("Open Workspace");
    expect(desktopList).toContain("/boat-check/${trailer.id}?returnTo=");
    expect(desktopList).toContain("/boat-check/${panelTrailer.id}?returnTo=");
  });

  it("keeps desktop Arrivals gated on confirmed list_status without changing discharge semantics", () => {
    expect(arrivalsPage).toContain('(operation.list_status ?? "draft") !== "confirmed"');
    expect(arrivalsPage).toContain('(operation.list_status ?? "draft") === "confirmed"');
    expect(arrivalsPage).toContain("List must be confirmed before arrivals.");
    expect(arrivalsPage).toContain("markVesselTrailerDischarged");
    expect(arrivalsPage).toContain("discharged_at: dischargedAt");
    expect(arrivalsPage).not.toContain("isVesselListConfirmed");
  });
});
