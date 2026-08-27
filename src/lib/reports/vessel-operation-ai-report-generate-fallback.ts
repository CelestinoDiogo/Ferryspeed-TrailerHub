import { buildDeterministicVesselOperationAiReportDraft } from "@/lib/reports/vessel-operation-ai-report-shared";
import type {
  VesselOperationalReportData,
  VesselOperationAiReportDraft,
  VesselOperationAiReportHistoryItem,
} from "@/lib/reports/types";

export const AI_GENERATE_UNAVAILABLE_WARNING =
  "AI generation is currently unavailable. A data-based operational report has been prepared instead.";

export const REPORT_HISTORY_UNAVAILABLE_WARNING =
  "Saved report history could not be loaded. The current report is still available.";

export const combineGenerateWarnings = (parts: Array<string | null | undefined>) =>
  parts
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part))
    .join(" ");

export function resolveFailedGenerateAiReportClientState(reportData: VesselOperationalReportData): {
  reportDraft: VesselOperationAiReportDraft;
  draftHistory: VesselOperationAiReportHistoryItem[];
  notice: string;
} {
  return {
    reportDraft: buildDeterministicVesselOperationAiReportDraft(reportData),
    draftHistory: [],
    notice: AI_GENERATE_UNAVAILABLE_WARNING,
  };
}
