import "server-only";

import { shouldSkipTranslation } from "@/lib/ai/translation-policy";

export const AI_FEATURES = ["translation", "damage_report", "vessel_summary", "email_draft", "assistant"] as const;
export type AiFeature = (typeof AI_FEATURES)[number];

export class OpenAiClientError extends Error {
  status: number;

  constructor(message: string, status = 502) {
    super(message);
    this.name = "OpenAiClientError";
    this.status = status;
  }
}

export const isOpenAiConfigured = () => Boolean(process.env.OPENAI_API_KEY);

export const getOpenAiModel = () => process.env.OPENAI_MODEL || "gpt-4o-mini";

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
    throw new OpenAiClientError("AI is not configured.", 412);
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
      throw new OpenAiClientError("AI request failed.", response.status >= 500 ? 502 : 502);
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

    throw new OpenAiClientError("AI is currently unavailable.", 502);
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
