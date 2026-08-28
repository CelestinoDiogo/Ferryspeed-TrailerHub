import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const migrationSql = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/064_trailer_requests.sql"),
  "utf8",
);

describe("Trailer Request migration 064", () => {
  it("creates request-line planning rows without applying a circular FK", () => {
    expect(migrationSql).toContain("create table if not exists public.trailer_request_lines");
    expect(migrationSql).toContain("week_commencing date not null");
    expect(migrationSql).toContain("status in ('outstanding', 'allocated', 'cancelled')");
    expect(migrationSql).toContain("add column if not exists request_line_id uuid");
    expect(migrationSql).toContain("export_allocations_request_line_id_fkey");
    expect(migrationSql).not.toContain("trailer_request_lines_export_allocation_id_fkey");
    expect(migrationSql).toContain("idx_trailer_request_lines_week_commencing");
    expect(migrationSql).toContain("idx_trailer_request_lines_customer");
    expect(migrationSql).toContain("idx_trailer_request_lines_status");
  });

  it("reuses export_operations operational staff RLS and does not grant drivers", () => {
    expect(migrationSql).toContain("is_active_operational_staff(array['administrator', 'supervisor', 'operator'])");
    expect(migrationSql).not.toContain("'driver'");
  });

  it("creates quantity as N outstanding lines and copies request fields into Export allocation", () => {
    expect(migrationSql).toContain("function public.create_trailer_request_lines");
    expect(migrationSql).toContain("from generate_series(1, p_quantity)");
    expect(migrationSql).toContain("Quantity must be between 1 and 40.");
    expect(migrationSql).toContain("function public.allocate_trailer_request_line");
    expect(migrationSql).toContain("for update");
    expect(migrationSql).toContain("public.is_trailer_assignable_on_trailer_request_board");
    expect(migrationSql).toContain("public.is_canonical_compound_physical_presence");
    expect(migrationSql).toContain("insert into public.export_allocations");
    expect(migrationSql).toContain("request_line_id");
    expect(migrationSql).toContain("v_line.customer");
    expect(migrationSql).toContain("v_line.collection_address");
    expect(migrationSql).toContain("v_line.booking_reference");
    expect(migrationSql).toContain("v_line.load_type");
    expect(migrationSql).toContain("v_line.collection_date");
    expect(migrationSql).toContain("v_line.expected_return_at");
    expect(migrationSql).toContain("v_line.priority");
    expect(migrationSql).toContain("v_line.notes");
    expect(migrationSql).toContain("status = 'allocated'");
    expect(migrationSql).toContain("allocated_at");
  });

  it("rolls conversion back as a single function and blocks double allocation", () => {
    expect(migrationSql).toContain("if v_line.status is distinct from 'outstanding' then");
    expect(migrationSql).toContain("raise exception 'Trailer request line is not outstanding.'");
    expect(migrationSql).toContain("insert into public.trailer_events");
    expect(migrationSql).toContain("insert into public.trailer_activity_log");
  });

  it("unassigns only unprogressed allocated Exports and cancels outstanding demand", () => {
    expect(migrationSql).toContain("function public.unassign_trailer_request_line");
    expect(migrationSql).toContain("Trailer Request cannot be unassigned after Export has progressed.");
    expect(migrationSql).toContain("status = 'cancelled'");
    expect(migrationSql).toContain("status = 'outstanding'");
    expect(migrationSql).toContain("function public.cancel_trailer_request_line");
    expect(migrationSql).toContain("Progressed Export operations must be managed in Export Operations.");
  });

  it("does not mention Gmail, AI Reports, or Driver Mobile", () => {
    expect(migrationSql.toLowerCase()).not.toContain("gmail");
    expect(migrationSql.toLowerCase()).not.toContain("ai report");
    expect(migrationSql.toLowerCase()).not.toContain("driver_mobile");
  });
});
