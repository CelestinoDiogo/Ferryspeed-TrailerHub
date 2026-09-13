import "server-only";
import { completeChat } from "@/lib/ai/openai-client";
import { VESSEL_OPERATION_NOTES_AI_RULES } from "@/lib/reports/vessel-operation-ai-notes";
import type { VesselOperationalReportData, VesselOperationAiReportDraft, VesselOperationAiReportSections } from "@/lib/reports/types";
import { buildVesselOperationCanonicalReport } from "@/lib/reports/vessel-operation-canonical-report";
import {
  parseVesselAiJsonContent,
  resolveVesselOperationAiSections,
} from "@/lib/reports/vessel-operation-ai-report-sections-parse";
import {
  buildDeterministicVesselOperationAiReportDraft as buildDeterministicVesselOperationAiReportDraftShared,
  buildDeterministicVesselOperationAiReportSections as buildDeterministicVesselOperationAiReportSectionsShared,
  buildVesselOperationAiReportBody as buildVesselOperationAiReportBodyShared,
  buildVesselOperationAiReportSubject as buildVesselOperationAiReportSubjectShared,
} from "@/lib/reports/vessel-operation-ai-report-shared";

export function buildDeterministicVesselOperationAiReportSections(data: VesselOperationalReportData): VesselOperationAiReportSections {
  return buildDeterministicVesselOperationAiReportSectionsShared(data);
}

export function buildVesselOperationAiReportSubject(data: VesselOperationalReportData): string {
  return buildVesselOperationAiReportSubjectShared(data);
}

export function buildVesselOperationAiReportBody(sections: VesselOperationAiReportSections): string {
  return buildVesselOperationAiReportBodyShared(sections);
}

export function buildDeterministicVesselOperationAiReportDraft(data: VesselOperationalReportData): VesselOperationAiReportDraft {
  return buildDeterministicVesselOperationAiReportDraftShared(data);
}

export async function generateVesselOperationAiSections(data: VesselOperationalReportData): Promise<{ sections: VesselOperationAiReportSections; model: string }> {
  const canonicalReport = buildVesselOperationCanonicalReport(data);
  const deterministic = buildDeterministicVesselOperationAiReportSections(data);

  const result = await completeChat({
    feature: "vessel_summary",
    json: true,
    temperature: 0.2,
    system: [
      "You are an operational reporting assistant for a professional freight and ferry operations company.",
      "Write in professional British English.",
      "Use only the facts supplied in the structured canonical vessel report.",
      "Never invent trailer numbers, customer names, bookings, incidents, times, quantities, temperatures, causes of damage, actions taken, or conclusions not supported by the data.",
      "Never use hyphen placeholders in prose such as from - to berth -, actual arrival was -, customer -, or expected temperature -.",
      "When a field is missing, omit that phrase or write a clear sentence such as Actual arrival was not recorded.",
      "Use natural grammar and correct pluralisation: 1 trailer vs 2 trailers, 1 inspection vs 2 inspections, 1 damage record vs 2 damage records, 1 temperature alert vs 2 temperature alerts.",
      "For long trailer lists, show at most 10 trailer numbers in prose and then state how many additional trailers exist.",
      "Provide concise professional language and avoid robotic metric strings.",
      "The first paragraph in operationOverview must be a short executive summary and must not include a full trailer list.",
      "For damageSummary, return exactly No damage was recorded for this vessel operation. when there are no damages.",
      "For operationalIssues, include only non-zero pending items. If none exist, return exactly All expected trailers have been accounted for and no inspection items remain outstanding.",
      "For temperatureCompliance, do not claim alerts when expected temperatures are not defined.",
      "Use compact markdown tables in inspectionSummary, damageSummary, and temperatureCompliance when helpful.",
      "Do not claim damage occurred unless explicitly recorded in the data.",
      "Do not claim temperature compliance or non-compliance unless the data supports it.",
      "Clearly state when no damage or alert exists.",
      "Mention not-discharged trailers by number, damaged trailers by number, and temperature-alert trailers by number.",
      "Use front and rear temperature readings separately.",
      "Avoid exaggerated language.",
      VESSEL_OPERATION_NOTES_AI_RULES,
      "Return JSON with these keys only: operationOverview, keyStatistics, priorityHandling, inspectionSummary, temperatureCompliance, damageSummary, operationalIssues, alertsGenerated, exportActivity, overallPerformance, recommendations.",
      "Each of those keys must be a non-empty string. Do not return arrays, nulls, or nested objects for section values. recommendations must be one string, not an array.",
    ].join(" "),
    user: JSON.stringify({
      instruction: "Generate the full operational report sections from the live vessel operation data.",
      operationFacts: canonicalReport,
    }),
  });

  const parsedJson = parseVesselAiJsonContent(result.content);
  const { sections } = resolveVesselOperationAiSections(parsedJson, deterministic);

  return {
    sections,
    model: result.model,
  };
}