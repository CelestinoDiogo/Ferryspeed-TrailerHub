import { describe, expect, it } from "vitest";
import {
  AI_GENERATE_UNAVAILABLE_WARNING,
  combineGenerateWarnings,
  REPORT_HISTORY_UNAVAILABLE_WARNING,
  resolveFailedGenerateAiReportClientState,
} from "@/lib/reports/vessel-operation-ai-report-generate-fallback";
import type { VesselOperationalReportData } from "@/lib/reports/types";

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

describe("generate AI report fallback helpers", () => {
  it("builds a usable deterministic draft when generate fails on the client", () => {
    const fallback = resolveFailedGenerateAiReportClientState(reportData);

    expect(fallback.notice).toBe(AI_GENERATE_UNAVAILABLE_WARNING);
    expect(fallback.draftHistory).toEqual([]);
    expect(fallback.reportDraft.usedFallback).toBe(true);
    expect(fallback.reportDraft.generationMode).toBe("template");
    expect(fallback.reportDraft.body).toContain("MV Test Vessel");
    expect(fallback.notice).not.toBe("Unable to generate AI report.");
  });

  it("joins non-fatal warnings without inventing facts", () => {
    expect(combineGenerateWarnings([AI_GENERATE_UNAVAILABLE_WARNING, REPORT_HISTORY_UNAVAILABLE_WARNING])).toBe(
      `${AI_GENERATE_UNAVAILABLE_WARNING} ${REPORT_HISTORY_UNAVAILABLE_WARNING}`,
    );
  });
});
