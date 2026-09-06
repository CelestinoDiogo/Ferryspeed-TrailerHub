// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { calculateCollectionAging } from "@/lib/collection-aging";
import { isDeliveryPendingMandatoryCollection } from "@/lib/mandatory-collections";

vi.mock("@/lib/supabase", () => ({ supabase: {} }));

import { generateAlerts } from "@/app/dashboard/operations/page";

const TODAY = "2026-08-13";
const read = (relative: string) => readFileSync(path.resolve(process.cwd(), relative), "utf8");

type TestBooking = {
  id: string;
  trailer_id: string;
  delivery_date: string;
  delivery_time?: string | null;
  customer?: string | null;
  escort_required: boolean;
  status: string;
  trailer_number?: string | null;
  delivered_at?: string | null;
  waiting_collection_since?: string | null;
  collection_due_date?: string | null;
};

const booking = (overrides: Partial<TestBooking> & Pick<TestBooking, "id" | "status">): TestBooking => ({
  trailer_id: `trailer-${overrides.id}`,
  delivery_date: TODAY,
  delivery_time: "10:00:00",
  customer: "Acme",
  escort_required: false,
  trailer_number: `FS-${overrides.id}`,
  ...overrides,
});

const bookings = [
  booking({ id: "scheduled", status: "scheduled" }),
  booking({ id: "ready", status: "ready" }),
  booking({ id: "on-delivery", status: "on_delivery" }),
  booking({ id: "today-delivered", status: "delivered" }),
  booking({ id: "today-waiting", status: "waiting_collection" }),
  booking({ id: "collected", status: "collected" }),
  booking({ id: "cancelled", status: "cancelled" }),
  booking({ id: "prior-delivered", status: "delivered", delivery_date: "2026-08-12" }),
  booking({ id: "prior-waiting", status: "waiting_collection", delivery_date: "2026-08-10" }),
  booking({ id: "prior-scheduled", status: "scheduled", delivery_date: "2026-08-12" }),
  booking({ id: "prior-ready", status: "ready", delivery_date: "2026-08-11" }),
  booking({ id: "prior-on-delivery", status: "on_delivery", delivery_date: "2026-08-12" }),
];

const selectCollectionsPending = <T extends { status?: string | null }>(rows: readonly T[]) =>
  rows.filter((row) =>
    isDeliveryPendingMandatoryCollection({
      status: row.status ?? "",
      collected_at: null,
    }),
  );

describe("Operations Collections Pending membership", () => {
  it("includes delivered and waiting_collection and excludes other Delivery statuses", () => {
    const collectionsPending = selectCollectionsPending(bookings);

    expect(collectionsPending.map((row) => row.id)).toEqual([
      "today-delivered",
      "today-waiting",
      "prior-delivered",
      "prior-waiting",
    ]);
    expect(new Set(collectionsPending.map((row) => row.id)).size).toBe(collectionsPending.length);
    expect(collectionsPending.some((row) => row.id === "scheduled")).toBe(false);
    expect(collectionsPending.some((row) => row.id === "ready")).toBe(false);
    expect(collectionsPending.some((row) => row.id === "on-delivery")).toBe(false);
    expect(collectionsPending.some((row) => row.id === "collected")).toBe(false);
    expect(collectionsPending.some((row) => row.id === "cancelled")).toBe(false);
  });
});

