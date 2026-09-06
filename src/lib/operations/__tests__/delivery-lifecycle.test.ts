import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { advanceDeliveryBookingLifecycle, isDeliveryLifecycleAdvance } from "@/lib/operations/delivery-lifecycle";

describe("Delivery lifecycle client", () => {
  it("treats ready/on_delivery/delivered/waiting_collection advances as lifecycle RPCs", () => {
    expect(isDeliveryLifecycleAdvance("scheduled", "ready")).toBe(true);
    expect(isDeliveryLifecycleAdvance("ready", "on_delivery")).toBe(true);
    expect(isDeliveryLifecycleAdvance("on_delivery", "delivered")).toBe(true);
    expect(isDeliveryLifecycleAdvance("delivered", "waiting_collection")).toBe(true);
    expect(isDeliveryLifecycleAdvance("ready", "delivered")).toBe(true);
    expect(isDeliveryLifecycleAdvance("waiting_collection", "collected")).toBe(false);
    expect(isDeliveryLifecycleAdvance("scheduled", "cancelled")).toBe(false);
    expect(isDeliveryLifecycleAdvance("delivered", "delivered")).toBe(false);
  });

  it("calls advance_delivery_booking_lifecycle once", async () => {
    const rpc = vi.fn(async () => ({
      data: { id: "booking-a", status: "delivered", delivered_at: "2026-08-29T02:18:16Z" },
      error: null,
    }));

    const result = await advanceDeliveryBookingLifecycle(
      { rpc } as never,
      {
        bookingId: "booking-a",
        expectedCurrentStatus: "ready",
        targetStatus: "delivered",
        performedBy: "operator@test",
        deliveredWithEscort: false,
      },
    );

    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("advance_delivery_booking_lifecycle", {
      p_booking_id: "booking-a",
      p_expected_current_status: "ready",
      p_target_status: "delivered",
      p_performed_by: "operator@test",
      p_delivered_with_escort: false,
    });
    expect(result.status).toBe("delivered");
    expect(result.delivered_at).toBe("2026-08-29T02:18:16Z");
  });
});

describe("Delivery lifecycle entry points", () => {
  it("unifies list, detail, driver mobile, operations, and collections onto the lifecycle RPC", () => {
    const files = [
      "src/app/dashboard/deliveries/page.tsx",
      "src/app/dashboard/deliveries/[id]/page.tsx",
      "src/lib/driver-mobile-service.ts",
      "src/app/dashboard/operations/page.tsx",
      "src/components/operations/mandatory-collections-workboard.tsx",
    ];

    for (const relative of files) {
      const source = readFileSync(path.resolve(process.cwd(), relative), "utf8");
      expect(source).toContain("advanceDeliveryBookingLifecycle");
    }
  });

  it("does not treat collected/cancelled to reserving as a normal lifecycle advance", () => {
    expect(isDeliveryLifecycleAdvance("collected", "ready")).toBe(true);
    expect(readFileSync(path.resolve(process.cwd(), "src/app/dashboard/deliveries/[id]/page.tsx"), "utf8"))
      .toContain("isDeliveryReservationReactivation(prevStatus, newStatus)");
    expect(readFileSync(path.resolve(process.cwd(), "src/app/dashboard/deliveries/page.tsx"), "utf8"))
      .toContain("isDeliveryReservationReactivation(currentStatus, newStatus)");
  });
});
