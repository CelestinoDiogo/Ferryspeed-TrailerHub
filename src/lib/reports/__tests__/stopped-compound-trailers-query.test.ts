import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "path";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { HISTORICAL_LIST_PAGE_SIZE } from "@/lib/reports/historical-lists-query";
import { loadStoppedCompoundTrailers } from "@/lib/reports/stopped-compound-trailers-query";
import { STOPPED_COMPOUND_ACTIVITY_EVENT_TYPES } from "@/lib/reports/stopped-compound-trailers";

type QueryResult = { data: unknown[] | null; error: unknown };

class QueryChain {
  private departureNull = false;
  private from = 0;
  private to = Number.POSITIVE_INFINITY;
  private eventTypes: string[] | null = null;

  constructor(
    private readonly table: string,
    private readonly rows: unknown[],
    private readonly onCall: (info: { table: string; departureNull: boolean; from: number; to: number }) => void,
  ) {}

  select() {
    return this;
  }

  is(column: string, value: unknown) {
    if (this.table === "trailers" && column === "departure_date" && value === null) {
      this.departureNull = true;
    }
    return this;
  }

  in(column: string, values: string[]) {
    if (column === "event_type") {
      this.eventTypes = values;
    }
    return this;
  }

  not() {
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
    this.onCall({ table: this.table, departureNull: this.departureNull, from: this.from, to: this.to });
    let rows = this.rows;
    if (this.table === "trailers" && this.departureNull) {
      rows = (this.rows as Array<{ departure_date?: string | null }>).filter((row) => !row.departure_date);
    }
    if (this.eventTypes) {
      rows = (rows as Array<{ event_type?: string | null }>).filter((row) => this.eventTypes?.includes(row.event_type ?? ""));
    }
    const sliced = rows.slice(this.from, this.to + 1);
    return Promise.resolve({ data: sliced, error: null } satisfies QueryResult).then(
      onfulfilled ?? undefined,
      onrejected ?? undefined,
    );
  }
}

const liveStopped = {
  id: "live-1",
  trailer_number: "FS-LIVE",
  compound_position: "P01",
  load_status: "loaded",
  customer: "Customer A",
  trailer_source: "company",
  external_company: null,
  is_local: false,
  arrival_date: "2026-08-10T12:00:00.000Z",
  created_at: "2026-08-10T12:00:00.000Z",
  departure_date: null,
  operational_status: "In Compound",
};

const createClient = (rowsByTable: Record<string, unknown[]>) => {
  const calls: Array<{ table: string; departureNull: boolean; from: number; to: number }> = [];
  const client = {
    from(table: string) {
      return new QueryChain(table, rowsByTable[table] ?? [], (info) => calls.push(info));
    },
  } as unknown as SupabaseClient<Database>;
  return { client, calls };
};

