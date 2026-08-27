// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { join } from "node:path";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AI_GENERATE_UNAVAILABLE_WARNING } from "@/lib/reports/vessel-operation-ai-report-generate-fallback";
import { buildDeterministicVesselOperationAiReportDraft } from "@/lib/reports/vessel-operation-ai-report-shared";
import type { VesselOperationalReportData } from "@/lib/reports/types";

const mockLoadReport = vi.fn();

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "11111111-1111-4111-8111-111111111111" }),
}));

vi.mock("@/lib/reports/report-data", () => ({
  loadVesselOperationSummaryAndPrintReportData: (...args: unknown[]) => mockLoadReport(...args),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({
        data: { session: { access_token: "test-token" } },
        error: null,
      })),
    },
  },
}));

import VesselSummaryPage from "@/app/dashboard/vessel-operations/[id]/summary/page";

const summarySource = readFileSync(
  join(process.cwd(), "src/app/dashboard/vessel-operations/[id]/summary/page.tsx"),
  "utf8",
);

const makeCompletedReport = (): VesselOperationalReportData => ({
  operation: {
    id: "11111111-1111-4111-8111-111111111111",
    vesselName: "MV Test Vessel",
    voyageReference: "VY-123",
    expectedArrivalAt: "2026-07-25T08:00:00.000Z",
    actualArrivalAt: "2026-07-25T08:12:00.000Z",
    operationStartedAt: "2026-07-25T07:30:00.000Z",
    operationCompletedAt: "2026-07-25T10:00:00.000Z",
    confirmedAt: "2026-07-25T07:45:00.000Z",
    completedAt: "2026-07-25T10:00:00.000Z",
    operator: "Operator One",
    port: "Dover",
    berth: "Berth 4",
    status: "completed",
    listStatus: "confirmed",
    listConfirmedAt: "2026-07-25T07:45:00.000Z",
    listConfirmedBy: "Operator One",
    notes: null,
  },
  statistics: {
    totalTrailers: 1,
    expectedTrailers: 1,
    additionalTrailers: 0,
    arrivedTrailers: 1,
    finalDischargedTrailers: 1,
    pendingTrailers: 0,
    notDischargedTrailers: 0,
    cancelledTrailers: 0,
    noShowTrailers: 0,
    priorityTrailers: 0,
    inspectedTrailers: 1,
    pendingInspections: 0,
    damagedTrailers: 0,
    temperatureAlertTrailers: 0,
    temperatureChecks: 0,
    temperatureExceptions: 0,
    completionPercentage: 100,
  },
  performance: {
    averageInspectionTimeMinutes: 10,
    arrivalCompletionPercent: 100,
    priorityCompletionPercent: 100,
    temperatureCompliancePercent: null,
    photosCapturedPercent: 100,
    damageIncidencePercent: 0,
    compoundOccupancyImpactPercent: 100,
    exportTurnaroundHours: null,
  },
  trailers: [
    {
      id: "22222222-2222-4222-8222-222222222222",
      trailerNumber: "PRO810",
      customer: "Acme Foods",
      bookingReference: "BKG-1",
      loadStatus: "Loaded",
      priority: "normal",
      ownershipType: "company",
      arrivalStatus: "Arrived",
      arrivalStatusRaw: "arrived",
      arrivedAt: "2026-07-25T08:10:00.000Z",
      arrivalTime: "2026-07-25T08:10:00.000Z",
      dischargedAt: "2026-07-25T08:05:00.000Z",
      inspectionStatus: "inspected",
      inspectionCompletedAt: "2026-07-25T09:00:00.000Z",
      receptionStatus: "Received in Compound",
      compoundPosition: "P01",
      damageStatus: "clear",
      overallCondition: "good",
      hasDamage: false,
      hasTemperatureAlert: false,
      temperatureResult: "not_assessed",
      expectedFrontTemperature: null,
      expectedRearTemperature: null,
      frontTemperature: null,
      rearTemperature: null,
      temperatureUnit: "C",
      operationalStatus: "inspected",
      notes: null,
      boatCheckNotes: null,
      receptionNotes: null,
      damageDetails: null,
      photos: [],
    },
  ],
  damages: [],
  photos: [],
  temperatures: [],
  exceptions: [],
  operationalAlerts: [],
  exportActivity: {
    allocationsAffected: 0,
    waitingLoading: 0,
    waitingCollection: 0,
    overdue: 0,
    completed: 0,
    averageTurnaroundHours: null,
    sampleAllocations: [],
  },
  timelineSummary: {
    totalEvents: 0,
    firstEventAt: null,
    lastEventAt: null,
    topEventTypes: [],
  },
  timeline: [],
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("Generate AI Report client fallback", () => {
  beforeEach(() => {
    mockLoadReport.mockResolvedValue(makeCompletedReport());
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("keeps the generate catch path wired to the local deterministic fallback", () => {
    expect(summarySource).toContain("resolveFailedGenerateAiReportClientState");
    expect(summarySource).toContain("setIsAiReportPreviewOpen(true)");
    expect(summarySource).toContain("AI_GENERATE_UNAVAILABLE_WARNING");
    expect(summarySource).not.toContain("handleAiReportError(generateErr, \"Unable to generate AI report.\")");
  });

  it("shows a deterministic report preview and warning when Generate POST fails", async () => {
    const report = makeCompletedReport();
    const loadedDraft = buildDeterministicVesselOperationAiReportDraft(report);

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("/reports")) {
          return new Response(JSON.stringify({ reportLibrary: [], comparisonLibrary: [] }), { status: 200 });
        }

        if ((init?.method ?? "GET") === "POST") {
          return new Response(JSON.stringify({ error: "Unable to generate AI report." }), { status: 500 });
        }

        return new Response(
          JSON.stringify({
            report: null,
            reportData: report,
            reportDraft: loadedDraft,
            draftHistory: [],
            emailProviderConfigured: false,
            usedFallback: true,
            message: null,
          }),
          { status: 200 },
        );
      }),
    );

    render(<VesselSummaryPage />);

    const generateButton = await screen.findByRole("button", { name: "Generate AI Report" });
    await userEvent.click(generateButton);

    await waitFor(() => {
      expect(screen.getAllByText(AI_GENERATE_UNAVAILABLE_WARNING).length).toBeGreaterThan(0);
    });

    expect(screen.getByRole("heading", { name: "Preview Report" })).toBeInTheDocument();
    expect(screen.getByText("Template-generated")).toBeInTheDocument();
    expect(screen.getByDisplayValue(/Vessel Operations Report - MV Test Vessel/)).toBeInTheDocument();
    expect(screen.queryByText("Unable to generate AI report.")).not.toBeInTheDocument();
  });
});
