import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { calculateCollectionAging } from "@/lib/collection-aging";
import {
  selectOperationalDeliveriesForDay,
  selectPlannedDeliveriesForDay,
} from "@/lib/delivery-operational-day";
import { isDeliveryPendingMandatoryCollection } from "@/lib/mandatory-collections";

const TODAY = "2026-08-13";
const read = (relative: string) => readFileSync(path.resolve(process.cwd(), relative), "utf8");

const bookings = [
  { id: "scheduled", status: "scheduled", delivery_date: TODAY, delivery_time: "08:00:00", trailer_number: "FS-SCHED" },
  { id: "ready", status: "ready", delivery_date: TODAY, delivery_time: "08:30:00", trailer_number: "FS-READY" },
  { id: "on-delivery", status: "on_delivery", delivery_date: TODAY, delivery_time: "09:00:00", trailer_number: "FS-ON" },
  { id: "today-delivered", status: "delivered", delivery_date: TODAY, delivery_time: "11:00:00", trailer_number: "FS-T-DELIV" },
  { id: "today-waiting", status: "waiting_collection", delivery_date: TODAY, delivery_time: "12:00:00", trailer_number: "FS-T-WAIT" },
  { id: "collected", status: "collected", delivery_date: TODAY, delivery_time: "13:00:00", trailer_number: "FS-COLL" },
  { id: "cancelled", status: "cancelled", delivery_date: TODAY, delivery_time: "14:00:00", trailer_number: "FS-CANC" },
  { id: "prior-delivered", status: "delivered", delivery_date: "2026-08-12", delivery_time: "10:00:00", trailer_number: "FS-Y-DELIV" },
  { id: "prior-waiting", status: "waiting_collection", delivery_date: "2026-08-10", delivery_time: "11:00:00", trailer_number: "FS-Y-WAIT" },
];

const selectCollectionsPending = <T extends { status?: string | null }>(rows: readonly T[]) =>
  rows.filter((booking) =>
    isDeliveryPendingMandatoryCollection({
      status: booking.status ?? "",
      collected_at: null,
    }),
  );

const plannedMovements = <T extends { id: string; status?: string | null; delivery_date?: string | null }>(
  rows: readonly T[],
) => {
  const plannedTodayDeliveries = selectPlannedDeliveriesForDay(rows, TODAY).filter((booking) => booking.status !== "cancelled");
  const collectionsPending = selectCollectionsPending(rows);
  const plannedTodayIds = new Set(plannedTodayDeliveries.map((booking) => booking.id));
  const collectionsOutsidePlannedToday = collectionsPending.filter((booking) => !plannedTodayIds.has(booking.id));
  return {
    plannedTodayDeliveries,
    collectionsPending,
    collectionsOutsidePlannedToday,
    totalPlannedMovements: plannedTodayDeliveries.length + collectionsOutsidePlannedToday.length,
  };
};

describe("Operations Centre Collections Pending", () => {
  it("includes delivered and waiting_collection once, and excludes other Delivery statuses", () => {
    const collectionsPending = selectCollectionsPending(bookings);

    expect(collectionsPending.map((booking) => booking.id)).toEqual([
      "today-delivered",
      "today-waiting",
      "prior-delivered",
      "prior-waiting",
    ]);
    expect(new Set(collectionsPending.map((booking) => booking.id)).size).toBe(collectionsPending.length);
    expect(collectionsPending.some((booking) => booking.id === "scheduled")).toBe(false);
    expect(collectionsPending.some((booking) => booking.id === "ready")).toBe(false);
    expect(collectionsPending.some((booking) => booking.id === "on-delivery")).toBe(false);
    expect(collectionsPending.some((booking) => booking.id === "collected")).toBe(false);
    expect(collectionsPending.some((booking) => booking.id === "cancelled")).toBe(false);
  });

  it("keeps prior-day delivered off the Delivery board while including it as Collection pending", () => {
    const todayDeliveries = selectOperationalDeliveriesForDay(bookings, TODAY);
    const collectionsPending = selectCollectionsPending(bookings);

    expect(todayDeliveries.some((booking) => booking.id === "prior-delivered")).toBe(false);
    expect(collectionsPending.some((booking) => booking.id === "prior-delivered")).toBe(true);
    expect(collectionsPending.some((booking) => booking.id === "prior-waiting")).toBe(true);
  });

  it("counts today's delivered once in Total Planned Movements even though it is also Collection pending", () => {
    const { plannedTodayDeliveries, collectionsPending, collectionsOutsidePlannedToday, totalPlannedMovements } =
      plannedMovements(bookings);

    expect(plannedTodayDeliveries.some((booking) => booking.id === "today-delivered")).toBe(true);
    expect(collectionsPending.some((booking) => booking.id === "today-delivered")).toBe(true);
    expect(collectionsOutsidePlannedToday.some((booking) => booking.id === "today-delivered")).toBe(false);

    expect(plannedTodayDeliveries.some((booking) => booking.id === "today-waiting")).toBe(true);
    expect(collectionsPending.some((booking) => booking.id === "today-waiting")).toBe(true);
    expect(collectionsOutsidePlannedToday.some((booking) => booking.id === "today-waiting")).toBe(false);

    expect(collectionsOutsidePlannedToday.map((booking) => booking.id)).toEqual(["prior-delivered", "prior-waiting"]);
    expect(totalPlannedMovements).toBe(plannedTodayDeliveries.length + 2);
  });

  it("ages delivered rows with the existing collection aging helper", () => {
    const aging = calculateCollectionAging({
      delivery_date: "2026-08-12",
      delivered_at: "2026-08-12T10:00:00.000Z",
      waiting_collection_since: null,
      collection_due_date: null,
      referenceAt: "2026-08-13T10:00:00.000Z",
    });

    expect(aging.waitingSince).toBe("2026-08-12T10:00:00.000Z");
    expect(aging.waitingHours).toBe(24);
  });
});

describe("Operations Centre Collections Pending surface contract", () => {
  it("reuses the canonical Collection helper and keeps Daily Rollover, workboard, and Driver Mobile unchanged", () => {
    const operationsCentre = read("src/app/dashboard/operations-centre/page.tsx");
    const rollover = read("src/lib/delivery-operational-day.ts");
    const workboard = read("src/components/operations/mandatory-collections-workboard.tsx");
    const driverMobile = read("src/lib/driver-mobile-service.ts");

    expect(operationsCentre).toContain("isDeliveryPendingMandatoryCollection");
    expect(operationsCentre).toContain("calculateCollectionAging");
    expect(operationsCentre).not.toContain('bookings.filter((b) => b.status === "waiting_collection")');
    expect(operationsCentre).not.toContain("advanceDeliveryBookingLifecycle");
    expect(operationsCentre).not.toContain("complete_delivery_customer_collection");
    expect(operationsCentre).not.toContain("create_delivery_booking");
    expect(operationsCentre).not.toContain("reactivate_delivery_booking");

    expect(rollover).toContain('export const OPEN_DELIVERY_OPERATIONAL_STATUSES = ["scheduled", "ready", "on_delivery"] as const');
    expect(rollover).toContain("deliveryDateKey < selectedDayKey && isOpenDeliveryOperationalStatus(booking.status)");

    expect(workboard).toContain('.in("status", ["waiting_collection", "delivered", "collected"])');
    expect(driverMobile).not.toContain("isDeliveryPendingMandatoryCollection");
  });
});
