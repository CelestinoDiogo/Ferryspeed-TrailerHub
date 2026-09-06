import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isCanonicalStockCheckExpectedTrailer, STOCK_CHECK_CURRENT_AWAITING_STATUSES } from "@/lib/compound-stock-check-expected";
import { isTrailerAvailableForNewExportAllocation } from "@/lib/export-allocation";
import { isTrailerShownOnTrailerRequestAvailableBoard } from "@/lib/trailer-requests";

const migration071 = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/071_trailer_request_awaiting_position.sql"),
  "utf8",
);
const migration064 = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/064_trailer_requests.sql"),
  "utf8",
);
const migration068 = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/068_stock_check_hardening.sql"),
  "utf8",
);
const migration063 = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/063_canonical_compound_physical_presence.sql"),
  "utf8",
);
const migration065 = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/065_delivery_canonical_compound_presence.sql"),
  "utf8",
);
const migration067 = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/067_waiting_compound_canonical_alignment.sql"),
  "utf8",
);
const migration069 = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/069_stock_check_rpc_ambiguity_fix.sql"),
  "utf8",
);
const allocateSql = migration064.slice(
  migration064.indexOf("create or replace function public.allocate_trailer_request_line"),
  migration064.indexOf("revoke execute on function public.allocate_trailer_request_line"),
);
const expectedHelperSql = migration068.slice(
  migration068.indexOf("create or replace function public.is_stock_check_expected_trailer"),
  migration068.indexOf("create or replace function public.start_compound_stock_check"),
);
const waitingTrigger = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/025_sync_export_allocation_waiting_queue.sql"),
  "utf8",
);
const boardHelperSql = migration071.slice(
  migration071.indexOf("create or replace function public.is_trailer_assignable_on_trailer_request_board"),
  migration071.indexOf("comment on function public.is_trailer_assignable_on_trailer_request_board"),
);

const awaitingTrailer = {
  id: "fs-await",
  trailer_number: "FS2001",
  compound_position: null as string | null,
  departure_date: null,
  is_local: false,
  load_status: "Empty",
  operational_status: "Awaiting Position",
};

describe("migration 071 Trailer Request awaiting-position board", () => {
  it("replaces only the Trailer Request board helper and leaves 063/065/067/068/069/070 untouched", () => {
    expect(migration071).toContain("create or replace function public.is_trailer_assignable_on_trailer_request_board");
    expect(migration071).toContain("public.is_stock_check_expected_trailer(t.id)");
    expect(migration071).toContain("public.is_trailer_available_for_new_export_allocation(t.id)");
    expect(migration071).not.toContain("create or replace function public.is_canonical_compound_physical_presence");
    expect(migration071).not.toContain("create or replace function public.is_stock_check_expected_trailer");
    expect(migration071).not.toContain("create or replace function public.allocate_trailer_request_line");
    expect(migration071).not.toContain("create or replace function public.is_trailer_available_for_new_export_allocation");
    expect(boardHelperSql).not.toContain("arrival_date");
    expect(migration063).toContain("is_canonical_compound_physical_presence");
    expect(migration065).toContain("on_delivery");
    expect(migration067).toContain("is_trailer_eligible_for_waiting_compound_assignment");
    expect(migration068).toContain("is_stock_check_expected_trailer");
    expect(migration069).toContain("mark_compound_stock_check_missing");
  });

  it("locks search_path and preserves intended grants", () => {
    expect(migration071).toContain("set search_path = pg_catalog, public");
    expect(migration071).toContain("revoke execute on function public.is_trailer_assignable_on_trailer_request_board(uuid) from public");
    expect(migration071).toContain("revoke execute on function public.is_trailer_assignable_on_trailer_request_board(uuid) from anon");
    expect(migration071).toContain("grant execute on function public.is_trailer_assignable_on_trailer_request_board(uuid) to authenticated");
    expect(migration071).toContain("grant execute on function public.is_trailer_assignable_on_trailer_request_board(uuid) to service_role");
  });

  it("keeps allocate_trailer_request_line consuming the helper without writing a bay", () => {
    expect(allocateSql).toContain("public.is_trailer_assignable_on_trailer_request_board(v_trailer.id)");
    expect(allocateSql).toContain("insert into public.export_allocations");
    expect(allocateSql).not.toContain("update public.trailers");
    expect(allocateSql).not.toMatch(/compound_position\s*=/);
    expect(waitingTrigger).toContain("export_allocation_waiting_sync_trigger");
    expect(waitingTrigger).toContain("status = 'cancelled'");
    expect(waitingTrigger).toContain("Automatically removed after export allocation creation.");
  });

  it("reuses the 068 Group B current-signal SQL rather than a second presence definition", () => {
    expect(expectedHelperSql).toContain("public.is_trailer_eligible_for_waiting_compound_assignment(t.id)");
    expect(expectedHelperSql).toContain("public.normalize_compound_position(t.compound_position) is null");
    expect(expectedHelperSql).toContain("waiting.status = 'waiting'");
    expect(expectedHelperSql).not.toContain("arrival_date");
    for (const status of STOCK_CHECK_CURRENT_AWAITING_STATUSES) {
      expect(expectedHelperSql).toContain(`'${status}'`);
    }
    expect(migration071).toContain("is_stock_check_expected_trailer");
  });

  it("agrees with JS: availability plus Stock Check expected presence", () => {
    expect(isTrailerAvailableForNewExportAllocation(awaitingTrailer, {})).toBe(true);
    expect(isCanonicalStockCheckExpectedTrailer(awaitingTrailer, null, null)).toBe(true);
    expect(isTrailerShownOnTrailerRequestAvailableBoard(awaitingTrailer, {})).toBe(true);
    expect(isTrailerShownOnTrailerRequestAvailableBoard(
      { ...awaitingTrailer, compound_position: "P01", operational_status: "In Compound" },
      {},
    )).toBe(true);
    expect(isTrailerShownOnTrailerRequestAvailableBoard(
      { ...awaitingTrailer, operational_status: "In Compound" },
      {},
    )).toBe(false);
  });
});
