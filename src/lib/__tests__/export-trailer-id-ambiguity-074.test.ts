import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (relative: string) => readFileSync(path.resolve(process.cwd(), relative), "utf8");

const patch074 = read("supabase/manual/074_export_trailer_id_ambiguity_fix.sql");
const migration070 = read("supabase/migrations/070_export_allocation_create_guard.sql");
const migration071 = read("supabase/migrations/071_trailer_request_awaiting_position.sql");
const migration072 = read("supabase/migrations/072_delivery_reservation_concurrency.sql");
const migration064 = read("supabase/migrations/064_trailer_requests.sql");

const sliceFn = (sql: string, name: string, nextNames: string[]) => {
  const start = sql.indexOf(`create or replace function public.${name}`);
  expect(start).toBeGreaterThanOrEqual(0);
  const later = nextNames
    .map((next) => sql.indexOf(`create or replace function public.${next}`, start + 1))
    .filter((index) => index > start);
  const end = later.length > 0 ? Math.min(...later) : sql.length;
  return sql.slice(start, end);
};

const create070 = sliceFn(migration070, "create_export_allocation", []);
const assign072 = sliceFn(migration072, "assign_export_allocation_trailer", []);
const create074 = sliceFn(patch074, "create_export_allocation", ["assign_export_allocation_trailer"]);
const assign074 = sliceFn(patch074, "assign_export_allocation_trailer", []);
const allocate064 = sliceFn(migration064, "allocate_trailer_request_line", [
  "unassign_trailer_request_line",
]);

const UNQUALIFIED_TRAILER_ID = /(?:where|and)\s+trailer_id\s*(?:=|is not distinct)/i;

describe("074 Export trailer_id PL/pgSQL ambiguity fix", () => {
  it("documents the live 070/072 RETURNS TABLE vs column collision", () => {
    expect(create070).toContain("returns table (");
    expect(create070).toContain("trailer_id uuid");
    expect(create070).toMatch(/where trailer_id = v_trailer\.id/);
    expect(assign072).toContain("returns table (");
    expect(assign072).toContain("trailer_id uuid");
    expect(assign072).toMatch(/and trailer_id is not distinct from v_allocation\.trailer_id/);
    expect(assign072).toMatch(/where trailer_id = v_trailer\.id/);
  });

  it("qualifies colliding trailer_id SQL identifiers and does not return the 42702 pattern", () => {
    expect(create074).toContain("update public.compound_waiting_list waiting");
    expect(create074).toContain("waiting.trailer_id = v_trailer.id");
    expect(create074).not.toMatch(UNQUALIFIED_TRAILER_ID);

    expect(assign074).toContain("update public.export_allocations allocation");
    expect(assign074).toContain("allocation.trailer_id is not distinct from v_allocation.trailer_id");
    expect(assign074).toContain("update public.compound_waiting_list waiting");
    expect(assign074).toContain("waiting.trailer_id = v_trailer.id");
    expect(assign074).not.toMatch(UNQUALIFIED_TRAILER_ID);
  });

  it("preserves CREATE/ASSIGN signatures, security definer, search_path, and grants", () => {
    expect(create074).toContain("p_trailer_id uuid");
    expect(create074).toContain("security definer");
    expect(create074).toContain("set search_path = pg_catalog, public");
    expect(patch074).toContain(
      "revoke execute on function public.create_export_allocation(uuid, text, date, text, text, text, text, timestamptz, text, boolean, text, text) from anon",
    );
    expect(patch074).toContain(
      "grant execute on function public.create_export_allocation(uuid, text, date, text, text, text, text, timestamptz, text, boolean, text, text) to authenticated",
    );

    expect(assign074).toContain("p_allocation_id uuid");
    expect(assign074).toContain("p_trailer_id uuid");
    expect(assign074).toContain("security definer");
    expect(assign074).toContain("set search_path = pg_catalog, public");
    expect(patch074).toContain(
      "revoke execute on function public.assign_export_allocation_trailer(uuid, uuid, text) from anon",
    );
    expect(patch074).toContain(
      "grant execute on function public.assign_export_allocation_trailer(uuid, uuid, text) to authenticated",
    );
  });

  it("keeps 070 availability, 072 locking, and 071 Trailer Request allocation intact", () => {
    expect(create074).toContain("perform public.assert_trailer_available_for_new_export_allocation(v_trailer.id)");
    expect(create074).toContain("for update");
    expect(assign074).toContain("perform public.assert_trailer_available_for_new_export_allocation(v_trailer.id)");
    expect(assign074).toContain("for update");
    expect(patch074).not.toContain("create or replace function public.is_trailer_available_for_new_export_allocation");
    expect(patch074).not.toContain("create or replace function public.is_trailer_assignable_on_trailer_request_board");
    expect(patch074).not.toContain("create or replace function public.lock_trailer_for_job_reservation");
    expect(patch074).not.toContain("create or replace function public.allocate_trailer_request_line");
    expect(patch074).not.toContain("idx_delivery_bookings_one_active_per_trailer");
    expect(patch074).not.toContain("is_canonical_compound_physical_presence");
    expect(migration071).toContain("is_trailer_available_for_new_export_allocation");
    expect(allocate064).not.toMatch(UNQUALIFIED_TRAILER_ID);
  });
});
