import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  getFirstAssignableCompoundPosition,
  holdsUniqueIndexCompoundPosition,
  isCompoundPositionAssignableForWaiting,
  isTrailerEligibleForWaitingCompoundAssignment,
  isTrailerPresentInCompoundInventory,
} from "@/lib/export-allocation";

const migration063 = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/063_canonical_compound_physical_presence.sql"),
  "utf8",
);
const migration065 = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/065_delivery_canonical_compound_presence.sql"),
  "utf8",
);
const migration066 = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/066_trailer_operational_corrections.sql"),
  "utf8",
);
const migration067 = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/067_waiting_compound_canonical_alignment.sql"),
  "utf8",
);

const reconcileSql = migration067.slice(
  migration067.indexOf("Leftover Delivery bay reconciliation"),
  migration067.indexOf("commit;"),
);

const assignWaitingSql = migration067.slice(
  migration067.indexOf("create or replace function public.assign_waiting_trailer_to_compound"),
  migration067.indexOf("create or replace function public.assign_next_waiting_trailer"),
);

const assignNextSql = migration067.slice(
  migration067.indexOf("create or replace function public.assign_next_waiting_trailer"),
  migration067.indexOf("-- Leftover Delivery bay reconciliation"),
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

describe("migration 067 waiting Compound canonical alignment SQL", () => {
  it("is additive after 066 and does not edit 063/065/066 in place", () => {
    expect(migration063).not.toContain("is_trailer_eligible_for_waiting_compound_assignment");
    expect(migration065).not.toContain("is_compound_position_held_by_unique_index");
    expect(migration066).not.toContain("assign_next_waiting_trailer");
    expect(migration067).toContain("create or replace function public.is_trailer_eligible_for_waiting_compound_assignment");
    expect(migration067).toContain("create or replace function public.assign_waiting_trailer_to_compound");
    expect(migration067).toContain("create or replace function public.assign_next_waiting_trailer");
    expect(migration067).not.toMatch(/create table/i);
    expect(migration067).not.toMatch(/add column/i);
    expect(migration067).not.toMatch(/create unique index/i);
    expect(migration067).not.toMatch(/drop index/i);
  });

  it("does not hard-code production leftover trailer numbers or bays", () => {
    for (const token of ["PFC01", "PFC16", "PFC24", "P25"]) {
      expect(migration067).not.toContain(token);
    }
  });

  it("reconciliation is predicate-based and preserves Delivery status and load_status", () => {
    expect(reconcileSql).toContain("booking.status in ('on_delivery', 'delivered', 'waiting_collection')");
    expect(reconcileSql).toContain("public.normalize_compound_position(t.compound_position) ~ '^P(0[1-9]|[1-4][0-9]|50)$'");
    expect(reconcileSql).toContain("set compound_position = null");
    expect(reconcileSql).not.toMatch(/update public\.delivery_bookings/);
    expect(reconcileSql).not.toMatch(/set[\s\S]*load_status\s*=/);
    expect(reconcileSql).not.toMatch(/customer\s*=/);
    expect(reconcileSql).toContain("'migration', '067'");
    expect(reconcileSql).toContain("'source_module', 'compound'");
    expect(reconcileSql).toContain("insert into public.trailer_events");
    expect(reconcileSql).toContain("insert into public.trailer_activity_log");
    expect(reconcileSql).toContain("raise exception 'Migration 067 reconciliation failed: leftover Delivery Compound positions remain.'");
  });

  it("cancels ineligible formal waiting rows instead of deleting them", () => {
    expect(migration067).toContain("function public.cancel_ineligible_compound_waiting");
    expect(migration067).toContain("status = 'cancelled'");
    expect(migration067).not.toMatch(/delete from public\.compound_waiting_list/i);
    expect(reconcileSql).toContain("raise exception 'Migration 067 reconciliation failed: ineligible formal waiting rows remain.'");
  });

  it("assignment eligibility excludes Delivery off-compound, Export off-compound, Local, and departed", () => {
    expect(migration067).toContain("and t.departure_date is null");
    expect(migration067).toContain("and coalesce(t.is_local, false) = false");
    expect(migration067).toContain("allocation.status in ('delivered_empty', 'waiting_loading', 'collected_loaded')");
    expect(migration067).toContain("booking.status in ('on_delivery', 'delivered', 'waiting_collection')");
    expect(assignWaitingSql).toContain("Trailer is not eligible for waiting Compound assignment.");
    expect(assignWaitingSql).toContain("is_trailer_eligible_for_waiting_compound_assignment");
    expect(migration067).toContain("booking.status in ('on_delivery', 'delivered', 'waiting_collection')");
  });

  it("skips an ineligible queue head and continues to the next eligible trailer", () => {
    expect(assignNextSql).toContain("continue queue");
    expect(assignNextSql).toContain("cancel_ineligible_compound_waiting");
    expect(assignNextSql).toContain("public.assign_waiting_trailer_to_compound");
    expect(assignNextSql).toContain("for update skip locked");
    expect(assignNextSql).toContain("return query");
  });

  it("preserves the live compact TABLE return contract so CREATE OR REPLACE does not change result type", () => {
    expect(assignWaitingSql).toContain("waiting_id uuid,");
    expect(assignWaitingSql).toContain("trailer_id uuid,");
    expect(assignWaitingSql).toContain("trailer_number text,");
    expect(assignWaitingSql).toContain("assigned_position text");
    expect(assignWaitingSql).toMatch(/returns table \(/);
    expect(assignNextSql).toContain("waiting_id uuid,");
    expect(assignNextSql).toContain("assigned_position text");
    expect(assignNextSql).toMatch(/returns table \(/);
    expect(assignWaitingSql).not.toContain("returns public.compound_waiting_list");
    expect(assignNextSql).not.toContain("returns public.compound_waiting_list");
    expect(assignWaitingSql).toContain("return query");
    expect(assignNextSql).toContain("select cwl.trailer_id");
    expect(assignNextSql).toContain("select *");
    expect(assignNextSql).not.toMatch(/select trailer_id from public\.compound_waiting_list where id = v_waiting_id/);
    expect(migration067).not.toMatch(/drop function/i);
  });

  it("first-free and assignment require both canonical presence and unique-index vacancy", () => {
    expect(migration067).toContain("function public.is_compound_position_held_by_unique_index");
    expect(migration067).toContain("function public.is_compound_position_assignable");
    expect(migration067).toContain("idx_trailers_active_compound_position_unique");
    expect(migration067).toContain("where public.is_compound_position_assignable(p.position_code, null)");
    expect(assignWaitingSql).toContain("is_compound_position_assignable(v_position, v_waiting.trailer_id)");
    expect(assignWaitingSql).toContain("when unique_violation then");
    expect(assignWaitingSql).toContain("for update");
  });
});

describe("waiting Compound assignment eligibility", () => {
  const compoundTrailer = {
    id: "fs-1",
    trailer_number: "FS1001",
    compound_position: null as string | null,
    departure_date: null as string | null,
    is_local: false,
    load_status: "Empty",
    operational_status: "Awaiting Position",
  };

  it("does not assign delivered, waiting_collection, or on_delivery Delivery trailers", () => {
    expect(isTrailerEligibleForWaitingCompoundAssignment(compoundTrailer, null, "delivered")).toBe(false);
    expect(isTrailerEligibleForWaitingCompoundAssignment(compoundTrailer, null, "waiting_collection")).toBe(false);
    expect(isTrailerEligibleForWaitingCompoundAssignment(compoundTrailer, null, "on_delivery")).toBe(false);
  });

  it("does not assign Export off-compound, Local, or departed trailers", () => {
    expect(isTrailerEligibleForWaitingCompoundAssignment(compoundTrailer, "delivered_empty")).toBe(false);
    expect(isTrailerEligibleForWaitingCompoundAssignment(compoundTrailer, "waiting_loading")).toBe(false);
    expect(isTrailerEligibleForWaitingCompoundAssignment(compoundTrailer, "collected_loaded")).toBe(false);
    expect(isTrailerEligibleForWaitingCompoundAssignment({ ...compoundTrailer, is_local: true })).toBe(false);
    expect(isTrailerEligibleForWaitingCompoundAssignment({ ...compoundTrailer, departure_date: "2026-08-29" })).toBe(false);
  });

  it("still allows an eligible next trailer to be assigned", () => {
    expect(isTrailerEligibleForWaitingCompoundAssignment(compoundTrailer)).toBe(true);
    expect(isTrailerEligibleForWaitingCompoundAssignment(compoundTrailer, "allocated", "scheduled")).toBe(true);
  });
});

describe("waiting Compound first-free unique-index alignment", () => {
  it("never returns a bay blocked by the unique-index predicate", () => {
    const ghost = {
      id: "ghost",
      departure_date: null,
      is_local: false,
      compound_position: "P25",
    };
    const deliveryById = new Map([["ghost", "delivered"]]);

    expect(holdsUniqueIndexCompoundPosition(ghost)).toBe(true);
    expect(isTrailerPresentInCompoundInventory(ghost, null, "delivered")).toBe(false);
    expect(uniqueIndexParticipant(ghost)).toBe(true);
    expect(
      isCompoundPositionAssignableForWaiting("P25", [ghost], {
        activeDeliveryStatusByTrailerId: deliveryById,
      }),
    ).toBe(false);
    expect(
      getFirstAssignableCompoundPosition([ghost], {
        activeDeliveryStatusByTrailerId: deliveryById,
      }),
    ).toBe("P01");
  });

  it("does not create a duplicate bay when canonical presence already occupies it", () => {
    const occupant = {
      id: "present",
      departure_date: null,
      is_local: false,
      compound_position: "P01",
    };

    expect(isCompoundPositionAssignableForWaiting("P01", [occupant])).toBe(false);
    expect(getFirstAssignableCompoundPosition([occupant])).toBe("P02");
  });
});
