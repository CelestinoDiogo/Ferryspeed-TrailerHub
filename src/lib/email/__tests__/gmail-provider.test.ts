import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";

const gmailEnv = {
  GMAIL_CLIENT_ID: "test-client-id",
  GMAIL_CLIENT_SECRET: "test-client-secret",
  GMAIL_REFRESH_TOKEN: "test-refresh-token",
  GMAIL_FROM_EMAIL: "sender@example.com",
  GMAIL_FROM_NAME: "Ferryspeed TrailerHub",
};

const decodeRawMime = (raw: string) => {
  const padded = raw.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(raw.length / 4) * 4, "=");
  return Buffer.from(padded, "base64").toString("utf8");
};

const decodeMimeBody = (mime: string, contentType: string) => {
  const marker = `Content-Type: ${contentType}`;
  const start = mime.indexOf(marker);
  const section = mime.slice(start);
  const encoded = section.split("\r\n\r\n")[1]?.split("\r\n--")[0]?.replace(/\r\n/g, "") ?? "";
  return Buffer.from(encoded, "base64").toString("utf8");
};

describe("gmail provider", () => {
  const fetchMock = vi.fn();
  const envKeys = [
    "GMAIL_CLIENT_ID",
    "GMAIL_CLIENT_SECRET",
    "GMAIL_REFRESH_TOKEN",
    "GMAIL_FROM_EMAIL",
    "GMAIL_FROM_NAME",
    "DAMAGE_REPORT_TO_EMAIL",
    "DAMAGE_REPORT_RECIPIENT",
  ] as const;
  const originalValues: Record<string, string | undefined> = {};

  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const key of envKeys) {
      originalValues[key] = process.env[key];
      delete process.env[key];
    }
    Object.assign(process.env, gmailEnv);
  });

  afterEach(() => {
    for (const key of envKeys) {
      if (originalValues[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = originalValues[key];
      }
    }
    vi.unstubAllGlobals();
  });

  const loadProvider = async () => import("@/lib/email/gmail-provider");

  const expectSafeError = (error: unknown) => {
    expect(error).toBeInstanceOf((globalThis as { Error: typeof Error }).Error);
    const message = error instanceof Error ? error.message : String(error);
    expect(message).not.toContain("test-client-secret");
    expect(message).not.toContain("test-refresh-token");
    expect(message).not.toContain("ya29.");
    expect(message).not.toContain("access_token");
  };

  const expectSafeLogs = () => {
    for (const call of vi.mocked(console.error).mock.calls) {
      const serialized = JSON.stringify(call);
      expect(serialized).not.toContain("test-client-secret");
      expect(serialized).not.toContain("test-refresh-token");
      expect(serialized).not.toContain("ya29.");
    }
  };

  it("reports Gmail as unconfigured when sender or OAuth secrets are missing", async () => {
    delete process.env.GMAIL_FROM_EMAIL;
    const { isGmailConfigured } = await loadProvider();
    expect(isGmailConfigured()).toBe(false);
  });

  it("returns no damage recipients when neither recipient variable is set", async () => {
    const { getDamageReportRecipient } = await loadProvider();
    expect(getDamageReportRecipient()).toEqual([]);
  });

  it("prefers DAMAGE_REPORT_TO_EMAIL and still accepts DAMAGE_REPORT_RECIPIENT", async () => {
    process.env.DAMAGE_REPORT_TO_EMAIL = "claims@example.com";
    process.env.DAMAGE_REPORT_RECIPIENT = "ops@example.com";
    const { getDamageReportRecipient } = await loadProvider();
    expect(getDamageReportRecipient()).toEqual(["claims@example.com", "ops@example.com"]);
  });

  it("exchanges the refresh token then sends via Gmail API users.messages.send", async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: "ya29.access", scope: "https://www.googleapis.com/auth/gmail.send" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "msg-123" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

    const { sendEmail } = await loadProvider();
    const result = await sendEmail({
      to: ["claims@example.com"],
      subject: "Damage Report — DDF14",
      text: "Trailer DDF14 has recorded damage.",
      html: "<p>Trailer DDF14 has recorded damage.</p>",
      attachments: [
        {
          filename: "damage.jpg",
          contentType: "image/jpeg",
          content: new Uint8Array([1, 2, 3, 4]),
        },
      ],
    });

    expect(result.providerMessageId).toBe("msg-123");
    expect(result.recipients).toEqual(["claims@example.com"]);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const tokenCall = fetchMock.mock.calls[0];
    expect(tokenCall[0]).toBe(TOKEN_URL);
    expect(tokenCall[1]).toMatchObject({
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    });
    const tokenBody = new URLSearchParams(String(tokenCall[1].body));
    expect(tokenBody.get("grant_type")).toBe("refresh_token");
    expect(tokenBody.get("client_id")).toBe("test-client-id");
    expect(tokenBody.get("refresh_token")).toBe("test-refresh-token");

    const sendCall = fetchMock.mock.calls[1];
    expect(sendCall[0]).toBe(SEND_URL);
    expect(sendCall[1].headers.Authorization).toBe("Bearer ya29.access");
    const sendPayload = JSON.parse(sendCall[1].body as string) as { raw: string };
    const mime = decodeRawMime(sendPayload.raw);
    expect(mime.split("\r\n").every((line) => line.length <= 998)).toBe(true);
    expect(mime).toContain("From: Ferryspeed TrailerHub <sender@example.com>");
    expect(mime).toContain("To: claims@example.com");
    expect(mime).toContain("Subject: =?UTF-8?B?");
    expect(mime).toContain("Content-Type: text/plain; charset=UTF-8");
    expect(mime).toContain("Content-Type: text/html; charset=UTF-8");
    expect(decodeMimeBody(mime, "text/plain; charset=UTF-8")).toContain("Trailer DDF14 has recorded damage.");
    expect(decodeMimeBody(mime, "text/html; charset=UTF-8")).toContain("Trailer DDF14 has recorded damage.");
    expect(mime).toContain("Content-Transfer-Encoding: base64");
    expect(mime).toContain("filename=\"damage.jpg\"");
    expect(mime).not.toContain("test-refresh-token");
    expect(mime).not.toContain("ya29.access");
  });

  it("refreshes an access token and sends with that token", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: "ya29.refreshed", scope: "https://mail.google.com/" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "msg-refresh" }), { status: 200 }));

    const { sendEmail } = await loadProvider();
    const result = await sendEmail({ to: ["claims@example.com"], subject: "Test", text: "Body after refresh" });
    expect(result.providerMessageId).toBe("msg-refresh");
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe("Bearer ya29.refreshed");
    expectSafeLogs();
  });

  it("rejects a missing or invalid recipient before calling Gmail", async () => {
    const { sendEmail, EmailProviderError } = await loadProvider();
    await expect(sendEmail({ to: [], subject: "Test", text: "Body" })).rejects.toBeInstanceOf(EmailProviderError);
    await expect(sendEmail({ to: ["not-an-email"], subject: "Test", text: "Body" })).rejects.toMatchObject({ status: 400, kind: "invalid_request" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps a long HTML body inside Gmail's line limit and still decodes it", async () => {
    const longHtml = `<p>${"damage ".repeat(400)}</p>`;
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: "ya29.access" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "msg-long" }), { status: 200 }));

    const { sendEmail } = await loadProvider();
    await sendEmail({ to: ["claims@example.com"], subject: "Long", text: "Short text", html: longHtml });
    const mime = decodeRawMime(JSON.parse(fetchMock.mock.calls[1][1].body as string).raw as string);
    expect(longHtml.length).toBeGreaterThan(998);
    expect(mime.split("\r\n").every((line) => line.length <= 998)).toBe(true);
    expect(decodeMimeBody(mime, "text/html; charset=UTF-8")).toBe(longHtml);
    expect(mime).not.toContain(longHtml);
  });

  it("treats invalid_grant as a configuration failure without exposing Google payload secrets", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "invalid_grant", error_description: "Token has been expired or revoked." }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const { sendEmail, EmailProviderError } = await loadProvider();
    try {
      await sendEmail({ to: ["claims@example.com"], subject: "Test", text: "Body" });
      throw new Error("expected sendEmail to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(EmailProviderError);
      expect((error as InstanceType<typeof EmailProviderError>).status).toBe(412);
      expect((error as InstanceType<typeof EmailProviderError>).kind).toBe("configuration");
      expect((error as InstanceType<typeof EmailProviderError>).code).toBe("oauth_invalid_grant");
      expectSafeError(error);
    }

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(TOKEN_URL);
    expectSafeLogs();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("claims@example.com");
  });

  it("treats invalid_client as a configuration failure", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "invalid_client" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const { sendEmail, EmailProviderError } = await loadProvider();
    try {
      await sendEmail({ to: ["claims@example.com"], subject: "Test", text: "Body" });
      throw new Error("expected sendEmail to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(EmailProviderError);
      expect((error as InstanceType<typeof EmailProviderError>).status).toBe(412);
      expect((error as InstanceType<typeof EmailProviderError>).kind).toBe("configuration");
      expect((error as InstanceType<typeof EmailProviderError>).code).toBe("oauth_invalid_client");
      expect((error as InstanceType<typeof EmailProviderError>).message).toBe("Email delivery is not configured yet.");
      expectSafeError(error);
    }
    expectSafeLogs();
  });

  it("returns a provider error when the token endpoint is unreachable", async () => {
    fetchMock.mockRejectedValueOnce(new Error("network down"));
    const { sendEmail, EmailProviderError } = await loadProvider();
    try {
      await sendEmail({ to: ["claims@example.com"], subject: "Test", text: "Body" });
      throw new Error("expected sendEmail to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(EmailProviderError);
      expect((error as InstanceType<typeof EmailProviderError>).status).toBe(502);
      expectSafeError(error);
    }
    expectSafeLogs();
  });

  it("returns a provider error when the token response is malformed", async () => {
    fetchMock.mockResolvedValueOnce(new Response("not-json", { status: 200, headers: { "Content-Type": "text/plain" } }));
    const { sendEmail, EmailProviderError } = await loadProvider();
    try {
      await sendEmail({ to: ["claims@example.com"], subject: "Test", text: "Body" });
      throw new Error("expected sendEmail to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(EmailProviderError);
      expect((error as InstanceType<typeof EmailProviderError>).status).toBe(502);
      expectSafeError(error);
    }
    expectSafeLogs();
  });

  it("returns a provider error when Gmail send rejects the message", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: "ya29.access" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: "forbidden" } }), { status: 403 }));

    const { sendEmail, EmailProviderError } = await loadProvider();
    try {
      await sendEmail({ to: ["claims@example.com"], subject: "Test", text: "Body" });
      throw new Error("expected sendEmail to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(EmailProviderError);
      expect((error as InstanceType<typeof EmailProviderError>).status).toBe(502);
      expect((error as InstanceType<typeof EmailProviderError>).message).toBe("Gmail refused the send request. The email was not sent.");
      expectSafeError(error);
    }
    expectSafeLogs();
  });

  it("returns a sanitized rejection when Gmail returns 400", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: "ya29.access" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: "secret raw payload", errors: [{ reason: "invalidArgument" }] } }), { status: 400 }));

    const { sendEmail, EmailProviderError } = await loadProvider();
    await expect(sendEmail({ to: ["claims@example.com"], subject: "Test", text: "Body" })).rejects.toMatchObject({
      status: 502,
      code: "provider",
      message: "Gmail rejected the message. The email was not sent.",
    });
    expectSafeLogs();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).toContain("invalidArgument");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("secret raw payload");
  });

  it("fails with a configuration error when Gmail env is missing", async () => {
    delete process.env.GMAIL_REFRESH_TOKEN;
    const { sendEmail, EmailProviderError } = await loadProvider();
    try {
      await sendEmail({ to: ["claims@example.com"], subject: "Test", text: "Body" });
      throw new Error("expected sendEmail to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(EmailProviderError);
      expect((error as InstanceType<typeof EmailProviderError>).status).toBe(412);
      expect((error as InstanceType<typeof EmailProviderError>).code).toBe("missing_gmail_env");
      expect(fetchMock).not.toHaveBeenCalled();
      expectSafeError(error);
    }
  });

  it("rejects an invalid sender before the token request", async () => {
    process.env.GMAIL_FROM_EMAIL = "not-an-email";
    const { sendEmail } = await loadProvider();
    await expect(sendEmail({ to: ["claims@example.com"], subject: "Test", text: "Body" })).rejects.toMatchObject({
      code: "invalid_sender",
      kind: "configuration",
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expectSafeLogs();
  });

  it("rejects a missing Gmail send scope after the token response and before send", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ access_token: "ya29.access", scope: "openid" }), { status: 200 }));
    const { sendEmail } = await loadProvider();
    await expect(sendEmail({ to: ["claims@example.com"], subject: "Test", text: "Body" })).rejects.toMatchObject({
      code: "oauth_scope",
      kind: "configuration",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(TOKEN_URL);
    expectSafeLogs();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("ya29.access");
  });

  it("rejects an invalid MIME header before any Gmail request", async () => {
    const { sendEmail } = await loadProvider();
    await expect(sendEmail({ to: ["claims@example.com"], subject: "Damage\u0001report", text: "Body" })).rejects.toMatchObject({
      code: "invalid_header",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects an oversized body before any Gmail request and does not log the body", async () => {
    const { sendEmail } = await loadProvider();
    const text = `damage ${"x".repeat(120_000)}`;
    await expect(sendEmail({ to: ["claims@example.com"], subject: "Test", text })).rejects.toMatchObject({
      code: "body_too_large",
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(text.slice(0, 40));
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("claims@example.com");
  });

  it("rejects oversized attachments before any Gmail request", async () => {
    const { sendEmail } = await loadProvider();
    await expect(sendEmail({
      to: ["claims@example.com"],
      subject: "Test",
      text: "Body",
      attachments: [{ filename: "photo.jpg", contentType: "image/jpeg", content: new Uint8Array(8 * 1024 * 1024 + 1) }],
    })).rejects.toMatchObject({ code: "attachments_too_large" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("claims@example.com");
  });

  it("treats a dropped Gmail send request as uncertain and does not call it a rejection", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: "ya29.access", scope: "https://www.googleapis.com/auth/gmail.send" }), { status: 200 }))
      .mockRejectedValueOnce(new Error("socket hang up"));
    const { sendEmail } = await loadProvider();
    await expect(sendEmail({ to: ["claims@example.com"], subject: "Test", text: "Body" })).rejects.toMatchObject({
      submission: "uncertain",
      code: "provider",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe(SEND_URL);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("claims@example.com");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("ya29.access");
  });

  it("keeps a Gmail 5xx on the shared provider as not submitted for operational callers", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: "ya29.access" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { status: "backendError" } }), { status: 503 }));
    const { sendEmail, isUncertainEmailSubmission } = await loadProvider();
    try {
      await sendEmail({ to: ["claims@example.com"], subject: "Test", text: "Body" });
      throw new Error("expected sendEmail to throw");
    } catch (error) {
      expect(isUncertainEmailSubmission(error)).toBe(false);
      expect(error).toMatchObject({
        submission: "not_submitted",
        httpStatus: 503,
        status: 502,
      });
    }
  });

  it("accepts a message only after Gmail send returns an id", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: "ya29.access", scope: "https://www.googleapis.com/auth/gmail.send" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "msg-accepted" }), { status: 200 }));
    const { sendEmail } = await loadProvider();
    const result = await sendEmail({ to: ["claims@example.com"], subject: "Test", text: "Body" });
    expect(result.providerMessageId).toBe("msg-accepted");
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe(SEND_URL);
    expectSafeLogs();
  });
});
