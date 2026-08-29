import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

type LifecycleSupabase = SupabaseClient<Database>;

export const DELIVERY_LIFECYCLE_STATUSES = [
  "scheduled",
  "ready",
  "on_delivery",
  "delivered",
  "waiting_collection",
  "collected",
  "cancelled",
] as const;

export type DeliveryLifecycleStatus = (typeof DELIVERY_LIFECYCLE_STATUSES)[number];

const LIFECYCLE_TARGETS = new Set(["ready", "on_delivery", "delivered", "waiting_collection"]);

export function isDeliveryLifecycleAdvance(
  currentStatus: string | null | undefined,
  targetStatus: string | null | undefined,
) {
  const current = (currentStatus ?? "").trim().toLowerCase();
  const target = (targetStatus ?? "").trim().toLowerCase();
  if (!current || !target || current === target) {
    return false;
  }

  return LIFECYCLE_TARGETS.has(target);
}

export async function advanceDeliveryBookingLifecycle(
  supabase: LifecycleSupabase,
  input: {
    bookingId: string;
    expectedCurrentStatus: string;
    targetStatus: string;
    performedBy?: string | null;
    deliveredWithEscort?: boolean | null;
  },
) {
  const { data, error } = await supabase.rpc("advance_delivery_booking_lifecycle", {
    p_booking_id: input.bookingId,
    p_expected_current_status: input.expectedCurrentStatus,
    p_target_status: input.targetStatus,
    p_performed_by: input.performedBy ?? null,
    p_delivered_with_escort: input.deliveredWithEscort ?? null,
  });

  if (error || !data) {
    throw new Error(error?.message || "Unable to advance delivery lifecycle.");
  }

  return data;
}
