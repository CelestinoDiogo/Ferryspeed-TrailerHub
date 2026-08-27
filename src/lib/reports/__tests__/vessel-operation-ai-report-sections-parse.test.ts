import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { VesselOperationalReportData, VesselOperationAiReportSections } from "@/lib/reports/types";
import { buildDeterministicVesselOperationAiReportSections } from "@/lib/reports/vessel-operation-ai-report-shared";
import {
  parseVesselAiJsonContent,
  resolveVesselOperationAiSections,
  vesselAiSectionsSchema,
  VesselAiSectionsParseError,
} from "@/lib/reports/vessel-operation-ai-report-sections-parse";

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

const validAiStrings = (): VesselOperationAiReportSections => ({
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
});

describe("vessel AI section parsing", () => {
  const deterministic = buildDeterministicVesselOperationAiReportSections(reportData);

  it("accepts the strict all-string OpenAI shape", () => {
    const payload = validAiStrings();
    expect(vesselAiSectionsSchema.parse(payload)).toEqual(payload);

    const resolved = resolveVesselOperationAiSections(payload, deterministic);
    expect(resolved.replacedKeys).toEqual([]);
    expect(resolved.sections.recommendations).toBe("Continue the current inspection process.");
  });

  it("reproduces the production Zod mismatch when recommendations is an array", () => {
    const productionShape = {
      ...validAiStrings(),
      recommendations: ["Continue inspections.", "Keep temperature records complete."],
    };

    const direct = vesselAiSectionsSchema.safeParse(productionShape);
    expect(direct.success).toBe(false);
    if (!direct.success) {
      const paths = direct.error.issues.map((issue) => issue.path.join("."));
      expect(paths).toContain("recommendations");
    }
  });

  it("normalises the production array recommendations shape without inventing facts", () => {
    const productionShape = {
      ...validAiStrings(),
      recommendations: ["Continue inspections.", "Keep temperature records complete."],
    };

    const resolved = resolveVesselOperationAiSections(productionShape, deterministic);
    expect(resolved.replacedKeys).toEqual([]);
    expect(resolved.sections.recommendations).toBe("Continue inspections.\nKeep temperature records complete.");
    expect(resolved.sections.inspectionSummary).toContain("PRO810");
    expect(resolved.sections.operationOverview).not.toContain("invented");
  });

  it("fills only unusable subsections from deterministic data", () => {
    const payload = {
      ...validAiStrings(),
      alertsGenerated: "",
      exportActivity: null,
    };

    const resolved = resolveVesselOperationAiSections(payload, deterministic);
    expect(resolved.replacedKeys).toEqual(["alertsGenerated", "exportActivity"]);
    expect(resolved.sections.alertsGenerated).toBe(deterministic.alertsGenerated);
    expect(resolved.sections.exportActivity).toBe(deterministic.exportActivity);
    expect(resolved.sections.operationOverview).toBe("Operation completed at Dover.");
    expect(resolved.sections.alertsGenerated.length).toBeGreaterThan(0);
  });

  it("unwraps a nested sections object and strips a JSON code fence", () => {
    const wrapped = `\`\`\`json\n${JSON.stringify({ sections: validAiStrings() })}\n\`\`\``;
    const parsed = parseVesselAiJsonContent(wrapped);
    const resolved = resolveVesselOperationAiSections(parsed, deterministic);
    expect(resolved.replacedKeys).toEqual([]);
    expect(resolved.sections.keyStatistics).toBe("One trailer was expected and arrived.");
  });

  it("rejects untrusted objects that contain no usable sections", () => {
    expect(() => resolveVesselOperationAiSections({ unrelated: true, count: 3 }, deterministic)).toThrow(
      VesselAiSectionsParseError,
    );
    expect(() => resolveVesselOperationAiSections([], deterministic)).toThrow(VesselAiSectionsParseError);
    expect(() => parseVesselAiJsonContent("not-json")).toThrow(VesselAiSectionsParseError);
  });

  it("does not silently accept arbitrary objects as a complete AI report", () => {
    const parsed = vesselAiSectionsSchema.safeParse({ hello: "world" });
    expect(parsed.success).toBe(false);
    expect(parsed.success ? null : parsed.error).toBeInstanceOf(z.ZodError);
  });
});
