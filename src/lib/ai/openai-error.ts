export const OPENAI_FAILURE_CATEGORIES = [
  "invalid_api_key",
  "insufficient_quota",
  "rate_limit",
  "model_not_found",
  "invalid_request",
  "unavailable",
  "not_configured",
] as const;

export type OpenAiFailureCategory = (typeof OPENAI_FAILURE_CATEGORIES)[number];

export type OpenAiSafeErrorFields = {
  status: number | null;
  type: string | null;
  code: string | null;
};

const SAFE_TOKEN = /^[a-z0-9][a-z0-9_.-]{0,79}$/i;

const readSafeToken = (value: unknown): string | null => {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  return SAFE_TOKEN.test(trimmed) ? trimmed : null;
};

export function extractOpenAiSafeErrorFields(payload: unknown): Pick<OpenAiSafeErrorFields, "type" | "code"> {
  if (!payload || typeof payload !== "object") {
    return { type: null, code: null };
  }

  const record = payload as Record<string, unknown>;
  const errorRecord =
    record.error && typeof record.error === "object"
      ? (record.error as Record<string, unknown>)
      : record;

  return {
    type: readSafeToken(errorRecord.type),
    code: readSafeToken(errorRecord.code),
  };
}

export function classifyOpenAiFailure(input: {
  httpStatus?: number | null;
  type?: string | null;
  code?: string | null;
  network?: boolean;
  configured?: boolean;
}): OpenAiFailureCategory {
  if (input.configured === false) {
    return "not_configured";
  }

  if (input.network) {
    return "unavailable";
  }

  const code = (input.code ?? "").trim().toLowerCase();
  const type = (input.type ?? "").trim().toLowerCase();
  const status = input.httpStatus ?? null;

  if (code === "invalid_api_key" || status === 401) {
    return "invalid_api_key";
  }

  if (code === "insufficient_quota" || type === "insufficient_quota") {
    return "insufficient_quota";
  }

  if (code === "rate_limit_exceeded" || status === 429) {
    return "rate_limit";
  }

  if (code === "model_not_found" || status === 404) {
    return "model_not_found";
  }

  if (status === 400 || type === "invalid_request_error" || code === "invalid_request") {
    return "invalid_request";
  }

  return "unavailable";
}

export function logOpenAiRequestFailed(fields: OpenAiSafeErrorFields) {
  console.error("openai_request_failed", {
    status: fields.status,
    type: fields.type,
    code: fields.code,
  });
}