describe("Operations Delivery Overdue vs Collection follow-up", () => {
  it("classifies prior-day delivered as Collection follow-up, not Delivery Overdue", () => {
    const alerts = generateAlerts(
      [booking({ id: "prior-delivered", status: "delivered", delivery_date: "2026-08-12" })],
      [],
      TODAY,
    );

    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.title).toMatch(/^Collection (Pending|Overdue)$/);
    expect(alerts[0]?.title).not.toBe("Delivery Overdue");
    expect(alerts.filter((alert) => alert.bookingId === "prior-delivered")).toHaveLength(1);
  });

  it("classifies prior-day waiting_collection as Collection follow-up, not Delivery Overdue", () => {
    const alerts = generateAlerts(
      [booking({ id: "prior-waiting", status: "waiting_collection", delivery_date: "2026-08-10" })],
      [],
      TODAY,
    );

    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.title).toMatch(/^Collection (Pending|Overdue)$/);
    expect(alerts[0]?.title).not.toBe("Delivery Overdue");
    expect(alerts.filter((alert) => alert.bookingId === "prior-waiting")).toHaveLength(1);
  });

  it("keeps prior-day open Delivery statuses as Delivery Overdue", () => {
    const alerts = generateAlerts(
      [
        booking({ id: "prior-scheduled", status: "scheduled", delivery_date: "2026-08-12" }),
        booking({ id: "prior-ready", status: "ready", delivery_date: "2026-08-11" }),
        booking({ id: "prior-on-delivery", status: "on_delivery", delivery_date: "2026-08-12" }),
      ],
      [],
      TODAY,
    );

    expect(alerts.map((alert) => [alert.bookingId, alert.title])).toEqual([
      ["prior-scheduled", "Delivery Overdue"],
      ["prior-ready", "Delivery Overdue"],
      ["prior-on-delivery", "Delivery Overdue"],
    ]);
  });

  it("does not create both Delivery Overdue and Collection alerts for the same booking", () => {
    const alerts = generateAlerts(bookings, [], TODAY);
    const byBooking = new Map<string, string[]>();

    for (const alert of alerts) {
      if (!alert.bookingId) continue;
      const titles = byBooking.get(alert.bookingId) ?? [];
      titles.push(alert.title);
      byBooking.set(alert.bookingId, titles);
    }

    for (const [bookingId, titles] of byBooking) {
      expect(titles, bookingId).toHaveLength(1);
      const hasDeliveryOverdue = titles.includes("Delivery Overdue");
      const hasCollection = titles.some((title) => title === "Collection Pending" || title === "Collection Overdue");
      expect(hasDeliveryOverdue && hasCollection, bookingId).toBe(false);
    }
  });

  it("ages Collection follow-up with calculateCollectionAging", () => {
    const aging = calculateCollectionAging({
      delivery_date: "2026-08-12",
      delivered_at: "2026-08-12T10:00:00.000Z",
      waiting_collection_since: null,
      collection_due_date: null,
      referenceAt: "2026-08-13T10:00:00.000Z",
    });

    expect(aging.waitingSince).toBe("2026-08-12T10:00:00.000Z");
    expect(aging.waitingHours).toBe(24);

    const alerts = generateAlerts(
      [
        booking({
          id: "aged-delivered",
          status: "delivered",
          delivery_date: "2026-08-12",
          delivered_at: "2026-08-12T10:00:00.000Z",
        }),
      ],
      [],
      TODAY,
    );

    expect(alerts[0]?.description).toContain("Collection status:");
    expect(alerts[0]?.description).toMatch(/Collection status: (Green|Orange|Red)\./);
  });
});

describe("Operations Collections Pending surface contract", () => {
  it("reuses the canonical helper, workload labels, and Collections View All", () => {
    const operations = read("src/app/dashboard/operations/page.tsx");

    expect(operations).toContain("isDeliveryPendingMandatoryCollection");
    expect(operations).toContain("calculateCollectionAging");
    expect(operations).toContain("getCollectionSeverity");
    expect(operations).toContain("formatCollectionDuration");
    expect(operations).toContain("Collections Pending");
    expect(operations).toContain("Collection Pending");
    expect(operations).toContain("Collection Overdue");
    expect(operations).toContain('href="/dashboard/collections"');
    expect(operations).not.toContain('href="/dashboard/deliveries?filter=waiting"');
    expect(operations).not.toContain('allBookings.filter((b) => b.status === "waiting_collection")');
    expect(operations).not.toContain("Waiting For Collection");
  });

  it("keeps Daily Rollover, Deliveries Waiting, Calendar, Collections workboard, and Operations Centre unchanged", () => {
    const rollover = read("src/lib/delivery-operational-day.ts");
    const deliveries = read("src/app/dashboard/deliveries/page.tsx");
    const calendar = read("src/app/dashboard/calendar/page.tsx");
    const workboard = read("src/components/operations/mandatory-collections-workboard.tsx");
    const operationsCentre = read("src/app/dashboard/operations-centre/page.tsx");
    const operations = read("src/app/dashboard/operations/page.tsx");

    expect(rollover).toContain('export const OPEN_DELIVERY_OPERATIONAL_STATUSES = ["scheduled", "ready", "on_delivery"] as const');
    expect(rollover).toContain("deliveryDateKey < selectedDayKey && isOpenDeliveryOperationalStatus(booking.status)");

    expect(deliveries).toContain('} else if (filter === "waiting") {');
    expect(deliveries).toContain('filtered = bookings.filter((b) => b.status === "waiting_collection");');
    expect(deliveries).toContain("complete_delivery_customer_collection");

    expect(calendar).toContain('.eq("status", "waiting_collection")');

    expect(workboard).toContain('.in("status", ["waiting_collection", "delivered", "collected"])');

    expect(operationsCentre).toContain("isDeliveryPendingMandatoryCollection");
    expect(operationsCentre).toContain("selectOperationalDeliveriesForDay(bookings, todayKey)");

    expect(operations).not.toContain("complete_delivery_customer_collection");
    expect(operations).not.toContain("create_delivery_booking");
    expect(operations).not.toContain("advance_delivery_booking_lifecycle");
  });
});
