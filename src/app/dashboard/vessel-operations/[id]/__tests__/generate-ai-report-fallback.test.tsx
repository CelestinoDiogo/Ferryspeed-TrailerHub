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
import { SESSION_EXPIRED_MESSAGE } from "@/lib/voice/session";

const mockLoadReport = vi.fn();

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "11111111-1111-4111-8111-111111111111" }),
}));

vi.mock("@/lib/reports/report-data", () => ({
  loadVesselOperationSummaryAndPrintReportData: (...args: unknown[]) => mockLoadReport(...args),
}));

const { getSessionTokenMock } = vi.hoisted(() => ({
  getSessionTokenMock: vi.fn(async () => "test-token"),
}));

vi.mock("@/lib/voice/session", () => ({
  getSessionToken: () => getSessionTokenMock(),
  SESSION_EXPIRED_MESSAGE: "Your session has expired. Please sign in again.",
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({
        data: { session: { access_token: "stale-unused-token" } },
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
    getSessionTokenMock.mockResolvedValue("test-token");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("keeps the generate catch path wired to the local deterministic fallback", () => {
    expect(summarySource).toContain("resolveFailedGenerateAiReportClientState");
    expect(summarySource).toContain("setIsAiReportPreviewOpen(true)");
    expect(summarySource).toContain("AI_GENERATE_UNAVAILABLE_WARNING");
    expect(summarySource).not.toContain("handleAiReportError(generateErr, \"Unable to generate AI report.\")");
  });

  it("reuses the shared getSessionToken helper for every AI report fetch", () => {
    expect(summarySource).toContain("getSessionToken");
    expect(summarySource).toContain("resolveAiReportAccessToken");
    expect(summarySource).toContain('from "@/lib/voice/session"');
    expect(summarySource).not.toContain("supabase.auth.getSession()");
    expect(summarySource).not.toContain("AI_SESSION_RETRY_DELAY_MS");
  });

  it("sends Bearer authentication on Generate POST when a session token is available", async () => {
    const report = makeCompletedReport();
    const loadedDraft = buildDeterministicVesselOperationAiReportDraft(report);
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/reports")) {
        return new Response(JSON.stringify({ reportLibrary: [], comparisonLibrary: [] }), { status: 200 });
      }

      if ((init?.method ?? "GET") === "POST") {
        return new Response(
          JSON.stringify({
            report: null,
            reportData: report,
            reportDraft: { ...loadedDraft, generationMode: "ai", usedFallback: false },
            draftHistory: [],
            emailProviderConfigured: false,
            usedFallback: false,
            message: "AI report generated successfully.",
          }),
          { status: 200 },
        );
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
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<VesselSummaryPage />);

    const generateButton = await screen.findByRole("button", { name: "Generate AI Report" });
    await userEvent.click(generateButton);

    await waitFor(() => {
      const generateCalls = fetchMock.mock.calls.filter((call) => {
        return String(call[0]).includes("/ai-report") && call[1]?.method === "POST";
      });
      expect(generateCalls.length).toBeGreaterThan(0);
      expect(generateCalls[0]?.[1]?.headers).toMatchObject({
        Authorization: "Bearer test-token",
      });
    });

    expect(getSessionTokenMock).toHaveBeenCalled();
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain("stale-unused-token");
  });

  it("handles a missing session without sending an unauthenticated AI report request", async () => {
    getSessionTokenMock.mockRejectedValue(new Error(SESSION_EXPIRED_MESSAGE));
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
      return new Response(JSON.stringify({ error: "should not be called" }), { status: 500 });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<VesselSummaryPage />);

    const generateButton = await screen.findByRole("button", { name: "Generate AI Report" });
    await userEvent.click(generateButton);

    await waitFor(() => {
      expect(screen.getAllByText(SESSION_EXPIRED_MESSAGE).length).toBeGreaterThan(0);
    });

    const aiReportCalls = fetchMock.mock.calls.filter((call) => String(call[0]).includes("/ai-report"));
    expect(aiReportCalls).toEqual([]);
    expect(screen.queryByText(/Auth session missing/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Invalid authentication token/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Preview Report" })).not.toBeInTheDocument();
  });

  it("reaches the AI report API with a valid session on GET load and Generate POST", async () => {
    const report = makeCompletedReport();
    const loadedDraft = buildDeterministicVesselOperationAiReportDraft(report);
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/reports") && !url.includes("/ai-report")) {
        return new Response(JSON.stringify({ reportLibrary: [], comparisonLibrary: [] }), { status: 200 });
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
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<VesselSummaryPage />);
    const generateButton = await screen.findByRole("button", { name: "Generate AI Report" });
    await userEvent.click(generateButton);

    await waitFor(() => {
      const aiCalls = fetchMock.mock.calls.filter((call) => String(call[0]).includes("/ai-report"));
      expect(aiCalls.length).toBeGreaterThanOrEqual(2);
      for (const call of aiCalls) {
        expect(call[1]?.headers).toMatchObject({
          Authorization: "Bearer test-token",
        });
      }
    });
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
