import { REPORT_FOOTER_LINE } from "@/lib/print/report-branding";
import type { DailyOperationsReport } from "@/lib/reports/daily-operations-report";
import { formatGuernseyReportDateLabel } from "@/lib/reports/guernsey-date";

export const DAILY_OPERATIONS_TEST_BANNER = "THIS IS A TEST EMAIL. It is not the automatic Production Daily Operations Report.";

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const metricRow = (label: string, value: string | number) => `${label}: ${value}`;

export const buildDailyOperationsSubject = (report: DailyOperationsReport, options: { test?: boolean } = {}) => {
  const subject = `Ferryspeed TrailerHub — Daily Operations Report — ${formatGuernseyReportDateLabel(report.reportDate)}`;
  return options.test ? `[TEST] ${subject}` : subject;
};

export const buildDailyOperationsText = (report: DailyOperationsReport, options: { test?: boolean } = {}) => {
  const vesselLines =
    report.vesselOperations.length === 0
      ? ["No vessel operations scheduled."]
      : report.vesselOperations.flatMap((operation, index) => [
          ...(index > 0 ? [""] : []),
          `Vessel: ${operation.vesselName}`,
          `Sailing reference: ${operation.sailingReference}`,
        ]);

  const lines = [
    ...(options.test ? [DAILY_OPERATIONS_TEST_BANNER, ""] : []),
    "FERRYSPEED TRAILERHUB",
    "Daily Operations Report",
    `Report date: ${formatGuernseyReportDateLabel(report.reportDate)}`,
    "",
    "MOVEMENTS TODAY",
    metricRow("Arrivals", report.arrivals),
    metricRow("Departures", report.departures),
    metricRow("Deliveries", report.deliveries),
    metricRow("Outstanding collections", report.outstandingCollections),
    "",
    "COMPOUND",
    metricRow("Occupied", `${report.compoundOccupied} / ${report.compoundCapacity}`),
    metricRow("Occupancy", `${report.compoundOccupancyPercent}%`),
    metricRow("Available empty", report.availableEmpty),
    metricRow("Loaded", report.loaded),
    metricRow("Maintenance", report.maintenance),
    metricRow("Awaiting position", report.awaitingPosition),
    metricRow("Stopped more than 3 days", report.stoppedMoreThanThreeDays),
    "",
    "VESSEL OPERATIONS TODAY",
    ...vesselLines,
    "",
    REPORT_FOOTER_LINE,
  ];

  return lines.join("\n");
};

const htmlMetric = (label: string, value: string) =>
  `<tr><td style="padding:6px 10px;border:1px solid #d1d5db;font-weight:600;">${escapeHtml(label)}</td><td style="padding:6px 10px;border:1px solid #d1d5db;">${escapeHtml(value)}</td></tr>`;

export const buildDailyOperationsHtml = (report: DailyOperationsReport, options: { test?: boolean } = {}) => {
  const movementRows = [
    htmlMetric("Arrivals", String(report.arrivals)),
    htmlMetric("Departures", String(report.departures)),
    htmlMetric("Deliveries", String(report.deliveries)),
    htmlMetric("Outstanding collections", String(report.outstandingCollections)),
  ].join("");
  const compoundRows = [
    htmlMetric("Occupied", `${report.compoundOccupied} / ${report.compoundCapacity}`),
    htmlMetric("Occupancy", `${report.compoundOccupancyPercent}%`),
    htmlMetric("Available empty", String(report.availableEmpty)),
    htmlMetric("Loaded", String(report.loaded)),
    htmlMetric("Maintenance", String(report.maintenance)),
    htmlMetric("Awaiting position", String(report.awaitingPosition)),
    htmlMetric("Stopped more than 3 days", String(report.stoppedMoreThanThreeDays)),
  ].join("");
  const vesselBlock =
    report.vesselOperations.length === 0
      ? `<p style="margin:0;">${escapeHtml("No vessel operations scheduled.")}</p>`
      : report.vesselOperations
          .map(
            (operation) =>
              `<p style="margin:0 0 8px 0;"><strong>Vessel:</strong> ${escapeHtml(operation.vesselName)}<br><strong>Sailing reference:</strong> ${escapeHtml(operation.sailingReference)}</p>`,
          )
          .join("");
  const testBanner = options.test
    ? `<p style="margin:0 0 16px 0;padding:10px 12px;background:#fef3c7;border:1px solid #f59e0b;font-weight:700;">${escapeHtml(DAILY_OPERATIONS_TEST_BANNER)}</p>`
    : "";

  return [
    "<!doctype html>",
    "<html>",
    "<body style=\"margin:0;padding:24px;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#0f172a;\">",
    "<table role=\"presentation\" width=\"100%\" cellspacing=\"0\" cellpadding=\"0\" style=\"max-width:720px;margin:0 auto;background:#ffffff;border:1px solid #d1d5db;border-radius:12px;\">",
    "<tr><td style=\"padding:20px 24px;background:#0f172a;color:#ffffff;\"><p style=\"margin:0;font-size:12px;letter-spacing:0.12em;text-transform:uppercase;\">Ferryspeed TrailerHub</p><h1 style=\"margin:8px 0 0 0;font-size:22px;\">Daily Operations Report</h1></td></tr>",
    `<tr><td style="padding:18px 24px;">${testBanner}<p style="margin:0 0 16px 0;"><strong>Report date:</strong> ${escapeHtml(formatGuernseyReportDateLabel(report.reportDate))}</p>`,
    `<h2 style="margin:0 0 8px 0;font-size:16px;">Movements today</h2><table role="presentation" cellspacing="0" cellpadding="0" style="border-collapse:collapse;width:100%;font-size:14px;">${movementRows}</table>`,
    `<h2 style="margin:18px 0 8px 0;font-size:16px;">Compound</h2><table role="presentation" cellspacing="0" cellpadding="0" style="border-collapse:collapse;width:100%;font-size:14px;">${compoundRows}</table>`,
    `<h2 style="margin:18px 0 8px 0;font-size:16px;">Vessel operations today</h2>${vesselBlock}`,
    `</td></tr><tr><td style="padding:12px 24px;background:#f8fafc;color:#64748b;font-size:12px;">${escapeHtml(REPORT_FOOTER_LINE)}</td></tr>`,
    "</table></body></html>",
  ].join("");
};

export const buildDailyOperationsEmail = (report: DailyOperationsReport, options: { test?: boolean } = {}) => ({
  subject: buildDailyOperationsSubject(report, options),
  text: buildDailyOperationsText(report, options),
  html: buildDailyOperationsHtml(report, options),
});
