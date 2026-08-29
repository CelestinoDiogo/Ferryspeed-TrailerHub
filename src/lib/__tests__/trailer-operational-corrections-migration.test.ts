import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const migrationPath = path.resolve(process.cwd(), "supabase/migrations/066_trailer_operational_corrections.sql");
const migrationSql = readFileSync(migrationPath, "utf8");

const uniqueIndexParticipant = (row: {
  departure_date: string | null;
  is_local: boolean;
  compound_position: string | null;
}) =>
  row.departure_date === null
  && row.is_local !== true
  && row.compound_position != null
  && /^P(0[1-9]|[1-4][0-9]|50)$/.test(row.compound_position);

describe("migration 066 trailer operational corrections", () => {
  it("adds both correction RPCs without new tables or columns", () => {
    expect(migrationSql).toContain("function public.correct_trailer_load_status");
    expect(migrationSql).toContain("function public.convert_trailer_to_local");
    expect(migrationSql).not.toMatch(/create table/i);
    expect(migrationSql).not.toMatch(/add column/i);
  });

  it("locks the trailer, validates Empty/Loaded, and is idempotent", () => {
    expect(migrationSql).toContain("for update");
    expect(migrationSql).toContain("Physical load status must be Empty or Loaded.");
    expect(migrationSql).toContain("if v_trailer.load_status is not distinct from v_new_load_status then");
    expect(migrationSql).toContain("set load_status = v_new_load_status");
  });

  it("does not mutate unrelated trailer fields in load-status correction", () => {
    const loadFn = migrationSql.slice(
      migrationSql.indexOf("create or replace function public.correct_trailer_load_status"),
      migrationSql.indexOf("create or replace function public.convert_trailer_to_local"),
    );
    expect(loadFn).toContain("set load_status = v_new_load_status");
    expect(loadFn).not.toContain("compound_position =");
    expect(loadFn).not.toContain("is_local =");
    expect(loadFn).not.toContain("customer =");
    expect(loadFn).not.toContain("consignee =");
    expect(loadFn).not.toContain("container_number =");
    expect(loadFn).not.toContain("load_description =");
    expect(loadFn).not.toContain("operational_status =");
    expect(loadFn).not.toContain("departure_date =");
  });

  it("blocks departed, Export lifecycle, Delivery off-compound, and Stock Check", () => {
    expect(migrationSql).toContain("Departed trailers cannot have load status corrected.");
    expect(migrationSql).toContain("Load status is currently controlled by Export.");
    expect(migrationSql).toContain("Load status is currently controlled by Delivery.");
    expect(migrationSql).toContain("Complete the active Stock Check before correcting load status.");
    expect(migrationSql).toContain("ea.status in ('delivered_empty', 'waiting_loading', 'collected_loaded')");
    expect(migrationSql).toContain("booking.status in ('on_delivery', 'delivered', 'waiting_collection')");
    expect(migrationSql).toContain("c.status = 'in_progress'");
  });

  it("evaluates Export/Delivery/Stock Check blockers before the idempotent return", () => {
    const loadFn = migrationSql.slice(
      migrationSql.indexOf("create or replace function public.correct_trailer_load_status"),
      migrationSql.indexOf("create or replace function public.convert_trailer_to_local"),
    );
    const exportBlock = loadFn.indexOf("Load status is currently controlled by Export.");
    const deliveryBlock = loadFn.indexOf("Load status is currently controlled by Delivery.");
    const stockCheckBlock = loadFn.indexOf("Complete the active Stock Check before correcting load status.");
    const idempotentReturn = loadFn.indexOf("if v_trailer.load_status is not distinct from v_new_load_status then");
    expect(exportBlock).toBeGreaterThan(-1);
    expect(deliveryBlock).toBeGreaterThan(-1);
    expect(stockCheckBlock).toBeGreaterThan(-1);
    expect(idempotentReturn).toBeGreaterThan(-1);
    expect(exportBlock).toBeLessThan(idempotentReturn);
    expect(deliveryBlock).toBeLessThan(idempotentReturn);
    expect(stockCheckBlock).toBeLessThan(idempotentReturn);
  });

  it("allows Export allocated and Delivery scheduled/ready by omitting them from load blockers", () => {
    const loadFn = migrationSql.slice(
      migrationSql.indexOf("create or replace function public.correct_trailer_load_status"),
      migrationSql.indexOf("create or replace function public.convert_trailer_to_local"),
    );
    expect(loadFn).not.toContain("'allocated'");
    expect(loadFn).not.toContain("'scheduled'");
    expect(loadFn).not.toContain("'ready'");
  });

  it("writes load_status_corrected events and load_status_changed activity", () => {
    expect(migrationSql).toContain("'load_status_corrected'");
    expect(migrationSql).toContain("'load_status_changed'");
    expect(migrationSql).toContain("'previous_load_status'");
    expect(migrationSql).toContain("'new_load_status'");
    expect(migrationSql).toContain("'operations'");
  });

  it("converts Fleet to Local, clears bay, and preserves load data", () => {
    const convertFn = migrationSql.slice(migrationSql.indexOf("create or replace function public.convert_trailer_to_local"));
    expect(convertFn).toContain("is_local = true");
    expect(convertFn).toContain("compound_position = null");
    expect(convertFn).toContain("operational_status = v_next_operational_status");
    expect(convertFn).toContain("v_next_operational_status := 'Local Trailer'");
    expect(convertFn).not.toContain("load_status =");
    expect(convertFn).not.toContain("customer =");
    expect(convertFn).not.toContain("delete from public.trailers");
  });

  it("blocks conversion for active Export, Delivery, Trailer Request, open Vessel, and Stock Check", () => {
    expect(migrationSql).toContain("Departed trailers cannot be converted to Local.");
    expect(migrationSql).toContain("This trailer has an active Export and cannot be converted to Local.");
    expect(migrationSql).toContain("This trailer has an active Delivery and cannot be converted to Local.");
    expect(migrationSql).toContain("This trailer has an active Trailer Request and cannot be converted to Local.");
    expect(migrationSql).toContain("This trailer is still expected on a Vessel operation and cannot be converted to Local.");
    expect(migrationSql).toContain("Complete the active Stock Check before converting this trailer to Local.");
    expect(migrationSql).toContain("ea.status in ('allocated', 'delivered_empty', 'waiting_loading', 'collected_loaded')");
    expect(migrationSql).toContain("booking.status in ('scheduled', 'ready', 'on_delivery', 'delivered', 'waiting_collection')");
    expect(migrationSql).toContain("line.status in ('outstanding', 'allocated')");
    expect(migrationSql).toContain("coalesce(vot.arrival_status, 'expected') in ('expected', 'available_for_arrival', 'not_discharged')");
  });

  it("allows arrived Vessel by only blocking expected/not-arrived vessel states", () => {
    expect(migrationSql).toContain("coalesce(vot.arrival_status, 'expected') in ('expected', 'available_for_arrival', 'not_discharged')");
    expect(migrationSql).not.toContain("vot.arrival_status = 'arrived'");
  });

  it("cancels Compound waiting-list entries in the same transaction", () => {
    expect(migrationSql).toContain("update public.compound_waiting_list");
    expect(migrationSql).toContain("status = 'cancelled'");
    expect(migrationSql).toContain("Cancelled because trailer was converted to Local.");
  });

  it("is idempotent for already-Local trailers and repairs a stale bay", () => {
    expect(migrationSql).toContain("v_already_local := v_previous_is_local is true");
    expect(migrationSql).toContain("Local trailer stale Compound bay released.");
  });

  it("writes conversion history", () => {
    expect(migrationSql).toContain("'trailer_converted_to_local'");
    expect(migrationSql).toContain("'trailer_location_changed'");
    expect(migrationSql).toContain("'previous_is_local'");
    expect(migrationSql).toContain("'new_is_local'");
    expect(migrationSql).toContain("'previous_compound_position'");
  });

  it("excludes drivers and anonymous callers", () => {
    expect(migrationSql).toContain("is_active_operational_staff(array['administrator', 'supervisor', 'operator'])");
    expect(migrationSql).toContain("Trailer correction permission denied.");
    expect(migrationSql).not.toContain("'driver'");
    expect(migrationSql).toContain("revoke execute on function public.correct_trailer_load_status(uuid, text, text, text, text) from public;");
    expect(migrationSql).toContain("revoke execute on function public.correct_trailer_load_status(uuid, text, text, text, text) from anon;");
    expect(migrationSql).toContain("grant execute on function public.correct_trailer_load_status(uuid, text, text, text, text) to authenticated;");
    expect(migrationSql).toContain("grant execute on function public.correct_trailer_load_status(uuid, text, text, text, text) to service_role;");
    expect(migrationSql).toContain("revoke execute on function public.convert_trailer_to_local(uuid, text, text) from public;");
    expect(migrationSql).toContain("revoke execute on function public.convert_trailer_to_local(uuid, text, text) from anon;");
    expect(migrationSql).toContain("to authenticated;");
    expect(migrationSql).toContain("to service_role;");
    expect(migrationSql).toContain("set search_path = pg_catalog, public");
  });

  it("releases the unique bay index participant after Fleet → Local", () => {
    const before = uniqueIndexParticipant({
      departure_date: null,
      is_local: false,
      compound_position: "P20",
    });
    const after = uniqueIndexParticipant({
      departure_date: null,
      is_local: true,
      compound_position: null,
    });
    expect(before).toBe(true);
    expect(after).toBe(false);
  });
});
