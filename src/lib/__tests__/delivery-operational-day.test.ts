import { describe, expect, it } from "vitest";
import {
  belongsToOperationalDeliveryDay,
  compareOperationalDeliveries,
  formatOperationalDeliveryOverdueBadge,
  getOperationalDeliveryOverdueDays,
  isOpenDeliveryOperationalStatus,
  isOverdueOperationalDelivery,
  isPlannedOnSelectedDay,
  selectOperationalDeliveriesForDay,
  selectPlannedDeliveriesForDay,
  toDeliveryDateKey,
  type OperationalDeliveryBooking,
} from "@/lib/delivery-operational-day";

const TODAY = "2026-08-13";

const booking = (overrides: Partial<OperationalDeliveryBooking> & Pick<OperationalDeliveryBooking, "id">): OperationalDeliveryBooking => ({
  status: "scheduled",
  delivery_date: TODAY,
  delivery_time: "09:00:00",
  trailer_number: "FS1001",
  ...overrides,
});

describe("delivery operational day", () => {
  it("treats scheduled, ready, and on_delivery as open Delivery statuses", () => {
    expect(isOpenDeliveryOperationalStatus("scheduled")).toBe(true);
    expect(isOpenDeliveryOperationalStatus("ready")).toBe(true);
    expect(isOpenDeliveryOperationalStatus("on_delivery")).toBe(true);
    expect(isOpenDeliveryOperationalStatus("delivered")).toBe(false);
    expect(isOpenDeliveryOperationalStatus("waiting_collection")).toBe(false);
    expect(isOpenDeliveryOperationalStatus("collected")).toBe(false);
    expect(isOpenDeliveryOperationalStatus("cancelled")).toBe(false);
  });

  it("reads PostgreSQL DATE values as YYYY-MM-DD keys without UTC Date parsing", () => {
    expect(toDeliveryDateKey("2026-08-12")).toBe("2026-08-12");
    expect(toDeliveryDateKey("2026-08-12T23:00:00.000Z")).toBe("2026-08-12");
    expect(toDeliveryDateKey("")).toBeNull();
  });

  it("includes yesterday scheduled, ready, and on_delivery in today's board", () => {
    expect(belongsToOperationalDeliveryDay(booking({ id: "s", status: "scheduled", delivery_date: "2026-08-12" }), TODAY)).toBe(true);
    expect(belongsToOperationalDeliveryDay(booking({ id: "r", status: "ready", delivery_date: "2026-08-12" }), TODAY)).toBe(true);
    expect(belongsToOperationalDeliveryDay(booking({ id: "o", status: "on_delivery", delivery_date: "2026-08-12" }), TODAY)).toBe(true);
  });

  it("excludes yesterday delivered, waiting_collection, collected, and cancelled", () => {
    expect(belongsToOperationalDeliveryDay(booking({ id: "d", status: "delivered", delivery_date: "2026-08-12" }), TODAY)).toBe(false);
    expect(belongsToOperationalDeliveryDay(booking({ id: "w", status: "waiting_collection", delivery_date: "2026-08-12" }), TODAY)).toBe(false);
    expect(belongsToOperationalDeliveryDay(booking({ id: "c", status: "collected", delivery_date: "2026-08-12" }), TODAY)).toBe(false);
    expect(belongsToOperationalDeliveryDay(booking({ id: "x", status: "cancelled", delivery_date: "2026-08-12" }), TODAY)).toBe(false);
  });

  it("keeps today's bookings visible in every Delivery status", () => {
    expect(belongsToOperationalDeliveryDay(booking({ id: "s", status: "scheduled" }), TODAY)).toBe(true);
    expect(belongsToOperationalDeliveryDay(booking({ id: "r", status: "ready" }), TODAY)).toBe(true);
    expect(belongsToOperationalDeliveryDay(booking({ id: "o", status: "on_delivery" }), TODAY)).toBe(true);
    expect(belongsToOperationalDeliveryDay(booking({ id: "d", status: "delivered" }), TODAY)).toBe(true);
    expect(belongsToOperationalDeliveryDay(booking({ id: "w", status: "waiting_collection" }), TODAY)).toBe(true);
    expect(belongsToOperationalDeliveryDay(booking({ id: "c", status: "collected" }), TODAY)).toBe(true);
    expect(belongsToOperationalDeliveryDay(booking({ id: "x", status: "cancelled" }), TODAY)).toBe(true);
  });

  it("does not show a future scheduled Delivery early", () => {
    const future = booking({ id: "future", status: "scheduled", delivery_date: "2026-08-14" });
    expect(belongsToOperationalDeliveryDay(future, TODAY)).toBe(false);
    expect(isOverdueOperationalDelivery(future, TODAY)).toBe(false);
    expect(getOperationalDeliveryOverdueDays(future, TODAY)).toBeNull();
  });

  it("marks only prior-day open Deliveries as overdue", () => {
    const oneDay = booking({ id: "one", delivery_date: "2026-08-12" });
    const multiDay = booking({ id: "multi", delivery_date: "2026-08-10" });
    const onTime = booking({ id: "today", delivery_date: TODAY });
    const todayDelivered = booking({ id: "today-delivered", status: "delivered", delivery_date: TODAY });

    expect(isOverdueOperationalDelivery(oneDay, TODAY)).toBe(true);
    expect(getOperationalDeliveryOverdueDays(oneDay, TODAY)).toBe(1);
    expect(formatOperationalDeliveryOverdueBadge(1)).toBe("Overdue 1d");

    expect(getOperationalDeliveryOverdueDays(multiDay, TODAY)).toBe(3);
    expect(formatOperationalDeliveryOverdueBadge(3)).toBe("Overdue 3d");

    expect(isOverdueOperationalDelivery(onTime, TODAY)).toBe(false);
    expect(getOperationalDeliveryOverdueDays(onTime, TODAY)).toBeNull();
    expect(isOverdueOperationalDelivery(todayDelivered, TODAY)).toBe(false);
    expect(getOperationalDeliveryOverdueDays(todayDelivered, TODAY)).toBeNull();
  });

  it("counts an overdue Delivery once regardless of elapsed days", () => {
    const rows = [
      booking({ id: "overdue-3d", status: "ready", delivery_date: "2026-08-10", delivery_time: "08:00:00" }),
    ];

    expect(selectOperationalDeliveriesForDay(rows, TODAY)).toHaveLength(1);
    expect(selectOperationalDeliveriesForDay(rows, TODAY)[0]?.id).toBe("overdue-3d");
  });

  it("keeps today's delivered, waiting_collection, collected, and cancelled in print-style board counts", () => {
    const rows = [
      booking({ id: "today-delivered", status: "delivered", delivery_date: TODAY, delivery_time: "11:00:00" }),
      booking({ id: "today-waiting", status: "waiting_collection", delivery_date: TODAY, delivery_time: "12:00:00" }),
      booking({ id: "today-collected", status: "collected", delivery_date: TODAY, delivery_time: "13:00:00" }),
      booking({ id: "yesterday-delivered", status: "delivered", delivery_date: "2026-08-12", delivery_time: "09:00:00" }),
    ];

    const board = selectOperationalDeliveriesForDay(rows, TODAY);
    expect(board.filter((row) => row.status === "delivered")).toHaveLength(1);
    expect(board.filter((row) => row.status === "waiting_collection")).toHaveLength(1);
    expect(board.filter((row) => row.status === "collected")).toHaveLength(1);
    expect(board.map((row) => row.id)).toEqual(["today-delivered", "today-waiting", "today-collected"]);
  });

  it("sorts oldest overdue first, then overdue before today's timed work including completed jobs", () => {
    const oldestOverdue = booking({
      id: "oldest",
      status: "scheduled",
      delivery_date: "2026-08-10",
      delivery_time: "16:00:00",
      trailer_number: "FS-OLD",
    });
    const newerOverdue = booking({
      id: "newer-overdue",
      status: "ready",
      delivery_date: "2026-08-12",
      delivery_time: "07:00:00",
      trailer_number: "FS-NEW",
    });
    const todayMorning = booking({
      id: "today-am",
      status: "delivered",
      delivery_date: TODAY,
      delivery_time: "08:00:00",
      trailer_number: "FS-TODAY",
    });

    const sorted = selectOperationalDeliveriesForDay([todayMorning, newerOverdue, oldestOverdue], TODAY);
    expect(sorted.map((row) => row.id)).toEqual(["oldest", "newer-overdue", "today-am"]);
  });

  it("sorts today's jobs by delivery_time with null times last", () => {
    const later = booking({ id: "later", delivery_time: "14:00:00", trailer_number: "FS-B" });
    const earlier = booking({ id: "earlier", delivery_time: "09:30:00", trailer_number: "FS-A" });
    const untimed = booking({ id: "untimed", delivery_time: null, trailer_number: "FS-C" });

    const sorted = selectOperationalDeliveriesForDay([later, untimed, earlier], TODAY);
    expect(sorted.map((row) => row.id)).toEqual(["earlier", "later", "untimed"]);
  });

  it("uses trailer number as a stable tie-break", () => {
    const bravo = booking({ id: "bravo", trailer_number: "FS-BRAVO", delivery_time: "10:00:00" });
    const alpha = booking({ id: "alpha", trailer_number: "FS-ALPHA", delivery_time: "10:00:00" });

    expect(compareOperationalDeliveries(bravo, alpha, TODAY)).toBeGreaterThan(0);
    expect(selectOperationalDeliveriesForDay([bravo, alpha], TODAY).map((row) => row.id)).toEqual(["alpha", "bravo"]);
  });

  it("does not mutate the original delivery_date while filtering or sorting", () => {
    const original = booking({
      id: "immutable",
      status: "scheduled",
      delivery_date: "2026-08-11",
      delivery_time: "11:00:00",
    });
    const source = [original];

    const selected = selectOperationalDeliveriesForDay(source, TODAY);
    selected.sort((left, right) => compareOperationalDeliveries(right, left, TODAY));

    expect(original.delivery_date).toBe("2026-08-11");
    expect(source[0]?.delivery_date).toBe("2026-08-11");
    expect(selected[0]?.delivery_date).toBe("2026-08-11");
  });

  it("keeps planned-today metrics exact-date and separate from carried-forward work", () => {
    const overdue = booking({ id: "overdue", status: "scheduled", delivery_date: "2026-08-12" });
    const planned = booking({ id: "planned", status: "delivered", delivery_date: TODAY });
    const future = booking({ id: "future", status: "scheduled", delivery_date: "2026-08-14" });

    expect(isPlannedOnSelectedDay(overdue, TODAY)).toBe(false);
    expect(isPlannedOnSelectedDay(planned, TODAY)).toBe(true);
    expect(selectPlannedDeliveriesForDay([overdue, planned, future], TODAY).map((row) => row.id)).toEqual(["planned"]);
  });
});
