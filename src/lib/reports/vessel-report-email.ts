import "server-only";
import { REPORT_FOOTER_LINE } from "@/lib/print/report-branding";
import { EmailProviderError, sendEmail } from "@/lib/email/gmail-provider";

export class VesselReportEmailError extends EmailProviderError {
  constructor(
    message: string,
    status: number,
    kind: "configuration" | "invalid_request" | "provider",
    code: EmailProviderError["code"],
    submission: EmailProviderError["submission"] = "not_submitted",
  ) {
    super(message, status, kind, code, submission);
    this.name = "VesselReportEmailError";
  }
}

type SendVesselReportEmailInput = {
  subject: string;
  body: string;
  recipients: string[];
  cc: string[];
  bcc: string[];
  vesselName?: string | null;
  voyageReference?: string | null;
  reportDate?: string | null;
  metrics?: {
    expectedTrailers?: number;
    arrivedTrailers?: number;
    inspectedTrailers?: number;
    pendingInspections?: number;
    damagedTrailers?: number;
    temperatureAlertTrailers?: number;
    notDischargedTrailers?: number;
  };
};

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");

const buildSummaryMetricRows = (input: SendVesselReportEmailInput) => {
  const metrics = input.metrics;
  if (!metrics) {
    return "";
  }

  const items = [
    ["Expected trailers", metrics.expectedTrailers],
    ["Arrived trailers", metrics.arrivedTrailers],
    ["Inspected trailers", metrics.inspectedTrailers],
    ["Pending inspections", metrics.pendingInspections],
    ["Damage alerts", metrics.damagedTrailers],
    ["Temperature alerts", metrics.temperatureAlertTrailers],
    ["Not discharged", metrics.notDischargedTrailers],
  ].filter((item) => typeof item[1] === "number") as Array<[string, number]>;

  if (items.length === 0) {
    return "";
  }

  return items
    .map(([label, value]) => `<tr><td style="padding:6px 10px;border:1px solid #d1d5db;font-weight:600;">${escapeHtml(label)}</td><td style="padding:6px 10px;border:1px solid #d1d5db;">${value}</td></tr>`)
    .join("");
};

const splitSections = (body: string) => {
  const lines = body.split(/\r?\n/);
  const sections: Record<string, string[]> = {};
  const knownHeadings = new Set([
    "Operation Overview",
    "Trailer Discharge Summary",
    "Inspection Summary",
    "Damage Findings",
    "Temperature Findings",
    "Outstanding Items",
    "Final Operational Status",
  ]);
  let current = "Report";
  sections[current] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (knownHeadings.has(trimmed)) {
      current = trimmed;
      if (!sections[current]) {
        sections[current] = [];
      }
      continue;
    }

    sections[current].push(line);
  }

  return sections;
};

const buildHtmlBody = (input: SendVesselReportEmailInput) => {
  const vesselName = escapeHtml((input.vesselName ?? "Not specified").trim() || "Not specified");
  const voyage = escapeHtml((input.voyageReference ?? "Not specified").trim() || "Not specified");
  const reportDate = escapeHtml((input.reportDate ?? new Date().toLocaleString()).trim() || new Date().toLocaleString());
  const sections = splitSections(input.body);
  const metricsRows = buildSummaryMetricRows(input);

  const sectionOrder = [
    "Operation Overview",
    "Trailer Discharge Summary",
    "Inspection Summary",
    "Damage Findings",
    "Temperature Findings",
    "Outstanding Items",
    "Final Operational Status",
  ];

  const renderedSections = sectionOrder
    .filter((name) => (sections[name] ?? []).join("\n").trim().length > 0)
    .map((name) => {
      const content = (sections[name] ?? []).join("\n").trim();
      return `<section style="margin-top:18px;"><h3 style="margin:0 0 8px 0;font-size:16px;color:#0f172a;">${escapeHtml(name)}</h3><pre style="margin:0;white-space:pre-wrap;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#1f2937;">${escapeHtml(content)}</pre></section>`;
    })
    .join("");

  return [
    "<!doctype html>",
    "<html>",
    "<body style=\"margin:0;padding:24px;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#0f172a;\">",
    "<table role=\"presentation\" width=\"100%\" cellspacing=\"0\" cellpadding=\"0\" style=\"max-width:840px;margin:0 auto;background:#ffffff;border:1px solid #d1d5db;border-radius:12px;overflow:hidden;\">",
    "<tr><td style=\"padding:20px 24px;background:#0f172a;color:#ffffff;\"><p style=\"margin:0;font-size:12px;letter-spacing:0.12em;text-transform:uppercase;\">Ferryspeed TrailerHub</p><h1 style=\"margin:8px 0 0 0;font-size:22px;\">Vessel Operations Report</h1></td></tr>",
    `<tr><td style=\"padding:18px 24px;\"><p style=\"margin:0 0 8px 0;\"><strong>Vessel:</strong> ${vesselName}</p><p style=\"margin:0 0 8px 0;\"><strong>Voyage:</strong> ${voyage}</p><p style=\"margin:0;\"><strong>Report Date:</strong> ${reportDate}</p></td></tr>`,
    metricsRows
      ? `<tr><td style=\"padding:0 24px 8px 24px;\"><h2 style=\"font-size:16px;margin:0 0 10px 0;color:#0f172a;\">Operational Metrics</h2><table role=\"presentation\" cellspacing=\"0\" cellpadding=\"0\" style=\"border-collapse:collapse;width:100%;font-size:14px;color:#1f2937;\">${metricsRows}</table></td></tr>`
      : "",
    `<tr><td style=\"padding:8px 24px 24px 24px;\">${renderedSections || `<pre style=\"margin:0;white-space:pre-wrap;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#1f2937;\">${escapeHtml(input.body)}</pre>`}</td></tr>`,
    `<tr><td style=\"padding:12px 24px;background:#f8fafc;color:#64748b;font-size:12px;\">${escapeHtml(REPORT_FOOTER_LINE)}</td></tr>`,
    "</table>",
    "</body>",
    "</html>",
  ].join("");
};

export async function sendVesselReportEmail(input: SendVesselReportEmailInput) {
  try {
    const result = await sendEmail({
      subject: input.subject,
      text: input.body,
      html: buildHtmlBody(input),
      to: input.recipients,
      cc: input.cc,
      bcc: input.bcc,
    });

    return {
      gmailMessageId: result.providerMessageId,
      recipients: result.recipients,
      cc: result.cc,
      bcc: result.bcc,
      subject: result.subject,
      body: result.body,
    };
  } catch (error) {
    if (error instanceof EmailProviderError) {
      throw new VesselReportEmailError(error.message, error.status, error.kind, error.code, error.submission);
    }

    throw error;
  }
}
