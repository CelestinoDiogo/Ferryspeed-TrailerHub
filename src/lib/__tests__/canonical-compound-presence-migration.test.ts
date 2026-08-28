import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const migrationSql = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/063_canonical_compound_physical_presence.sql"),
  "utf8",
);

describe("canonical compound physical presence SQL", () => {
  it("defines one shared presence helper used by occupancy, first-free bay, and Stock Check", () => {
    expect(migrationSql).toContain("function public.is_canonical_compound_physical_presence");
    expect(migrationSql).toContain("function public.get_compound_occupancy");
    expect(migrationSql).toContain("function public.get_first_available_compound_position");
    expect(migrationSql).toContain("function public.start_compound_stock_check");
    expect(migrationSql).toContain("and allocation.status in ('delivered_empty', 'waiting_loading', 'collected_loaded')");
    expect(migrationSql).not.toContain("and allocation.status in ('delivered_empty', 'waiting_loading', 'collected_loaded', 'completed')");
  });

  it("clears compound_position and In Compound on Delivered Empty without deleting history", () => {
    expect(migrationSql).toContain("function public.advance_export_allocation_load_lifecycle");
    expect(migrationSql).toContain("when p_target_status = 'delivered_empty' then null");
    expect(migrationSql).toContain("when 'delivered_empty' then 'Delivered Empty'");
    expect(migrationSql).toContain("insert into public.trailer_events");
    expect(migrationSql).toContain("insert into public.trailer_activity_log");
  });

  it("restores undo bays from modern and legacy event JSON without stealing occupancy", () => {
    expect(migrationSql).toContain("function public.undo_export_allocation_load_lifecycle");
    expect(migrationSql).toContain("event.old_value ->> 'compound_position'");
    expect(migrationSql).toContain("event.old_value -> 'movement' ->> 'previous_compound_position'");
    expect(migrationSql).toContain("public.normalize_compound_position(v_previous_position)");
    expect(migrationSql).toContain("public.get_first_available_compound_position()");
    expect(migrationSql).toContain("raise exception 'Compound position is already occupied.'");
    expect(migrationSql).toContain("when 'allocated' then 'In Compound'");
  });

  it("does not mutate protected historical trailers", () => {
    for (const trailerNumber of ["PFC18", "PFC20", "PFC32", "MFT73", "PTT108"]) {
      expect(migrationSql).not.toContain(trailerNumber);
    }
  });
});
