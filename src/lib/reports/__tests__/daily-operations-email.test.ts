import { describe, expect, it } from "vitest";
import { buildDailyOperationsEmail } from "@/lib/reports/daily-operations-email";
import type { DailyOperationsReport } from "@/lib/reports/daily-operations-report";

const report: DailyOperationsReport = {
  reportDate: "2026-10-04",
  arrivals: 1,
  departures: 2,
  deliveries: 3,
  outstandingCollections: 4,
  compoundOccupied: 10,
  compoundCapacity: 80,
  compoundOccupancyPercent: 13,
  availableEmpty: 5,
  loaded: 6,
  maintenance: 1,
  awaitingPosition: 2,
  stoppedMoreThanThreeDays: 3,
  vesselOperations: [{ vesselName: "Huelin <Dispatch>", sailingReference: "HD&1" }],
};

describe("Daily Operations email", () => {
  it("builds escaped HTML and plain text without photos, PDF, or Direct Trailers", () => {
    const email = buildDailyOperationsEmail(report);

    expect(email.subject).toBe("Ferryspeed TrailerHub — Daily Operations Report — 04 Oct 2026");
    expect(email.text).toContain("Arrivals: 1");
    expect(email.text).toContain("Occupied: 10 / 80");
    expect(email.text).toContain("Vessel: Huelin <Dispatch>");
    expect(email.text).not.toContain("[TEST]");
    expect(email.html).toContain("Huelin &lt;Dispatch&gt;");
    expect(email.html).toContain("HD&amp;1");
    expect(email.html).not.toContain("Huelin <Dispatch>");
    expect(email.html).not.toContain("<img");
    expect(email.html.toLowerCase()).not.toContain("pdf");
    expect(email.text).not.toContain("Direct Trailers");
    expect(email.html).not.toContain("Direct Trailers");
    expect(email.text).not.toContain("Full Loads");
  });

  it("states when no vessel operations are scheduled and marks a test email", () => {
    const email = buildDailyOperationsEmail({ ...report, vesselOperations: [] }, { test: true });

    expect(email.subject.startsWith("[TEST] ")).toBe(true);
    expect(email.text.startsWith("THIS IS A TEST EMAIL.")).toBe(true);
    expect(email.text).toContain("No vessel operations scheduled.");
    expect(email.html).toContain("No vessel operations scheduled.");
    expect(email.html).toContain("THIS IS A TEST EMAIL.");
  });
});
