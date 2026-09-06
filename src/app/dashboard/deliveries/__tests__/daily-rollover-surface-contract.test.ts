import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (relative: string) => readFileSync(path.resolve(process.cwd(), relative), "utf8");

describe("Delivery daily rollover surface contracts", () => {
  it("uses the shared operational helper on Desktop Deliveries, Operations, and Operations Centre", () => {
    const deliveries = read("src/app/dashboard/deliveries/page.tsx");
    const operations = read("src/app/dashboard/operations/page.tsx");
    const operationsCentre = read("src/app/dashboard/operations-centre/page.tsx");

    expect(deliveries).toContain('from "@/lib/delivery-operational-day"');
    expect(deliveries).toContain("selectOperationalDeliveriesForDay(bookings, today)");
    expect(deliveries).toContain("formatOperationalDeliveryOverdueBadge");
    expect(deliveries).toContain("Carried forward");

    expect(operations).toContain("selectOperationalDeliveriesForDay(enrichedBookings, todayKey)");
    expect(operations).not.toContain("getDateKey(b.delivery_date) === todayKey");

    expect(operationsCentre).toContain("selectOperationalDeliveriesForDay(bookings, todayKey)");
    expect(operationsCentre).toContain("selectPlannedDeliveriesForDay(bookings, todayKey)");
    expect(operationsCentre).toContain("collectionsOutsidePlannedToday");
    expect(operationsCentre).toContain("isDeliveryPendingMandatoryCollection");
    expect(operationsCentre).not.toContain("getDateKey(b.delivery_date) === todayKey && b.status !== \"cancelled\"");
  });

  it("carries forward only open Delivery statuses from prior days and keeps today's board inclusive", () => {
    const helper = read("src/lib/delivery-operational-day.ts");
    expect(helper).toContain('export const OPEN_DELIVERY_OPERATIONAL_STATUSES = ["scheduled", "ready", "on_delivery"] as const');
    expect(helper).toContain("if (deliveryDateKey === selectedDayKey)");
    expect(helper).toContain("deliveryDateKey < selectedDayKey && isOpenDeliveryOperationalStatus(booking.status)");
  });

  it("keeps Dashboard planned Today, Calendar day predicates, History, and Operational Summary exact-date", () => {
    const dashboard = read("src/components/dashboard/trailer-dashboard.tsx");
    const calendar = read("src/app/dashboard/calendar/page.tsx");
    const historicalListsQuery = read("src/lib/reports/historical-lists-query.ts");
    const operationalSummary = read("src/lib/reports/operational-summary.ts");
    const historicalLists = read("src/lib/reports/historical-lists.ts");

    expect(dashboard).toContain('.eq("delivery_date", todayKey!)');
    expect(dashboard).not.toContain("selectOperationalDeliveriesForDay");

    expect(calendar).toContain('.eq("delivery_date", todayKey)');
    expect(calendar).toContain('.eq("delivery_date", tomorrowKey)');
    expect(calendar).toContain('.gte("delivery_date", rangeStart)');
    expect(calendar).toContain('.lte("delivery_date", rangeEnd)');
    expect(calendar).not.toContain("selectOperationalDeliveriesForDay");

    expect(historicalListsQuery).toContain('.not("delivered_at", "is", null)');
    expect(historicalListsQuery).toContain('.gte("delivered_at", fromIso)');
    expect(historicalLists).toContain("delivery_bookings.delivered_at");
    expect(operationalSummary).toContain("const occurredAt = (row.delivered_at ?? \"\").trim()");
  });

  it("does not add reservation, Export, Compound, or Driver Mobile query changes", () => {
    const helper = read("src/lib/delivery-operational-day.ts");
    const driverMobile = read("src/lib/driver-mobile-service.ts");
    const collections = read("src/components/operations/mandatory-collections-workboard.tsx");

    expect(helper).not.toContain("create_delivery_booking");
    expect(helper).not.toContain("reactivate_delivery_booking");
    expect(helper).not.toContain("compound_position");
    expect(helper).not.toContain("export_allocations");

    expect(driverMobile).not.toContain("selectOperationalDeliveriesForDay");
    expect(driverMobile).toContain('.eq("driver_id", driver.id)');
    expect(collections).not.toContain("selectOperationalDeliveriesForDay");
  });
});
