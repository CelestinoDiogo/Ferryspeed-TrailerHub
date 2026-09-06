import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  isDeliveryReservationReactivation,
  mapDeliveryReservationRpcError,
} from "@/lib/delivery-booking-availability";
import {
  TRAILER_ACTIVE_EXPORT_ALLOCATION_MESSAGE,
  TrailerJobConflictError,
} from "@/lib/trailer-job-eligibility";
import { TRAILER_ACTIVE_DELIVERY_BOOKING_MESSAGE } from "@/lib/delivery-booking-availability";

const read = (relative: string) => readFileSync(path.resolve(process.cwd(), relative), "utf8");

const migration070 = read("supabase/migrations/070_export_allocation_create_guard.sql");
const migration071 = read("supabase/migrations/071_trailer_request_awaiting_position.sql");
const migration072 = read("supabase/migrations/072_delivery_reservation_concurrency.sql");
const migration064 = read("supabase/migrations/064_trailer_requests.sql");
const harness = read("supabase/manual/072_delivery_reservation_concurrency_harness.sql");

describe("072 Delivery reservation SQL", () => {
  it("adds create/reactivate RPCs, unique index, trigger, and export assign RPC", () => {
    expect(migration072).toContain("create or replace function public.create_delivery_booking");
    expect(migration072).toContain("create or replace function public.reactivate_delivery_booking");
    expect(migration072).toContain("create or replace function public.assign_export_allocation_trailer");
    expect(migration072).toContain("idx_delivery_bookings_one_active_per_trailer");
    expect(migration072).toContain("delivery_bookings_reservation_guard");
    expect(migration072).toContain("lock_trailer_for_job_reservation");
    expect(migration072).toContain("for update");
    expect(migration072).toContain("status not in ('collected', 'cancelled')");
  });

  it("fail-closes on duplicate active Deliveries and does not delete or merge rows", () => {
    expect(migration072).toContain("BLOCKED: multiple active delivery_bookings exist");
    expect(migration072).toContain("No rows were deleted or merged");
    expect(migration072).not.toContain("delete from public.delivery_bookings");
  });

  it("skips collected/cancelled and same-booking lifecycle in the trigger", () => {
    expect(migration072).toContain("if not public.is_reserving_delivery_booking_status(new.status)");
    expect(migration072).toContain("v_becoming_reservation");
    expect(migration072).toContain("same-booking lifecycle");
  });

  it("does not rewrite 070, 071, Compound, or Stock Check", () => {
    expect(migration072).toContain("Does not edit 063, 065, 067, 068, 069, 070, or 071 in place");
    expect(migration070).not.toContain("create_delivery_booking");
    expect(migration071).not.toContain("create_delivery_booking");
    expect(migration071).toContain("is_stock_check_expected_trailer");
    expect(migration071).toContain("is_trailer_available_for_new_export_allocation");
  });

  it("locks down search_path and grants", () => {
    expect(migration072).toContain("security definer");
    expect(migration072).toContain("set search_path = pg_catalog, public");
    expect(migration072).toContain("revoke execute on function public.create_delivery_booking");
    expect(migration072).toContain("grant execute on function public.create_delivery_booking");
    expect(migration072).toContain("revoke execute on function public.lock_trailer_for_job_reservation(uuid) from authenticated");
  });
});

describe("072 application writers", () => {
  it("creates Deliveries through the reservation RPC", () => {
    const helper = read("src/lib/delivery-booking-availability.ts");
    const api = read("src/app/api/deliveries/route.ts");
    const newPage = read("src/app/dashboard/deliveries/new/page.tsx");
    expect(helper).toContain('rpc("create_delivery_booking"');
    expect(helper).not.toContain(".insert({");
    expect(api).toContain("createDeliveryBookingIfTrailerAvailable");
    expect(newPage).toContain("createDeliveryBookingIfTrailerAvailable");
  });

  it("reactivates released Deliveries through SQL before lifecycle/direct status writes", () => {
    const detail = read("src/app/dashboard/deliveries/[id]/page.tsx");
    const list = read("src/app/dashboard/deliveries/page.tsx");
    const operations = read("src/app/dashboard/operations/page.tsx");
    expect(detail).toContain("isDeliveryReservationReactivation");
    expect(detail).toContain("reactivateDeliveryBooking");
    expect(list).toContain("isDeliveryReservationReactivation");
    expect(list).toContain("reactivateDeliveryBooking");
    expect(operations).toContain("isDeliveryReservationReactivation");
    expect(operations).toContain("reactivateDeliveryBooking");
    expect(isDeliveryReservationReactivation("collected", "scheduled")).toBe(true);
    expect(isDeliveryReservationReactivation("scheduled", "ready")).toBe(false);
  });

  it("assigns Export trailers through SQL", () => {
    const assign = read("src/lib/operations/assign-export-allocation-trailer.ts");
    expect(assign).toContain('rpc("assign_export_allocation_trailer"');
    expect(migration072).toContain("perform public.assert_trailer_available_for_new_export_allocation");
    expect(migration072).toContain("from public.trailers t");
    expect(migration072).toContain("for update");
  });

  it("keeps Trailer Request allocate on the shared trailer lock", () => {
    const allocateStart = migration064.indexOf("create or replace function public.allocate_trailer_request_line");
    const allocateSql = migration064.slice(allocateStart, migration064.indexOf("$$;", allocateStart) + 3);
    expect(allocateSql).toContain("from public.trailers t");
    expect(allocateSql).toContain("for update");
    expect(allocateSql).toContain("is_trailer_assignable_on_trailer_request_board");
    expect(allocateSql).toContain("insert into public.export_allocations");
    expect(read("src/lib/operations/trailer-request-actions.ts")).toContain("allocate_trailer_request_line");
    expect(read("src/lib/operations/trailer-request-actions.ts")).not.toContain("create_export_allocation");
  });

  it("blocks Driver Mobile from reactivating a released booking via fallback update", () => {
    const driverMobile = read("src/lib/driver-mobile-service.ts");
    expect(driverMobile).toContain("isDeliveryReservationReactivation");
    expect(driverMobile).toContain("Driver Mobile cannot reactivate a released delivery booking.");
  });
});

describe("072 error mapping", () => {
  it("maps Export and Delivery reservation conflicts", () => {
    expect(mapDeliveryReservationRpcError("This trailer already has an active export allocation.")).toBeInstanceOf(
      TrailerJobConflictError,
    );
    expect(mapDeliveryReservationRpcError("This trailer already has an active export allocation.").message).toBe(
      TRAILER_ACTIVE_EXPORT_ALLOCATION_MESSAGE,
    );
    expect(mapDeliveryReservationRpcError("This trailer already has an active delivery booking.").message).toBe(
      TRAILER_ACTIVE_DELIVERY_BOOKING_MESSAGE,
    );
  });
});

describe("072 true concurrency harness", () => {
  it("documents two-session cases and does not claim mock tests are race-safe", () => {
    expect(harness).toContain("CASE A");
    expect(harness).toContain("CASE B");
    expect(harness).toContain("CASE C");
    expect(harness).toContain("CASE D");
    expect(harness).toContain("CASE E");
    expect(harness).toContain("exactly one");
    expect(harness).toContain("NOT run by Vitest");
    expect(harness).toContain("Dual-active final state is a FAIL");
  });
});
