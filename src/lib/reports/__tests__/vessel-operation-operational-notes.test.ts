import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { VESSEL_OPERATION_NOTES_AI_RULES } from "@/lib/reports/vessel-operation-ai-notes";
import { buildDeterministicVesselOperationAiReportDraft } from "@/lib/reports/vessel-operation-ai-report-shared";
import { buildVesselOperationCanonicalReport } from "@/lib/reports/vessel-operation-canonical-report";
import type { VesselOperationalReportData } from "@/lib/reports/types";

vi.mock("server-only", () => ({}));

const completeChatMock = vi.fn();

vi.mock("@/lib/ai/openai-client", () => ({
  completeChat: (...args: unknown[]) => completeChatMock(...args),
}));

import { generateVesselOperationAiSections } from "@/lib/reports/vessel-operation-ai-report";

const primaryPromptSource = readFileSync(
  path.resolve(process.cwd(), "src/lib/reports/vessel-operation-ai-report.ts"),
  "utf8",
);
const narrativePromptSource = readFileSync(
  path.resolve(process.cwd(), "src/lib/reports/generate-ai-report-narrative.ts"),
  "utf8",
);
const aiReportRouteSource = readFileSync(
  path.resolve(process.cwd(), "src/app/api/vessel-operations/[id]/ai-report/route.ts"),
  "utf8",
);
const sendRouteSource = readFileSync(
  path.resolve(process.cwd(), "src/app/api/vessel-operations/[id]/ai-report/send/route.ts"),
  "utf8",
);

