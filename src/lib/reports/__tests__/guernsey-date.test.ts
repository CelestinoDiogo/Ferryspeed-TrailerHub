import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { formatGuernseyReportDateLabel, guernseyDateKey, GUERNSEY_TIME_ZONE, toGuernseyDateKey } from "@/lib/reports/guernsey-date";
import { VESSEL_OPERATIONAL_TIMEZONE } from "@/lib/vessel-operations";

const source = readFileSync(path.resolve(process.cwd(), "src/lib/reports/guernsey-date.ts"), "utf8");

describe("Guernsey report date", () => {
  it("uses the operational Europe/Guernsey zone", () => {
    expect(GUERNSEY_TIME_ZONE).toBe("Europe/Guernsey");
    expect(GUERNSEY_TIME_ZONE).toBe(VESSEL_OPERATIONAL_TIMEZONE);
    expect(source).not.toContain("getTimezoneOffset");
    expect(source).not.toContain("toISOString");
  });

  it("keeps GMT midnight on the same calendar date", () => {
    expect(guernseyDateKey(new Date("2026-01-15T00:30:00.000Z"))).toBe("2026-01-15");
    expect(guernseyDateKey(new Date("2026-01-14T23:30:00.000Z"))).toBe("2026-01-14");
  });

  it("moves BST midnight onto the Guernsey date rather than the UTC date", () => {
    expect(guernseyDateKey(new Date("2026-06-21T22:30:00.000Z"))).toBe("2026-06-21");
    expect(guernseyDateKey(new Date("2026-06-21T23:30:00.000Z"))).toBe("2026-06-22");
  });

  it("keeps both October fallback instants on the same Guernsey date", () => {
    expect(guernseyDateKey(new Date("2026-10-25T00:30:00.000Z"))).toBe("2026-10-25");
    expect(guernseyDateKey(new Date("2026-10-25T01:30:00.000Z"))).toBe("2026-10-25");
  });

  it("formats a calendar report date without shifting the day", () => {
    expect(formatGuernseyReportDateLabel("2026-10-04")).toBe("04 Oct 2026");
  });

  it("keeps stored date-only values and places timestamps on the Guernsey calendar date", () => {
    expect(toGuernseyDateKey("2026-10-04")).toBe("2026-10-04");
    expect(toGuernseyDateKey("2026-01-15T00:30:00.000Z")).toBe("2026-01-15");
    expect(toGuernseyDateKey("2026-01-14T23:30:00.000Z")).toBe("2026-01-14");
    expect(toGuernseyDateKey("2026-06-21T23:30:00.000Z")).toBe("2026-06-22");
    expect(toGuernseyDateKey("2026-10-24T23:30:00.000Z")).toBe("2026-10-25");
    expect(toGuernseyDateKey("2026-10-25T00:30:00.000Z")).toBe("2026-10-25");
    expect(toGuernseyDateKey("2026-10-25T01:30:00.000Z")).toBe("2026-10-25");
  });
});
