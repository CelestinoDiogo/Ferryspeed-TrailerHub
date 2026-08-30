import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const migration060 = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/060_mark_compound_stock_check_present.sql"),
  "utf8",
);
const migration068 = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/068_stock_check_hardening.sql"),
  "utf8",
);
const migration069 = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/069_stock_check_rpc_ambiguity_fix.sql"),
  "utf8",
);

const sliceFn = (sql: string, name: string, nextNames: string[]) => {
  const start = sql.indexOf(`create or replace function public.${name}`);
  expect(start).toBeGreaterThanOrEqual(0);
  const later = nextNames
    .map((next) => sql.indexOf(`create or replace function public.${next}`, start + 1))
    .filter((index) => index > start);
  const end = later.length > 0 ? Math.min(...later) : sql.length;
  return sql.slice(start, end);
};

const present069 = sliceFn(migration069, "mark_compound_stock_check_present", [
  "mark_compound_stock_check_missing",
]);
const missing069 = sliceFn(migration069, "mark_compound_stock_check_missing", [
  "correct_stock_check_trailer_load_status",
]);
const load069 = sliceFn(migration069, "correct_stock_check_trailer_load_status", []);
const apply068 = sliceFn(migration068, "apply_trailer_load_status_correction", [
  "correct_trailer_load_status",
]);
const start068 = sliceFn(migration068, "start_compound_stock_check", [
  "mark_compound_stock_check_missing",
]);

const UNQUALIFIED_STOCK_CHECK_ID = /(?:where|and)\s+stock_check_id\s*=/i;
const UNQUALIFIED_TRAILER_NUMBER_TRIM = /upper\(trim\(trailer_number\)\)/;
const UNQUALIFIED_DISCREPANCY = /(?:when|and|else)\s+discrepancy_type\b/;

describe("migration 069 Stock Check RPC identifier qualification", () => {
  it("is additive and does not edit 060/068 in place", () => {
    expect(migration069).toContain("create or replace function public.mark_compound_stock_check_present");
    expect(migration069).toContain("create or replace function public.mark_compound_stock_check_missing");
    expect(migration069).toContain("create or replace function public.correct_stock_check_trailer_load_status");
    expect(migration069).not.toContain("create or replace function public.start_compound_stock_check");
    expect(migration069).not.toContain("create or replace function public.apply_trailer_load_status_correction");
    expect(migration069).not.toContain("create or replace function public.is_stock_check_expected_trailer");
    expect(migration069).not.toMatch(/create table/i);
    expect(migration069).not.toMatch(/add column/i);
    expect(migration069).not.toContain("arrival_date");
  });

  it("documents the 060/068 RETURNS TABLE vs column collision that production Found hit", () => {
    expect(migration060).toContain("returns table (");
    expect(migration060).toContain("stock_check_id uuid,");
    expect(migration060).toMatch(/from public\.compound_stock_check_items\r?\n\s+where stock_check_id = p_stock_check_id/);
    expect(migration068).toMatch(/from public\.compound_stock_check_items\r?\n\s+where stock_check_id = p_stock_check_id/);
    expect(migration069).toContain("item.stock_check_id = p_stock_check_id");
    expect(present069).not.toMatch(UNQUALIFIED_STOCK_CHECK_ID);
    expect(missing069).not.toMatch(UNQUALIFIED_STOCK_CHECK_ID);
    expect(load069).not.toMatch(UNQUALIFIED_STOCK_CHECK_ID);
  });

  it("qualifies colliding SQL identifiers in Found, Missing, and Stock Check load RPCs", () => {
    expect(present069).toContain("from public.compound_stock_check_items item");
    expect(present069).toContain("upper(trim(item.trailer_number))");
    expect(present069).toContain("item.physically_present");
    expect(present069).not.toMatch(UNQUALIFIED_TRAILER_NUMBER_TRIM);

    expect(missing069).toContain("from public.compound_stock_check_items item");
    expect(missing069).toContain("item.stock_check_id = p_stock_check_id");
    expect(missing069).toContain("item.expected_in_compound is true");
    expect(missing069).not.toMatch(UNQUALIFIED_TRAILER_NUMBER_TRIM);

    expect(load069).toContain("item.stock_check_id = p_stock_check_id");
    expect(load069).toContain("item.discrepancy_type");
    expect(load069).not.toMatch(UNQUALIFIED_DISCREPANCY);
  });

  it("keeps the Found observation contract", () => {
    expect(present069).toContain("physically_present = true");
    expect(present069).toContain("checked_at = coalesce(item.checked_at, v_now)");
    expect(present069).toContain("checked_by = coalesce(nullif(trim(item.checked_by), ''), v_checked_by)");
    expect(present069).toContain("v_result := 'marked_present'");
    expect(present069).toContain("v_result := 'already_present'");
    expect(present069).toContain("where session_row.id = p_stock_check_id");
  });

  it("keeps the Missing observation contract", () => {
    expect(missing069).toContain("physically_present = false");
    expect(missing069).toContain("discrepancy_type = 'missing'");
    expect(missing069).toContain("v_result := 'already_missing'");
    expect(missing069).toContain("v_result := 'marked_missing'");
    expect(missing069).toContain("This trailer is not an expected Stock Check item.");
    expect(missing069).toContain("and item.expected_in_compound is true");
  });

  it("leaves start and apply helper SQL already aliased or free of RETURNS TABLE stock_check_id", () => {
    expect(start068).not.toMatch(UNQUALIFIED_STOCK_CHECK_ID);
    expect(apply068).toContain("i.stock_check_id");
    expect(apply068).toContain("ea.trailer_id");
    expect(apply068).toContain("booking.trailer_id");
    expect(apply068).toContain("i.trailer_id");
    expect(apply068).not.toMatch(UNQUALIFIED_STOCK_CHECK_ID);
  });
});
