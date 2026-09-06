import { describe, expect, it } from "vitest";
import {
  selectOperationalDeliveriesForDay,
  selectPlannedDeliveriesForDay,
} from "@/lib/delivery-operational-day";
import { isDeliveryPendingMandatoryCollection } from "@/lib/mandatory-collections";

const TODAY = "2026-08-13";

const selectCollectionsPending = <T extends { status?: string | null }>(rows: readonly T[]) =>
  rows.filter((booking) =>
    isDeliveryPendingMandatoryCollection({
      status: booking.status ?? "",
      collected_at: null,
    }),
  );

describe("Operations Delivery rollover", () => {
  it("includes carried-forward open Deliveries and today's completed jobs in the operational Today board", () => {
    const bookings = [
      { id: "overdue-ready", status: "ready", delivery_date: "2026-08-11", delivery_time: "07:00:00", trailer_number: "FS-READY" },
      { id: "overdue-on-delivery", status: "on_delivery", delivery_date: "2026-08-12", delivery_time: "08:00:00", trailer_number: "FS-ON" },
      { id: "today-scheduled", status: "scheduled", delivery_date: TODAY, delivery_time: "09:00:00", trailer_number: "FS-TODAY" },
      { id: "today-delivered", status: "delivered", delivery_date: TODAY, delivery_time: "11:00:00", trailer_number: "FS-T-DELIV" },
      { id: "today-waiting", status: "waiting_collection", delivery_date: TODAY, delivery_time: "12:00:00", trailer_number: "FS-T-WAIT" },
      { id: "yesterday-delivered", status: "delivered", delivery_date: "2026-08-12", delivery_time: "10:00:00", trailer_number: "FS-DELIV" },
      { id: "waiting", status: "waiting_collection", delivery_date: "2026-08-12", delivery_time: "11:00:00", trailer_number: "FS-WAIT" },
      { id: "future", status: "scheduled", delivery_date: "2026-08-14", delivery_time: "09:00:00", trailer_number: "FS-FUT" },
    ];

    const todayDeliveries = selectOperationalDeliveriesForDay(bookings, TODAY);
    const deliveriesToday = todayDeliveries.length;
    const readyCount = todayDeliveries.filter((booking) => booking.status === "ready").length;
    const onDeliveryCount = todayDeliveries.filter((booking) => booking.status === "on_delivery").length;
    const collectionsPending = selectCollectionsPending(bookings);

    expect(todayDeliveries.map((booking) => booking.id)).toEqual([
      "overdue-ready",
      "overdue-on-delivery",
      "today-scheduled",
      "today-delivered",
      "today-waiting",
    ]);
    expect(deliveriesToday).toBe(5);
    expect(readyCount).toBe(1);
    expect(onDeliveryCount).toBe(1);
    expect(collectionsPending.map((booking) => booking.id)).toEqual([
      "today-delivered",
      "today-waiting",
      "yesterday-delivered",
      "waiting",
    ]);
  });

  it("keeps prior-day collection-phase statuses off the Delivery board while Collection KPIs stay all-outstanding", () => {
    const bookings = [
      { id: "open", status: "scheduled", delivery_date: "2026-08-12", delivery_time: "09:00:00", trailer_number: "FS-OPEN" },
      { id: "delivered", status: "delivered", delivery_date: "2026-08-12", delivery_time: "10:00:00", trailer_number: "FS-DELIV" },
      { id: "waiting", status: "waiting_collection", delivery_date: "2026-08-10", delivery_time: "11:00:00", trailer_number: "FS-WAIT" },
      { id: "today-waiting", status: "waiting_collection", delivery_date: TODAY, delivery_time: "12:00:00", trailer_number: "FS-T-WAIT" },
    ];

    const todayDeliveries = selectOperationalDeliveriesForDay(bookings, TODAY);
    const collectionsPending = selectCollectionsPending(bookings);

    expect(todayDeliveries.map((booking) => booking.id)).toEqual(["open", "today-waiting"]);
    expect(collectionsPending.map((booking) => booking.id)).toEqual(["delivered", "waiting", "today-waiting"]);
    expect(todayDeliveries.some((booking) => booking.id === "waiting")).toBe(false);
    expect(todayDeliveries.some((booking) => booking.id === "delivered")).toBe(false);
  });
});

describe("Operations Centre planned-today metrics", () => {
  it("keeps planned-today metrics on original planned bookings and does not convert them into overdue-work counts", () => {
    const bookings = [
      { id: "overdue", status: "scheduled", delivery_date: "2026-08-12", delivery_time: "08:00:00", trailer_number: "FS-OVER" },
      { id: "planned-delivered", status: "delivered", delivery_date: TODAY, delivery_time: "11:00:00", trailer_number: "FS-PLAN" },
      { id: "planned-cancelled", status: "cancelled", delivery_date: TODAY, delivery_time: "14:00:00", trailer_number: "FS-CANC" },
      { id: "future", status: "scheduled", delivery_date: "2026-08-14", delivery_time: "09:00:00", trailer_number: "FS-FUT" },
    ];

    const operationalBoard = selectOperationalDeliveriesForDay(bookings, TODAY);
    const plannedTodayDeliveries = selectPlannedDeliveriesForDay(bookings, TODAY).filter((booking) => booking.status !== "cancelled");

    expect(operationalBoard.map((booking) => booking.id)).toEqual(["overdue", "planned-delivered", "planned-cancelled"]);
    expect(plannedTodayDeliveries.map((booking) => booking.id)).toEqual(["planned-delivered"]);
    expect(plannedTodayDeliveries).toHaveLength(1);
    expect(operationalBoard.length).toBeGreaterThan(plannedTodayDeliveries.length);
  });

  it("does not double-count a today's waiting_collection row in planned movements", () => {
    const bookings = [
      { id: "today-waiting", status: "waiting_collection", delivery_date: TODAY, delivery_time: "12:00:00", trailer_number: "FS-T-WAIT" },
      { id: "prior-waiting", status: "waiting_collection", delivery_date: "2026-08-10", delivery_time: "11:00:00", trailer_number: "FS-WAIT" },
      { id: "overdue", status: "ready", delivery_date: "2026-08-12", delivery_time: "08:00:00", trailer_number: "FS-OVER" },
    ];

    const plannedTodayDeliveries = selectPlannedDeliveriesForDay(bookings, TODAY).filter((booking) => booking.status !== "cancelled");
    const collectionsPending = bookings.filter((booking) => booking.status === "waiting_collection");
    const plannedTodayIds = new Set(plannedTodayDeliveries.map((booking) => booking.id));
    const collectionsOutsidePlannedToday = collectionsPending.filter((booking) => !plannedTodayIds.has(booking.id));
    const plannedArrivals = 0;
    const plannedDepartures = 0;
    const totalPlannedMovements =
      plannedTodayDeliveries.length + collectionsOutsidePlannedToday.length + plannedArrivals + plannedDepartures;

    expect(plannedTodayDeliveries.map((booking) => booking.id)).toEqual(["today-waiting"]);
    expect(collectionsPending.map((booking) => booking.id)).toEqual(["today-waiting", "prior-waiting"]);
    expect(collectionsOutsidePlannedToday.map((booking) => booking.id)).toEqual(["prior-waiting"]);
    expect(totalPlannedMovements).toBe(2);
    expect(selectOperationalDeliveriesForDay(bookings, TODAY).map((booking) => booking.id)).toEqual(["overdue", "today-waiting"]);
  });
});
