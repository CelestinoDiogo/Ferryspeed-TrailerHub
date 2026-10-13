import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REPORT_FOOTER_LINE } from "@/lib/print/report-branding";

vi.mock("server-only", () => ({}));

const decodeRawMime = (raw: string) => {
  const padded = raw.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(raw.length / 4) * 4, "=");
  return Buffer.from(padded, "base64").toString("utf8");
};

const decodeMimeBody = (mime: string, contentType: string) => {
  const start = mime.indexOf(`Content-Type: ${contentType}`);
  const encoded = mime.slice(start).split("\r\n\r\n")[1]?.split("\r\n--")[0]?.replace(/\r\n/g, "") ?? "";
  return Buffer.from(encoded, "base64").toString("utf8");
};

describe("vessel report email", () => {
  const fetchMock = vi.fn();
  const envKeys = [
    "GMAIL_CLIENT_ID",
    "GMAIL_CLIENT_SECRET",
    "GMAIL_REFRESH_TOKEN",
    "GMAIL_FROM_EMAIL",
    "GMAIL_FROM_NAME",
  ] as const;
  const originalValues: Record<string, string | undefined> = {};

  beforeEach(() => {
    vi.resetModules();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const key of envKeys) {
      originalValues[key] = process.env[key];
    }
    Object.assign(process.env, {
      GMAIL_CLIENT_ID: "test-client-id",
      GMAIL_CLIENT_SECRET: "test-client-secret",
      GMAIL_REFRESH_TOKEN: "test-refresh-token",
      GMAIL_FROM_EMAIL: "sender@example.com",
      GMAIL_FROM_NAME: "Ferryspeed TrailerHub",
    });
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

  it("sends branded HTML through the shared Gmail provider and keeps the standard footer", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: "ya29.access" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "vessel-msg-1" }), { status: 200 }));

    const { sendVesselReportEmail } = await import("@/lib/reports/vessel-report-email");
    const result = await sendVesselReportEmail({
      subject: "Vessel Operations Report — ISLANDER",
      body: ["Operation Overview", "Discharge completed for ISLANDER.", "Final Operational Status", "Operation complete."].join("\n"),
      recipients: ["ops@example.com"],
      cc: [],
      bcc: [],
      vesselName: "ISLANDER",
      voyageReference: "VYG-1",
      reportDate: "27 Aug 2026",
      metrics: { expectedTrailers: 12, arrivedTrailers: 12 },
    });

    expect(result.gmailMessageId).toBe("vessel-msg-1");
    expect(result.recipients).toEqual(["ops@example.com"]);

    const sendPayload = JSON.parse(fetchMock.mock.calls[1][1].body as string) as { raw: string };
    const mime = decodeRawMime(sendPayload.raw);
    const html = decodeMimeBody(mime, "text/html; charset=UTF-8");
    expect(mime).toContain("Content-Type: text/html; charset=UTF-8");
    expect(html).toContain("Vessel Operations Report");
    expect(html).toContain("ISLANDER");
    expect(html).toContain("Expected trailers");
    expect(html).toContain(REPORT_FOOTER_LINE);
    expect(mime).not.toContain("%PDF");
    expect(fetchMock.mock.calls[0][0]).toBe("https://oauth2.googleapis.com/token");
    expect(fetchMock.mock.calls[1][0]).toBe("https://gmail.googleapis.com/gmail/v1/users/me/messages/send");
  });

  it("does not import OpenAI and remains available if AI generation fails", async () => {
    const source = (await import("node:fs")).readFileSync(
      (await import("node:path")).resolve(process.cwd(), "src/lib/reports/vessel-report-email.ts"),
      "utf8",
    );
    const sendRoute = (await import("node:fs")).readFileSync(
      (await import("node:path")).resolve(process.cwd(), "src/app/api/vessel-operations/[id]/ai-report/send/route.ts"),
      "utf8",
    );
    const generateRoute = (await import("node:fs")).readFileSync(
      (await import("node:path")).resolve(process.cwd(), "src/app/api/vessel-operations/[id]/ai-report/route.ts"),
      "utf8",
    );

    expect(source).toContain("sendEmail");
    expect(source).not.toContain("openai");
    expect(sendRoute).toContain("sendVesselReportEmail");
    expect(sendRoute).not.toContain("OPENAI_API_KEY");
    expect(generateRoute).toContain("usedFallback");
    expect(generateRoute).toContain("AI_GENERATE_UNAVAILABLE_WARNING");
    expect(generateRoute).toContain("REPORT_HISTORY_UNAVAILABLE_WARNING");
  });
});