describe("stopped compound trailers canonical loader", () => {
  it("pages undeparted trailers so historical departed rows cannot hide live compound stock", async () => {
    const departed = Array.from({ length: HISTORICAL_LIST_PAGE_SIZE }, (_, index) => ({
      id: `old-${index}`,
      trailer_number: `OLD${index}`,
      compound_position: "P02",
      load_status: "empty",
      customer: "Old",
      trailer_source: "company",
      external_company: null,
      is_local: false,
      arrival_date: "2025-01-01T12:00:00.000Z",
      created_at: "2025-01-01T12:00:00.000Z",
      departure_date: "2025-01-02",
      operational_status: "Departed",
    }));

    const { client, calls } = createClient({
      trailers: [...departed, liveStopped],
      export_allocations: [],
      delivery_bookings: [],
      trailer_activity_log: [],
    });

    const records = await loadStoppedCompoundTrailers(client, { now: "2026-08-21T12:00:00.000Z" });
    expect(records.map((row) => row.id)).toEqual(["live-1"]);
    expect(calls.some((call) => call.table === "trailers" && call.departureNull)).toBe(true);
    expect(calls.filter((call) => call.table === "trailers").some((call) => call.from === 0 && call.to === HISTORICAL_LIST_PAGE_SIZE - 1)).toBe(true);
  });

  it("pages more than 1000 undeparted trailers so the newest live row is still counted", async () => {
    const undepartedElsewhere = Array.from({ length: HISTORICAL_LIST_PAGE_SIZE }, (_, index) => ({
      id: `wait-${index}`,
      trailer_number: `WAIT${index}`,
      compound_position: null,
      load_status: "empty",
      customer: "Waiting",
      trailer_source: "company",
      external_company: null,
      is_local: false,
      arrival_date: "2026-08-10T12:00:00.000Z",
      created_at: "2026-08-10T12:00:00.000Z",
      departure_date: null,
      operational_status: "Awaiting Position",
    }));

    const { client } = createClient({
      trailers: [...undepartedElsewhere, liveStopped],
      export_allocations: [],
      delivery_bookings: [],
      trailer_activity_log: [],
    });

    const records = await loadStoppedCompoundTrailers(client, { now: "2026-08-21T12:00:00.000Z" });
    expect(records.map((row) => row.id)).toEqual(["live-1"]);
  });

  it("uses arrival_date before activity fallback and does not double-count activity rows", async () => {
    const { client } = createClient({
      trailers: [liveStopped],
      export_allocations: [],
      delivery_bookings: [],
      trailer_activity_log: [
        { trailer_id: "live-1", event_type: "compound_entered", created_at: "2026-08-01T12:00:00.000Z" },
        { trailer_id: "live-1", event_type: "compound_entered", created_at: "2026-08-02T12:00:00.000Z" },
        { trailer_id: "live-1", event_type: "arrived", created_at: "2026-08-03T12:00:00.000Z" },
      ],
    });

    const records = await loadStoppedCompoundTrailers(client, { now: "2026-08-21T12:00:00.000Z" });
    expect(records).toHaveLength(1);
    expect(records[0]?.entryAt).toBe("2026-08-10T12:00:00.000Z");
  });

  it("falls back to activity when arrival_date is missing", async () => {
    const { client } = createClient({
      trailers: [{ ...liveStopped, arrival_date: null }],
      export_allocations: [],
      delivery_bookings: [],
      trailer_activity_log: [
        { trailer_id: "live-1", event_type: "note", created_at: "2026-08-01T12:00:00.000Z" },
        { trailer_id: "live-1", event_type: "compound_entered", created_at: "2026-08-11T12:00:00.000Z" },
        { trailer_id: "live-1", event_type: "arrived", created_at: "2026-08-10T12:00:00.000Z" },
      ],
    });

    const records = await loadStoppedCompoundTrailers(client, { now: "2026-08-21T12:00:00.000Z" });
    expect(records).toHaveLength(1);
    expect(records[0]?.entryAt).toBe("2026-08-10T12:00:00.000Z");
  });

  it("excludes local, waiting/no-bay, departed, and off-compound export or delivery trailers", async () => {
    const base = { ...liveStopped };
    const { client } = createClient({
      trailers: [
        { ...base, id: "present" },
        { ...base, id: "local", is_local: true, trailer_number: "LOCAL1" },
        { ...base, id: "waiting", compound_position: null, trailer_number: "WAIT1" },
        { ...base, id: "invalid-bay", compound_position: "YARD", trailer_number: "YARD1" },
        { ...base, id: "export-off", trailer_number: "EXP1" },
        { ...base, id: "delivery-off", trailer_number: "DEL1" },
      ],
      export_allocations: [{ id: "e1", trailer_id: "export-off", status: "delivered_empty" }],
      delivery_bookings: [{ id: "d1", trailer_id: "delivery-off", status: "on_delivery", booking_reference: "BK", customer: "C", delivery_location: "X" }],
      trailer_activity_log: [],
    });

    const records = await loadStoppedCompoundTrailers(client, { now: "2026-08-21T12:00:00.000Z" });
    expect(records.map((row) => row.id)).toEqual(["present"]);
  });

  it("is the loader used by both the dashboard KPI and the stopped-trailers report", () => {
    const dashboard = readFileSync(path.resolve(process.cwd(), "src/components/dashboard/trailer-dashboard.tsx"), "utf8");
    const report = readFileSync(path.resolve(process.cwd(), "src/components/reports/stopped-trailers-report.tsx"), "utf8");
    expect(dashboard).toContain("loadStoppedCompoundTrailers");
    expect(report).toContain("loadStoppedCompoundTrailers");
    expect(report).not.toContain(".limit(5000)");
    expect(STOPPED_COMPOUND_ACTIVITY_EVENT_TYPES).toEqual([
      "compound_entered",
      "compound_position_changed",
      "arrived",
      "vessel_arrived",
    ]);
  });
});
