import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isTrailerPresentInCompoundInventory } from "@/lib/export-allocation";

const migration063 = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/063_canonical_compound_physical_presence.sql"),
  "utf8",
);
const migration065 = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/065_delivery_canonical_compound_presence.sql"),
  "utf8",
);

const reconcileSql = migration065.slice(
  migration065.indexOf("Legacy leftover Delivery bay reconciliation"),
  migration065.indexOf("commit;"),
);

const uniqueIndexParticipant = (row: {
  departure_date: string | null;
  is_local: boolean;
  compound_position: string | null;
}) =>
  row.departure_date === null
  && row.is_local !== true
  && row.compound_position != null
  && /^P(0[1-9]|[1-4][0-9]|50)$/.test(row.compound_position);

describe("migration 065 Delivery canonical Compound presence SQL", () => {
  it("is additive after 064 and does not edit 063 in place", () => {
    expect(migration063).not.toContain("on_delivery");
    expect(migration063).not.toContain("waiting_collection");
    expect(migration065).toContain("create or replace function public.is_canonical_compound_physical_presence");
    expect(migration065).toContain("booking.status in ('on_delivery', 'delivered', 'waiting_collection')");
  });

  it("does not require delivered_at for Delivery exclusion", () => {
    expect(migration065).not.toMatch(/delivered_at is not null/);
    expect(migration065).toContain("booking.status in ('on_delivery', 'delivered', 'waiting_collection')");
  });

  it("H-J: physical leave is idempotent and happens on on_delivery or delivered", () => {
    expect(migration065).toContain("function public.advance_delivery_booking_lifecycle");
    expect(migration065).toContain("v_leave :=");
    expect(migration065).toContain("p_target_status in ('on_delivery', 'delivered', 'waiting_collection')");
    expect(migration065).toContain("compound_position = null");
    expect(migration065).toContain("delivery_physical_leave");
    expect(migration065).toContain("when v_leave then 'delivery_physical_leave' else 'delivery_status_changed'");
  });

  it("K: delivered_at is populated with coalesce and never overwritten", () => {
    expect(migration065).toContain("when p_target_status = 'delivered' then coalesce(delivered_at, v_now)");
  });

  it("L-M: Collected Empty/Loaded remain off Compound with leftover bay cleared and no assignment", () => {
    expect(migration065).toContain("function public.complete_delivery_customer_collection");
    expect(migration065).toContain("compound_position = null");
    expect(migration065).toContain("'physical_return', false");
    expect(migration065).not.toContain("get_first_available_compound_position");
    expect(migration065).not.toContain("assigned_position");
  });

  it("does not hard-code production leftover trailer numbers", () => {
    for (const trailerNumber of ["PFC01", "PFC16", "PFC24"]) {
      expect(migration065).not.toContain(trailerNumber);
    }
  });
});

