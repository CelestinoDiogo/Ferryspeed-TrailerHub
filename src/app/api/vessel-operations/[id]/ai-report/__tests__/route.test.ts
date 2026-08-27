import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VesselOperationAiReportDraft, VesselOperationAiReportHistoryItem, VesselOperationalReportData } from "@/lib/reports/types";
import {
  AI_GENERATE_UNAVAILABLE_WARNING,
  REPORT_HISTORY_UNAVAILABLE_WARNING,
} from "@/lib/reports/vessel-operation-ai-report-generate-fallback";
import { OpenAiClientError } from "@/lib/ai/openai-client";
import { VesselReportLifecycleError } from "@/lib/reports/vessel-operation-ai-report-store";

vi.mock("server-only", () => ({}));

const getRouteBearerTokenMock = vi.fn();
const createAuthenticatedRouteSupabaseClientMock = vi.fn();
const requireAuthenticatedRouteUserMock = vi.fn();
const requireReadableVesselOperationMock = vi.fn();
const getVesselOperationReportMock = vi.fn();
const generateVesselOperationAiSectionsMock = vi.fn();
const loadVesselReportHistoryMock = vi.fn();
const isEmailProviderConfiguredMock = vi.fn();
const buildDeterministicDraftMock = vi.fn();
const buildSubjectMock = vi.fn();
const buildBodyMock = vi.fn();

class SupabaseRouteAuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.status = status;
  }
}

class SupabaseRouteNotFoundError extends Error {
  status: number;
  constructor(message: string, status = 404) {
    super(message);
    this.status = status;
  }
}

vi.mock("@/lib/supabase-route-client", () => ({
  SupabaseRouteAuthError,
  SupabaseRouteNotFoundError,
  getRouteBearerToken: (...args: unknown[]) => getRouteBearerTokenMock(...args),
  createAuthenticatedRouteSupabaseClient: (...args: unknown[]) => createAuthenticatedRouteSupabaseClientMock(...args),
  requireAuthenticatedRouteUser: (...args: unknown[]) => requireAuthenticatedRouteUserMock(...args),
  requireReadableVesselOperation: (...args: unknown[]) => requireReadableVesselOperationMock(...args),
}));

vi.mock("@/lib/vessel-report", () => ({
  getVesselOperationReport: (...args: unknown[]) => getVesselOperationReportMock(...args),
}));

vi.mock("@/lib/reports/vessel-operation-ai-report", () => ({
  buildDeterministicVesselOperationAiReportDraft: (...args: unknown[]) => buildDeterministicDraftMock(...args),
  buildVesselOperationAiReportSubject: (...args: unknown[]) => buildSubjectMock(...args),
  buildVesselOperationAiReportBody: (...args: unknown[]) => buildBodyMock(...args),
  generateVesselOperationAiSections: (...args: unknown[]) => generateVesselOperationAiSectionsMock(...args),
}));

vi.mock("@/lib/reports/vessel-operation-ai-report-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/reports/vessel-operation-ai-report-store")>();
  return {
    ...actual,
    loadVesselReportHistory: (...args: unknown[]) => loadVesselReportHistoryMock(...args),
    isEmailProviderConfigured: (...args: unknown[]) => isEmailProviderConfiguredMock(...args),
  };
});

const OPERATION_ID = "11111111-1111-4111-8111-111111111111";

const liveData = {
  operation: {
    id: OPERATION_ID,
    vesselName: "MV Test Vessel",
    status: "completed",
  },
} as VesselOperationalReportData;

const deterministicDraft = {
  reportId: null,
  subject: "Vessel Operations Report - MV Test Vessel",
  recipients: [],
  cc: [],
  bcc: [],
  body: "Operation Overview\nFactual PRO810 data",
  generatedContent: "Operation Overview\nFactual PRO810 data",
  editedContent: "Operation Overview\nFactual PRO810 data",
  sections: {
    operationOverview: "Factual overview",
    keyStatistics: "Stats",
    priorityHandling: "Priority",
    inspectionSummary: "Inspection",
    temperatureCompliance: "Temperature",
    damageSummary: "Damage",
    operationalIssues: "Issues",
    alertsGenerated: "Alerts",
    exportActivity: "Export",
    overallPerformance: "Performance",
    recommendations: "Recommendations",
  },
  generationMode: "template",
  usedFallback: true,
  aiModel: null,
  generatedAt: "2026-08-27T10:00:00.000Z",
  generatedBy: null,
  status: "draft",
} satisfies VesselOperationAiReportDraft;

const historyItem = {
  reportId: "55555555-5555-4555-8555-555555555555",
  generatedAt: "2026-08-26T10:00:00.000Z",
  generatedBy: "ops@example.com",
  subject: "Previous draft",
  recipients: [],
  cc: [],
  bcc: [],
  generationMode: "template",
  status: "draft",
} satisfies VesselOperationAiReportHistoryItem;

const importRoute = async () => import("@/app/api/vessel-operations/[id]/ai-report/route");

const makeRequest = () =>
  new Request(`http://localhost/api/vessel-operations/${OPERATION_ID}/ai-report`, {
    method: "POST",
    headers: {
      Authorization: "Bearer test-token",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ action: "generate" }),
  });