const makeReportData = (overrides: Partial<VesselOperationalReportData["operation"]> = {}): VesselOperationalReportData => ({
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
    ...overrides,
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
    damagedTrailers: 1,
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
    damageIncidencePercent: 100,
    compoundOccupancyImpactPercent: null,
    exportTurnaroundHours: null,
  },
  trailers: [
    {
      id: "22222222-2222-4222-8222-222222222222",
      trailerNumber: "PRO817",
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
      damageStatus: "damaged",
      overallCondition: "attention_required",
      hasDamage: true,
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
      damageDetails: {
        category: "Scratch",
        damageLocation: "Rear",
        severity: "Low",
        description: "Minor scratch",
      },
      photos: [],
    },
  ],
  damages: [
    {
      id: "damage-1",
      trailerId: "22222222-2222-4222-8222-222222222222",
      trailerNumber: "PRO817",
      category: "Scratch",
      damageLocation: "Rear",
      severity: "Low",
      description: "Minor scratch",
      immediateAction: null,
      inspectedBy: null,
      recordedAt: "2026-07-25T08:45:00.000Z",
      photos: [],
    },
  ],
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

const validAiContent = {
  operationOverview: "Operation completed at Dover.",
  keyStatistics: "One trailer was expected and arrived.",
  priorityHandling: "No priority trailers were listed.",
  inspectionSummary: "PRO817 was inspected.",
  temperatureCompliance: "No temperature expectation was defined.",
  damageSummary: "No damage was recorded for this vessel operation.",
  operationalIssues: "All expected trailers have been accounted for and no inspection items remain outstanding.",
  alertsGenerated: "No operational alerts were generated.",
  exportActivity: "No export allocations were affected.",
  overallPerformance: "The operation completed as planned.",
  recommendations: "Continue the current inspection process.",
};

describe("Vessel operational notes for AI report", () => {
  beforeEach(() => {
    completeChatMock.mockReset();
  });

  it("keeps blank notes out of the fallback and leaves canonical notes blank", () => {
    const blank = makeReportData({ notes: null });
    const whitespace = makeReportData({ notes: "   " });

    expect(buildVesselOperationCanonicalReport(blank).operation.notes).toBeNull();
    expect(buildVesselOperationCanonicalReport(whitespace).operation.notes).toBe("   ");

    const blankDraft = buildDeterministicVesselOperationAiReportDraft(blank);
    const whitespaceDraft = buildDeterministicVesselOperationAiReportDraft(whitespace);

    expect(blankDraft.body).not.toContain("Operational Notes");
    expect(whitespaceDraft.body).not.toContain("Operational Notes");
    expect(blankDraft.body).toContain("Operation Overview");
    expect(blankDraft.generationMode).toBe("template");
  });

  it("puts a simple operator note in the canonical payload and AI user prompt", async () => {
    const note = "PRO817 off - stevedore says not working";
    const data = makeReportData({ notes: note });
    const canonical = buildVesselOperationCanonicalReport(data);

    expect(canonical.operation.notes).toBe(note);
    expect(canonical.operation.notes).toContain("PRO817");

    completeChatMock.mockResolvedValue({
      content: JSON.stringify(validAiContent),
      model: "gpt-4o-mini",
      feature: "vessel_summary",
    });

    await generateVesselOperationAiSections(data);

    expect(completeChatMock).toHaveBeenCalledTimes(1);
    const call = completeChatMock.mock.calls[0]?.[0] as { system?: string; user?: string };
    expect(call.system).toContain(VESSEL_OPERATION_NOTES_AI_RULES);
    expect(call.system).toContain("Do not invent times, causes, blame, responsibility, duration, actions taken");
    expect(call.user).toContain(note);
    expect(call.user).toContain("PRO817");
    expect(JSON.parse(call.user as string).operationFacts.operation.notes).toBe(note);
  });

  it("preserves an explicit operator time and forbids inventing other times", async () => {
    const note = "1st trailer 04:25";
    const data = makeReportData({ notes: note });

    completeChatMock.mockResolvedValue({
      content: JSON.stringify(validAiContent),
      model: "gpt-4o-mini",
      feature: "vessel_summary",
    });

    await generateVesselOperationAiSections(data);

    const call = completeChatMock.mock.calls[0]?.[0] as { system?: string; user?: string };
    expect(call.user).toContain("04:25");
    expect(call.system).toContain("preserve any explicit times exactly, including values such as 04:25");
    expect(call.system).toContain("Do not invent times");
    expect(JSON.parse(call.user as string).operationFacts.operation.notes).toBe(note);
  });

  it("includes recorded dischargedAt and keeps missing discharge times null", () => {
    const withTime = makeReportData();
    withTime.trailers[0].dischargedAt = "2026-07-25T04:25:00.000Z";
    const withoutTime = makeReportData();

    expect(buildVesselOperationCanonicalReport(withTime).trailers[0].dischargedAt).toBe("2026-07-25T04:25:00.000Z");
    expect(buildVesselOperationCanonicalReport(withoutTime).trailers[0].dischargedAt).toBeNull();
    expect(buildVesselOperationCanonicalReport(withTime).trailers[0].arrivedAt).toBe("2026-07-25T08:10:00.000Z");
    expect(buildVesselOperationCanonicalReport(withTime).operation.expectedArrivalAt).toBe("2026-07-25T08:00:00.000Z");
  });

  it("includes non-empty notes once in the deterministic fallback overview", () => {
    const data = makeReportData({ notes: "PRO817 off - stevedore says not working" });
    const draft = buildDeterministicVesselOperationAiReportDraft(data);

    expect(draft.body).toContain("Operational Notes");
    expect(draft.body).toContain("PRO817 off - stevedore says not working");
    expect(draft.body.split("Operational Notes").length - 1).toBe(1);
  });

  it("keeps generate/save_draft/finalize/send contracts free of a required notes field", () => {
    expect(aiReportRouteSource).toContain('action: z.enum(["generate", "save_draft", "finalize"]).default("generate")');
    expect(aiReportRouteSource).not.toContain("operationalNotes");
    expect(aiReportRouteSource).not.toContain("notes: z.");
    expect(sendRouteSource).toContain("reportId: z.string().uuid()");
    expect(sendRouteSource).not.toContain("operationalNotes");
    expect(primaryPromptSource).toContain("VESSEL_OPERATION_NOTES_AI_RULES");
    expect(narrativePromptSource).toContain("VESSEL_OPERATION_NOTES_AI_RULES");
  });
});
