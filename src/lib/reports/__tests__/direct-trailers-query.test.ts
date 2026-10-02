import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { loadDirectTrailers } from "@/lib/reports/direct-trailers-query";

type QueryResult = { data: unknown[] | null; error: { message: string } | null };

class QueryChain {
  private filters: Array<{ kind: "eq" | "in"; column: string; value: unknown }> = [];
  private from = 0;
  private to = Number.POSITIVE_INFINITY;

  constructor(
    private readonly table: string,
    private readonly tables: Record<string, unknown[]>,
    private readonly calls: Array<{ table: string; column: string; value: unknown }>,
  ) {}

  select() {
    return this;
  }

  eq(column: string, value: unknown) {
    this.filters.push({ kind: "eq", column, value });
    this.calls.push({ table: this.table, column, value });
    return this;
  }

  in(column: string, value: unknown[]) {
    this.filters.push({ kind: "in", column, value });
    this.calls.push({ table: this.table, column, value });
    return this;
  }

  order() {
    return this;
  }

  range(from: number, to: number) {
    this.from = from;
    this.to = to;
    return this;
  }

  then<TResult1, TResult2 = never>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ) {
    let rows = [...(this.tables[this.table] ?? [])] as Array<Record<string, unknown>>;
    for (const filter of this.filters) {
      if (filter.kind === "eq") {
        rows = rows.filter((row) => row[filter.column] === filter.value);
      }
      if (filter.kind === "in") {
        const values = filter.value as unknown[];
        rows = rows.filter((row) => values.includes(row[filter.column]));
      }
    }
    return Promise.resolve({ data: rows.slice(this.from, this.to + 1), error: null } satisfies QueryResult).then(
      onfulfilled ?? undefined,
      onrejected ?? undefined,
    );
  }
}

const querySource = readFileSync(path.resolve(process.cwd(), "src/lib/reports/direct-trailers-query.ts"), "utf8");

describe("direct trailers query", () => {
  it("loads marked vessel trailers, one current trailer, and one delivery without duplicate rows", async () => {
    const calls: Array<{ table: string; column: string; value: unknown }> = [];
    const tables = {
      vessel_operation_trailers: [
        {
          id: "vot-marked",
          vessel_operation_id: "vo-1",
          trailer_number: "FS100",
          customer: "Post Office",
          full_load_for_customer: true,
          load_status: "Loaded",
          discharged_at: "2026-10-02T07:00:00.000Z",
          arrival_confirmed_at: "2026-10-02T08:00:00.000Z",
          arrival_record_id: "trailer-1",
          planned_destination: "Compound",
          trailer_id: "fleet-other",
        },
        {
          id: "vot-plain",
          vessel_operation_id: "vo-1",
          trailer_number: "FS999",
          customer: "Other",
          full_load_for_customer: false,
          load_status: "Empty",
          discharged_at: null,
          arrival_confirmed_at: null,
          arrival_record_id: null,
          planned_destination: "Direct Delivery",
        },
      ],
      vessel_operations: [
        { id: "vo-1", vessel_name: "Commodore Clipper", sailing_reference: "CC-100", expected_arrival_at: "2026-10-02T06:00:00.000Z" },
      ],
      trailers: [
        { id: "trailer-1", compound_position: null, load_status: "Loaded", operational_status: "Awaiting Position", departure_date: null, consignee: null, customer: "Post Office" },
        { id: "fleet-other", compound_position: "P01", load_status: "Empty", operational_status: "In Compound", consignee: "Wrong", customer: "Wrong" },
      ],
      delivery_bookings: [
        { id: "collected", trailer_id: "trailer-1", status: "collected", delivery_date: "2026-09-01", delivery_time: null, consignee: "Old", delivery_location: "Old", created_at: "2026-10-03T00:00:00.000Z" },
        { id: "scheduled", trailer_id: "trailer-1", status: "scheduled", delivery_date: "2026-10-02", delivery_time: "09:15:00", consignee: "Shop", delivery_location: "Town", created_at: "2026-10-02T08:00:00.000Z" },
      ],
      compound_waiting_list: [
        { id: "wait-1", trailer_id: "trailer-1", status: "waiting" },
      ],
    };

    const supabase = {
      from(table: string) {
        return new QueryChain(table, tables, calls);
      },
    } as unknown as SupabaseClient<Database>;

    const rows = await loadDirectTrailers(supabase);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: "vot-marked",
      trailerNumber: "FS100",
      vesselName: "Commodore Clipper",
      sailingReference: "CC-100",
      currentPosition: "Waiting Compound",
      deliveryStatus: "scheduled",
      consignee: "Shop",
      deliveryLocation: "Town",
    });
    expect(rows.map((row) => row.trailerNumber)).not.toContain("FS999");
    expect(calls.some((call) => call.table === "vessel_operation_trailers" && call.column === "full_load_for_customer" && call.value === true)).toBe(true);
    expect(calls.find((call) => call.table === "trailers")?.column).toBe("id");
    expect(calls.find((call) => call.table === "trailers")?.value).toEqual(["trailer-1"]);
    expect(calls.some((call) => call.table === "compound_waiting_list")).toBe(false);
    expect(calls.some((call) => call.column === "source_vessel_operation_trailer_id" || call.column === "planned_destination")).toBe(false);
  });

  it("does not use planned destination, the waiting list, or an alternate trailer relationship", () => {
    expect(querySource).toContain('.eq("full_load_for_customer", true)');
    expect(querySource).toContain('supabase.from("trailers").select(TRAILER_SELECT).in("id", chunk)');
    expect(querySource).toContain("departure_date");
    expect(querySource).toContain('supabase.from("delivery_bookings").select(BOOKING_SELECT).in("trailer_id", chunk)');
    expect(querySource).not.toContain("planned_destination");
    expect(querySource).not.toContain("compound_waiting_list");
    expect(querySource).not.toContain("source_vessel_operation_trailer_id");
    expect(querySource).not.toContain("direct_move");
  });
});