describe("POST /api/vessel-operations/[id]/ai-report generate fallback", () => {
  const originalKey = process.env.OPENAI_API_KEY;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    process.env.OPENAI_API_KEY = "sk-test-not-logged";
    getRouteBearerTokenMock.mockReturnValue("test-token");
    createAuthenticatedRouteSupabaseClientMock.mockReturnValue({});
    requireAuthenticatedRouteUserMock.mockResolvedValue({
      id: "user-1",
      email: "ops@example.com",
      user_metadata: { full_name: "Ops User" },
    });
    requireReadableVesselOperationMock.mockResolvedValue(undefined);
    getVesselOperationReportMock.mockResolvedValue(liveData);
    buildDeterministicDraftMock.mockReturnValue(deterministicDraft);
    buildSubjectMock.mockReturnValue("AI Vessel Report");
    buildBodyMock.mockReturnValue("AI generated body");
    isEmailProviderConfiguredMock.mockReturnValue(false);
    loadVesselReportHistoryMock.mockResolvedValue({
      history: [historyItem],
      latestDraft: null,
    });
  });

  afterEach(() => {
    if (originalKey === undefined) {
      delete process.env.OPENAI_API_KEY;
    } else {
      process.env.OPENAI_API_KEY = originalKey;
    }
  });

  it("returns the AI draft and history when both succeed", async () => {
    generateVesselOperationAiSectionsMock.mockResolvedValue({
      sections: deterministicDraft.sections,
      model: "gpt-4o-mini",
    });

    const { POST } = await importRoute();
    const response = await POST(makeRequest(), { params: Promise.resolve({ id: OPERATION_ID }) });
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.usedFallback).toBe(false);
    expect(payload.reportDraft.generationMode).toBe("ai");
    expect(payload.reportDraft.body).toBe("AI generated body");
    expect(payload.draftHistory).toEqual([historyItem]);
    expect(payload.warning).toBeNull();
  });

  it("returns a deterministic report with HTTP 200 when OpenAI fails", async () => {
    generateVesselOperationAiSectionsMock.mockRejectedValue(
      new OpenAiClientError("AI request failed.", 502, {
        category: "invalid_api_key",
        providerStatus: 401,
        providerType: "invalid_request_error",
        providerCode: "invalid_api_key",
      }),
    );

    const { POST } = await importRoute();
    const response = await POST(makeRequest(), { params: Promise.resolve({ id: OPERATION_ID }) });
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.usedFallback).toBe(true);
    expect(payload.reportDraft).toEqual(deterministicDraft);
    expect(payload.reportDraft.body).toContain("PRO810");
    expect(payload.draftHistory).toEqual([historyItem]);
    expect(payload.warning).toBe(AI_GENERATE_UNAVAILABLE_WARNING);
    expect(payload.message).toBe(AI_GENERATE_UNAVAILABLE_WARNING);
    expect(payload.aiFailureCategory).toBe("invalid_api_key");
    expect(JSON.stringify(payload)).not.toContain("sk-test-not-logged");
  });

  it("still returns the AI report when history fails after successful generation", async () => {
    generateVesselOperationAiSectionsMock.mockResolvedValue({
      sections: deterministicDraft.sections,
      model: "gpt-4o-mini",
    });
    loadVesselReportHistoryMock.mockRejectedValue(new VesselReportLifecycleError("Unable to load report history right now.", 500));

    const { POST } = await importRoute();
    const response = await POST(makeRequest(), { params: Promise.resolve({ id: OPERATION_ID }) });
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.usedFallback).toBe(false);
    expect(payload.reportDraft.body).toBe("AI generated body");
    expect(payload.draftHistory).toEqual([]);
    expect(payload.warning).toBe(REPORT_HISTORY_UNAVAILABLE_WARNING);
  });

  it("still returns the deterministic report when history fails after OpenAI fallback", async () => {
    generateVesselOperationAiSectionsMock.mockRejectedValue(new Error("provider down"));
    loadVesselReportHistoryMock.mockRejectedValue(new VesselReportLifecycleError("Unable to load report history right now.", 500));

    const { POST } = await importRoute();
    const response = await POST(makeRequest(), { params: Promise.resolve({ id: OPERATION_ID }) });
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.usedFallback).toBe(true);
    expect(payload.reportDraft).toEqual(deterministicDraft);
    expect(payload.draftHistory).toEqual([]);
    expect(payload.warning).toContain(AI_GENERATE_UNAVAILABLE_WARNING);
    expect(payload.warning).toContain(REPORT_HISTORY_UNAVAILABLE_WARNING);
  });

  it("rejects unauthenticated generate requests before OpenAI is called", async () => {
    requireAuthenticatedRouteUserMock.mockRejectedValue(
      new SupabaseRouteAuthError("Invalid authentication token: Auth session missing!", 401),
    );

    const { POST } = await importRoute();
    const response = await POST(makeRequest(), { params: Promise.resolve({ id: OPERATION_ID }) });
    const payload = await response.json();

    expect(response.status).toBe(401);
    expect(payload.error).toBe("Invalid authentication token: Auth session missing!");
    expect(generateVesselOperationAiSectionsMock).not.toHaveBeenCalled();
    expect(getVesselOperationReportMock).not.toHaveBeenCalled();
  });

  it("rejects generate requests that are missing a Bearer token", async () => {
    getRouteBearerTokenMock.mockImplementation(() => {
      throw new SupabaseRouteAuthError("Missing Authorization header.", 401);
    });

    const { POST } = await importRoute();
    const response = await POST(
      new Request(`http://localhost/api/vessel-operations/${OPERATION_ID}/ai-report`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "generate" }),
      }),
      { params: Promise.resolve({ id: OPERATION_ID }) },
    );
    const payload = await response.json();

    expect(response.status).toBe(401);
    expect(payload.error).toBe("Missing Authorization header.");
    expect(generateVesselOperationAiSectionsMock).not.toHaveBeenCalled();
  });
});