describe("migration 065 leftover Delivery bay reconciliation", () => {
  it("A: legacy delivered + valid P01-P50 bay is cleared by predicate", () => {
    expect(reconcileSql).toContain("booking.status in ('on_delivery', 'delivered', 'waiting_collection')");
    expect(reconcileSql).toContain("public.normalize_compound_position(t.compound_position) ~ '^P(0[1-9]|[1-4][0-9]|50)$'");
    expect(reconcileSql).toContain("compound_position = null");
    expect(reconcileSql).toContain("update public.trailers t");
  });

  it("B: on_delivery + valid bay is cleared", () => {
    expect(reconcileSql).toMatch(/status in \('on_delivery', 'delivered', 'waiting_collection'\)/);
    expect(reconcileSql).toContain("when 'on_delivery' then 'On Delivery'");
  });

  it("C: waiting_collection + valid bay is cleared", () => {
    expect(reconcileSql).toContain("'waiting_collection'");
    expect(reconcileSql).toContain("else 'Waiting Collection'");
  });

  it("D: scheduled/ready + bay are not reconciled", () => {
    expect(reconcileSql).not.toMatch(/status in \([^)]*scheduled/);
    expect(reconcileSql).not.toMatch(/status in \([^)]*ready/);
    expect(reconcileSql).toContain("scheduled / ready keep their bay");
  });

  it("E: Local trailers are not mutated", () => {
    expect(reconcileSql).toContain("coalesce(t.is_local, false) = false");
    expect(reconcileSql).not.toMatch(/is_local\s*=/);
  });

  it("F: load_status, departure_date, and Delivery status are preserved", () => {
    expect(reconcileSql).not.toMatch(/set[\s\S]*load_status\s*=/i);
    expect(reconcileSql).not.toMatch(/departure_date\s*=/);
    expect(reconcileSql).not.toMatch(/update public\.delivery_bookings/);
    expect(reconcileSql).not.toMatch(/delivered_at\s*=/);
    expect(reconcileSql).toContain("t.load_status");
    expect(reconcileSql).toContain("'previous_load_status', cleared.load_status");
    expect(reconcileSql).toContain("'new_load_status', cleared.load_status");
  });

  it("G: history is written to existing trailer_events and trailer_activity_log", () => {
    expect(reconcileSql).toContain("insert into public.trailer_events");
    expect(reconcileSql).toContain("insert into public.trailer_activity_log");
    expect(reconcileSql).toContain("'reason', 'delivery_compound_presence_reconciliation'");
    expect(reconcileSql).toContain("'previous_compound_position', cleared.previous_compound_position");
    expect(reconcileSql).toContain("'delivery_booking_id', cleared.delivery_booking_id");
    expect(reconcileSql).toContain("'delivery_status', cleared.delivery_status");
    expect(reconcileSql).toContain("'migration', '065'");
  });

  it("H: first-free/canonical absence matches unique-index release after bay clear", () => {
    expect(migration065).not.toMatch(/drop index/i);
    expect(migration065).not.toMatch(/create unique index/i);
    expect(migration065).toContain("idx_trailers_active_compound_position_unique");

    const leftover = {
      id: "ghost",
      trailer_number: "GHOST",
      compound_position: "P01" as string | null,
      departure_date: null as string | null,
      is_local: false,
      load_status: "Empty",
      operational_status: "In Compound",
    };

    expect(uniqueIndexParticipant(leftover)).toBe(true);
    expect(isTrailerPresentInCompoundInventory(leftover, null, "delivered")).toBe(false);

    const cleared = { ...leftover, compound_position: null, operational_status: "Waiting Collection" };
    expect(uniqueIndexParticipant(cleared)).toBe(false);
    expect(isTrailerPresentInCompoundInventory(cleared, null, "delivered")).toBe(false);
  });

  it("I: helper replacement, RPCs, and reconciliation stay in one BEGIN/COMMIT", () => {
    const beginAt = migration065.indexOf("\nbegin;");
    const helperAt = migration065.indexOf("create or replace function public.is_canonical_compound_physical_presence");
    const lifecycleAt = migration065.indexOf("create or replace function public.advance_delivery_booking_lifecycle");
    const collectionAt = migration065.indexOf("create or replace function public.complete_delivery_customer_collection");
    const reconcileAt = migration065.indexOf("Legacy leftover Delivery bay reconciliation");
    const commitAt = migration065.lastIndexOf("commit;");

    expect(beginAt).toBeGreaterThan(-1);
    expect(helperAt).toBeGreaterThan(beginAt);
    expect(lifecycleAt).toBeGreaterThan(helperAt);
    expect(collectionAt).toBeGreaterThan(lifecycleAt);
    expect(reconcileAt).toBeGreaterThan(collectionAt);
    expect(commitAt).toBeGreaterThan(reconcileAt);
    expect(reconcileSql).toContain("raise exception 'Migration 065 reconciliation failed: leftover Delivery Compound positions remain.'");
  });
});
