import "server-only";
import { z } from "zod";
import { completeChat } from "@/lib/ai/openai-client";
import { VESSEL_OPERATION_NOTES_AI_RULES } from "@/lib/reports/vessel-operation-ai-notes";
import type { AIReportNarrative, VesselOperationalReportData } from "@/lib/reports/types";

const aiNarrativeSchema = z.object({
  executiveSummary: z.string().trim().min(1),
  operationalAnalysis: z.string().trim().min(1),
  recommendations: z.array(z.string().trim().min(1)).min(1),
  conclusion: z.string().trim().min(1),
});

const SYSTEM_INSTRUCTIONS = [
  "You are an operational reporting assistant for a professional freight and ferry operations company.",
  "Write in professional British English.",
  "Use only the facts supplied in the structured operation data.",
  "Never invent trailer numbers, customer names, bookings, incidents, times, quantities, temperatures, causes of damage, actions taken, or conclusions not supported by the data.",
  "Do not claim damage occurred during vessel discharge unless explicitly stated in the data.",
  "Do not claim temperature compliance or non-compliance unless deterministic input includes that result.",
  "Clearly distinguish confirmed fact, recorded observation, pending action, and recommendation.",
  "Keep the executive summary concise and management-friendly.",
  "Highlight critical exceptions without exaggeration.",
  "Do not generate markdown tables.",
  VESSEL_OPERATION_NOTES_AI_RULES,
  "Return JSON with these keys only: executiveSummary, operationalAnalysis, recommendations, conclusion.",
].join(" ");

export async function generateAIReportNarrative(data: VesselOperationalReportData): Promise<{ narrative: AIReportNarrative; model: string }> {
  const result = await completeChat({
    feature: "vessel_summary",
    json: true,
    temperature: 0.2,
    system: SYSTEM_INSTRUCTIONS,
    user: JSON.stringify({
      instruction: "Generate the operational narrative fields only.",
      operationFacts: data,
    }),
  });

  const parsedJson = JSON.parse(result.content) as unknown;
  const validated = aiNarrativeSchema.parse(parsedJson);

  return {
    narrative: validated,
    model: result.model,
  };
}
