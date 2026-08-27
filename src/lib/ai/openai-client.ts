import "server-only";

import {
  classifyOpenAiFailure,
  extractOpenAiSafeErrorFields,
  logOpenAiRequestFailed,
  type OpenAiFailureCategory,
} from "@/lib/ai/openai-error";
import { shouldSkipTranslation } from "@/lib/ai/translation-policy";

export const AI_FEATURES = ["translation", "damage_report", "vessel_summary", "email_draft", "assistant"] as const;
export type AiFeature = (typeof AI_FEATURES)[number];
export const DEFAULT_OPENAI_MODEL = "gpt-4o-mini";

export class OpenAiClientError extends Error {
  status: number;
  category: OpenAiFailureCategory;
  providerStatus: number | null;
  providerType: string | null;
  providerCode: string | null;

  constructor(
    message: string,
    status = 502,
    extras?: {
      category?: OpenAiFailureCategory;
      providerStatus?: number | null;
      providerType?: string | null;
      providerCode?: string | null;
    },
  ) {
    super(message);
    this.name = "OpenAiClientError";
    this.status = status;
    this.category = extras?.category ?? "unavailable";
    this.providerStatus = extras?.providerStatus ?? null;
    this.providerType = extras?.providerType ?? null;
    this.providerCode = extras?.providerCode ?? null;
  }
}

export const isOpenAiConfigured = () => Boolean(process.env.OPENAI_API_KEY);

export const getOpenAiModel = () => process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL;

type CompleteChatInput = {
  feature: AiFeature;
  system: string;
  user: string;
  json?: boolean;
  temperature?: number;
  timeoutMs?: number;
};

type CompleteChatResult = {
  content: string;
  model: string;
  feature: AiFeature;
};

export async function completeChat(input: CompleteChatInput): Promise<CompleteChatResult> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new OpenAiClientError("AI is not configured.", 412, { category: "not_configured" });
  }

  const model = getOpenAiModel();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), input.timeoutMs ?? 12000);

  try {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: input.temperature ?? 0.2,
        response_format: input.json ? { type: "json_object" } : undefined,
        messages: [
          { role: "system", content: input.system },
          { role: "user", content: input.user },
        ],
      }),
    });

    if (!response.ok) {
      let type: string | null = null;
      let code: string | null = null;
      try {
        const errorPayload: unknown = await response.json();
        const extracted = extractOpenAiSafeErrorFields(errorPayload);
        type = extracted.type;
        code = extracted.code;
      } catch {
        type = null;
        code = null;
      }

      logOpenAiRequestFailed({ status: response.status, type, code });
      throw new OpenAiClientError("AI request failed.", 502, {
        category: classifyOpenAiFailure({ httpStatus: response.status, type, code }),
        providerStatus: response.status,
        providerType: type,
        providerCode: code,
      });
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    const content = payload.choices?.[0]?.message?.content?.trim();
    if (!content) {
      throw new OpenAiClientError("AI returned an empty response.", 502);
    }

    return { content, model, feature: input.feature };
  } catch (error) {
    if (error instanceof OpenAiClientError) {
      throw error;
    }

    logOpenAiRequestFailed({ status: null, type: null, code: null });
    throw new OpenAiClientError("AI is currently unavailable.", 502, {
      category: classifyOpenAiFailure({ network: true }),
    });
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function translateOperationalText(input: {
  text: string;
  sourceLanguage: string;
  targetLanguage: string;
}) {
  const source = input.sourceLanguage.trim().toLowerCase();
  const target = input.targetLanguage.trim().toLowerCase();
  const text = input.text.trim();

  if (!text) {
    return { text: "", skipped: true, model: null as string | null };
  }

  if (shouldSkipTranslation(source, target)) {
    return { text, skipped: true, model: null as string | null };
  }

  const result = await completeChat({
    feature: "translation",
    temperature: 0,
    system: "Translate the supplied operational message accurately. Preserve names, trailer numbers, and facts. Return only the translated text.",
    user: JSON.stringify({
      sourceLanguage: source || "auto",
      targetLanguage: target,
      text,
    }),
  });

  return { text: result.content, skipped: false, model: result.model };
}

export async function draftDamageEmailWording(input: {
  trailerNumber: string;
  damageType?: string | null;
  damageLocation?: string | null;
  severity?: string | null;
  description?: string | null;
  notes?: string | null;
}) {
  const facts = {
    trailerNumber: input.trailerNumber,
    damageType: input.damageType?.trim() || null,
    damageLocation: input.damageLocation?.trim() || null,
    severity: input.severity?.trim() || null,
    description: input.description?.trim() || null,
    notes: input.notes?.trim() || null,
  };

  const result = await completeChat({
    feature: "damage_report",
    temperature: 0.1,
    json: true,
    system: [
      "You write professional British English damage email wording for ferry trailer operations.",
      "Use only the supplied facts.",
      "Never invent damage details, causes, liability, severity, times, or missing fields.",
      "If a field is missing, omit it.",
      "Return JSON with a single key: wording.",
    ].join(" "),
    user: JSON.stringify({ facts }),
  });

  const parsed = JSON.parse(result.content) as { wording?: string };
  const wording = parsed.wording?.trim();
  if (!wording) {
    throw new OpenAiClientError("AI returned empty damage wording.", 502);
  }

  return { wording, model: result.model };
}
