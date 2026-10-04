import { VESSEL_OPERATIONAL_TIMEZONE } from "@/lib/vessel-operations";

export const GUERNSEY_TIME_ZONE = VESSEL_OPERATIONAL_TIMEZONE;

const guernseyDateKeyFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: GUERNSEY_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const guernseyDateLabelFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  day: "2-digit",
  month: "short",
  year: "numeric",
});

export const guernseyDateKey = (date: Date = new Date()) => guernseyDateKeyFormatter.format(date);

export const toGuernseyDateKey = (value?: string | null): string | null => {
  const trimmed = (value ?? "").trim();
  if (!trimmed) {
    return null;
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return trimmed.slice(0, 10) || null;
  }

  return guernseyDateKey(parsed);
};

export const formatGuernseyReportDateLabel = (dateKey: string) => {
  const match = dateKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    return dateKey;
  }

  const utcNoon = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12));
  return guernseyDateLabelFormatter.format(utcNoon).replace(/\u00a0/g, " ");
};
