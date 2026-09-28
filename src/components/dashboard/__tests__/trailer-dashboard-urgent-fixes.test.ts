import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(path.resolve(process.cwd(), "src/components/dashboard/trailer-dashboard.tsx"), "utf8");

describe("dashboard urgent-fix contracts", () => {
  it("counts vessel operations today with the shared expected-arrival helper", () => {
    expect(source).toContain("isVesselOperationScheduledOnLocalDate(operation, todayKey)");
    expect(source).toContain("getLocalDateInputValue()");
    expect(source).not.toContain("getDateKey(operation.actual_arrival_at)");
  });

  it("passes only damage and temperature alerts to the dashboard panel", () => {
    expect(source).toContain("isDashboardSafetyAlert");
    expect(source).toContain("activeAlerts={dashboardSafetyAlerts}");
    expect(source).toContain("Trailers Stopped");
    expect(source).toContain("/dashboard/reports/stopped-trailers");
    expect(source).toContain("loadStoppedCompoundTrailers");
    expect(source).not.toContain("buildStoppedCompoundTrailers");
    expect(source).not.toContain("activeAlerts={operationalAlerts}");
  });

  it("does not cap today's deliveries count at 5 and uses local operational dates for arrivals and departures", () => {
    expect(source).toContain("toOperationalLocalDateKey(item.arrival_date)");
    expect(source).toContain("toOperationalLocalDateKey(item.departure_date)");
    expect(source).toContain("fetchAllPagedRows");
    expect(source).not.toContain(".limit(5)");
    expect(source).not.toContain("toISOString().split(\"T\")[0]");
  });

  it("counts Maintenance from operational_status, not load_status leftovers", () => {
    expect(source).toContain("isMaintenanceOperationalStatus(item.operational_status)");
    expect(source).toContain("Available Empty");
  });

  it("counts delivered and waiting_collection deliveries in the Collections outstanding KPI", () => {
    expect(source).toContain('.in("status", ["on_delivery", "waiting_collection", "delivered"])');
    expect(source).toContain("isDeliveryPendingMandatoryCollection");
    expect(source).toContain("collected_at");
  });
});
