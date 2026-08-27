import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  classifyOpenAiFailure,
  extractOpenAiSafeErrorFields,
  logOpenAiRequestFailed,
} from "@/lib/ai/openai-error";
import { completeChat, DEFAULT_OPENAI_MODEL, getOpenAiModel, OpenAiClientError } from "@/lib/ai/openai-client";

const SECRET_KEY = "sk-test-secret-key-value";
const PROMPT_TEXT = "Confidential vessel prompt with trailer PRO999";

describe("OpenAI safe error extraction", () => {
  it("captures only status, type, and code from a nested provider error", () => {
    expect(
      extractOpenAiSafeErrorFields({
        error: {
          message: `${SECRET_KEY} ${PROMPT_TEXT}`,
          type: "invalid_request_error",
          code: "invalid_api_key",
        },
      }),
    ).toEqual({
      type: "invalid_request_error",
      code: "invalid_api_key",
    });
  });

  it("ignores malformed provider payloads without leaking values", () => {
    expect(
      extractOpenAiSafeErrorFields({
        error: {
          type: "this is not a token because it has spaces and a key sk-leaked",
          code: { nested: SECRET_KEY },
          message: PROMPT_TEXT,
        },
      }),
    ).toEqual({
      type: null,
      code: null,
    });
  });

  it("classifies known provider codes", () => {
    expect(classifyOpenAiFailure({ httpStatus: 401, code: "invalid_api_key" })).toBe("invalid_api_key");
    expect(classifyOpenAiFailure({ httpStatus: 429, code: "insufficient_quota" })).toBe("insufficient_quota");
    expect(classifyOpenAiFailure({ httpStatus: 429, code: "rate_limit_exceeded" })).toBe("rate_limit");
    expect(classifyOpenAiFailure({ httpStatus: 404, code: "model_not_found" })).toBe("model_not_found");
    expect(classifyOpenAiFailure({ httpStatus: 400, type: "invalid_request_error" })).toBe("invalid_request");
    expect(classifyOpenAiFailure({ network: true })).toBe("unavailable");
    expect(classifyOpenAiFailure({ configured: false })).toBe("not_configured");
  });
});

describe("completeChat diagnostics", () => {
  const originalKey = process.env.OPENAI_API_KEY;
  const originalModel = process.env.OPENAI_MODEL;

  beforeEach(() => {
    process.env.OPENAI_API_KEY = SECRET_KEY;
    delete process.env.OPENAI_MODEL;
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (originalKey === undefined) {
      delete process.env.OPENAI_API_KEY;
    } else {
      process.env.OPENAI_API_KEY = originalKey;
    }

    if (originalModel === undefined) {
      delete process.env.OPENAI_MODEL;
    } else {
      process.env.OPENAI_MODEL = originalModel;
    }
  });

  it("defaults to gpt-4o-mini when OPENAI_MODEL is unset", () => {
    expect(getOpenAiModel()).toBe(DEFAULT_OPENAI_MODEL);
    expect(DEFAULT_OPENAI_MODEL).toBe("gpt-4o-mini");
  });

  it("logs only safe status/type/code on a non-OK OpenAI response", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            error: {
              message: `Incorrect API key provided: ${SECRET_KEY}. Prompt was: ${PROMPT_TEXT}`,
              type: "invalid_request_error",
              code: "invalid_api_key",
            },
          }),
          { status: 401 },
        ),
      ),
    );

    await expect(
      completeChat({
        feature: "vessel_summary",
        system: "system",
        user: PROMPT_TEXT,
      }),
    ).rejects.toMatchObject({
      name: "OpenAiClientError",
      message: "AI request failed.",
      category: "invalid_api_key",
      providerStatus: 401,
      providerType: "invalid_request_error",
      providerCode: "invalid_api_key",
    });

    const logged = JSON.stringify(consoleError.mock.calls);
    expect(consoleError).toHaveBeenCalledWith("openai_request_failed", {
      status: 401,
      type: "invalid_request_error",
      code: "invalid_api_key",
    });
    expect(logged).not.toContain(SECRET_KEY);
    expect(logged).not.toContain("Authorization");
    expect(logged).not.toContain(PROMPT_TEXT);
    expect(logged).not.toContain("Bearer");
  });

  it("logs null type/code when the provider error body is malformed", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("not-json <html>secret</html>", { status: 502 })));

    const error = await completeChat({
      feature: "vessel_summary",
      system: "system",
      user: PROMPT_TEXT,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(OpenAiClientError);
    expect(consoleError).toHaveBeenCalledWith("openai_request_failed", {
      status: 502,
      type: null,
      code: null,
    });
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain(PROMPT_TEXT);
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain(SECRET_KEY);
  });

  it("does not put secrets into the safe log helper", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    logOpenAiRequestFailed({ status: 429, type: "insufficient_quota", code: "insufficient_quota" });
    expect(consoleError.mock.calls[0]?.[0]).toBe("openai_request_failed");
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("sk-");
  });
});
