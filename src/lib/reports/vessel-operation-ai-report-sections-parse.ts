import { z } from "zod";
import type { VesselOperationAiReportSections } from "@/lib/reports/types";

export const VESSEL_AI_SECTION_KEYS = [
  "operationOverview",
  "keyStatistics",
  "priorityHandling",
  "inspectionSummary",
  "temperatureCompliance",
  "damageSummary",
  "operationalIssues",
  "alertsGenerated",
  "exportActivity",
  "overallPerformance",
  "recommendations",
] as const;

export type VesselAiSectionKey = (typeof VESSEL_AI_SECTION_KEYS)[number];

export const vesselAiSectionsSchema = z.object({
  operationOverview: z.string().trim().min(1),
  keyStatistics: z.string().trim().min(1),
  priorityHandling: z.string().trim().min(1),
  inspectionSummary: z.string().trim().min(1),
  temperatureCompliance: z.string().trim().min(1),
  damageSummary: z.string().trim().min(1),
  operationalIssues: z.string().trim().min(1),
  alertsGenerated: z.string().trim().min(1),
  exportActivity: z.string().trim().min(1),
  overallPerformance: z.string().trim().min(1),
  recommendations: z.string().trim().min(1),
});

export class VesselAiSectionsParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VesselAiSectionsParseError";
  }
}

export function stripVesselAiJsonWrapper(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return (fenced?.[1] ?? trimmed).trim();
}

export function parseVesselAiJsonContent(text: string): unknown {
  try {
    return JSON.parse(stripVesselAiJsonWrapper(text));
  } catch {
    throw new VesselAiSectionsParseError("AI returned invalid JSON.");
  }
}

const unwrapSectionsObject = (value: unknown): unknown => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return value;
  }

  const record = value as Record<string, unknown>;
  if (record.sections && typeof record.sections === "object" && !Array.isArray(record.sections)) {
    return record.sections;
  }

  return record;
};

const normalizeSectionWording = (value: unknown): string | null => {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }

  if (Array.isArray(value)) {
    const parts = value
      .map((item) => {
        if (typeof item === "string") {
          return item.trim();
        }
        if (typeof item === "number" && Number.isFinite(item)) {
          return String(item);
        }
        return "";
      })
      .filter(Boolean);

    return parts.length > 0 ? parts.join("\n") : null;
  }

  return null;
};

export function resolveVesselOperationAiSections(
  raw: unknown,
  deterministic: VesselOperationAiReportSections,
): { sections: VesselOperationAiReportSections; replacedKeys: VesselAiSectionKey[] } {
  const candidate = unwrapSectionsObject(raw);
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    throw new VesselAiSectionsParseError("AI returned an unexpected JSON shape.");
  }

  const record = candidate as Record<string, unknown>;
  const replacedKeys: VesselAiSectionKey[] = [];
  const merged = {} as VesselOperationAiReportSections;
  let usableAiCount = 0;

  for (const key of VESSEL_AI_SECTION_KEYS) {
    const wording = normalizeSectionWording(record[key]);
    if (wording) {
      merged[key] = wording;
      usableAiCount += 1;
      continue;
    }

    merged[key] = deterministic[key];
    replacedKeys.push(key);
  }

  if (usableAiCount === 0) {
    throw new VesselAiSectionsParseError("AI returned no usable report sections.");
  }

  return {
    sections: vesselAiSectionsSchema.parse(merged),
    replacedKeys,
  };
}
