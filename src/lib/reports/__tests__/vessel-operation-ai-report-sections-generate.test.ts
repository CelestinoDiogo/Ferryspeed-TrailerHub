import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VesselOperationalReportData } from "@/lib/reports/types";

vi.mock("server-only", () => ({}));

const completeChatMock = vi.fn();

vi.mock("@/lib/ai/openai-client", () => ({
  completeChat: (...args: unknown[]) => completeChatMock(...args),
}));

import { generateVesselOperationAiSections } from "@/lib/reports/vessel-operation-ai-report";
import { VesselAiSectionsParseError } from "@/lib/reports/vessel-operation-ai-report-sections-parse";

const reportData = {
  operation: {
    id: "11111111-1111-4111-8111-111111111111",
    vesselName: "MV Test Vessel",
    voyageReference: "VY-123",
    expectedArrivalAt: null,
    actualArrivalAt: "2026-07-25T08:12:00.000Z",
    operationStartedAt: null,
    operationCompletedAt: "2026-07-25T10:00:00.000Z",
    confirmedAt: null,
    completedAt: "2026-07-25T10:00:00.000Z",
    operator: null,
    port: "Dover",
    berth: null,
    status: "completed",
    listStatus: "confirmed",
    listConfirmedAt: null,
    listConfirmedBy: null,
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
    averageInspectionTimeMinutes: null,
    arrivalCompletionPercent: 100,
    priorityCompletionPercent: 100,
    temperatureCompliancePercent: null,
    photosCapturedPercent: 0,
    damageIncidencePercent: 0,
    compoundOccupancyImpactPercent: null,
    exportTurnaroundHours: null,
  },
  trailers: [
    {
      id: "22222222-2222-4222-8222-222222222222",
      trailerNumber: "PRO810",
      customer: "Acme Foods",
      bookingReference: null,
      loadStatus: "Loaded",
      priority: "normal",
      ownershipType: "company",
      arrivalStatus: "Arrived",
      arrivalStatusRaw: "arrived",
      arrivedAt: "2026-07-25T08:10:00.000Z",
      arrivalTime: "2026-07-25T08:10:00.000Z",
      dischargedAt: null,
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
} as VesselOperationalReportData;

const validContent = {
  operationOverview: "Operation completed at Dover.",
  keyStatistics: "One trailer was expected and arrived.",
  priorityHandling: "No priority trailers were listed.",
  inspectionSummary: "PRO810 was inspected.",
  temperatureCompliance: "No temperature expectation was defined.",
  damageSummary: "No damage was recorded for this vessel operation.",
  operationalIssues: "All expected trailers have been accounted for and no inspection items remain outstanding.",
  alertsGenerated: "No operational alerts were generated.",
  exportActivity: "No export allocations were affected.",
  overallPerformance: "The operation completed as planned.",
  recommendations: "Continue the current inspection process.",
};

describe("generateVesselOperationAiSections parsing", () => {
  beforeEach(() => {
    completeChatMock.mockReset();
  });

  it("returns an AI report when OpenAI uses the production array recommendations shape", async () => {
    completeChatMock.mockResolvedValue({
      content: JSON.stringify({
        ...validContent,
        recommendations: ["Continue inspections.", "Keep records complete."],
      }),
      model: "gpt-4o-mini",
      feature: "vessel_summary",
    });

    const result = await generateVesselOperationAiSections(reportData);
    expect(result.model).toBe("gpt-4o-mini");
    expect(result.sections.recommendations).toBe("Continue inspections.\nKeep records complete.");
    expect(result.sections.inspectionSummary).toContain("PRO810");
  });

  it("throws a parse error so the route can use deterministic fallback for untrusted JSON", async () => {
    completeChatMock.mockResolvedValue({
      content: JSON.stringify({ hello: "world" }),
      model: "gpt-4o-mini",
      feature: "vessel_summary",
    });

    await expect(generateVesselOperationAiSections(reportData)).rejects.toBeInstanceOf(VesselAiSectionsParseError);
  });
});
