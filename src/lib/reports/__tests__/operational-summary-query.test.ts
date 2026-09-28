import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { HISTORICAL_LIST_ID_CHUNK, HISTORICAL_LIST_PAGE_SIZE } from "@/lib/reports/historical-lists-query";
import {
  formatOperationalSummaryLoadError,
  loadOperationalSummaryEvents,
  logOperationalSummaryLoadError,
  OperationalSummaryLoadError,
  readPostgrestErrorFields,
  type OperationalSummaryQueryStage,
} from "@/lib/reports/operational-summary-query";

type QueryResult = { data: unknown[] | null; error: unknown };

class QueryChain {
  private usedIn = false;
  private from = 0;
  private to = Number.POSITIVE_INFINITY;

  constructor(
    private readonly resolveResult: (usedIn: boolean) => QueryResult,
    private readonly onIn?: (count: number) => void,
    private readonly onRange?: (from: number, to: number) => void,
  ) {}

  select() {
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
    this.onRange?.(from, to);
    return this;
  }

  in(_column: string, values: string[]) {
    this.usedIn = true;
    this.onIn?.(values.length);
    return this;
  }

  then<TResult1, TResult2 = never>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ) {
    const resolved = this.resolveResult(this.usedIn);
    const result: QueryResult = resolved.error || !resolved.data
      ? resolved
      : { data: resolved.data.slice(this.from, this.to === Number.POSITIVE_INFINITY ? undefined : this.to + 1), error: null };
    return Promise.resolve(result).then(onfulfilled ?? undefined, onrejected ?? undefined);
  }
}

const empty: QueryResult = { data: [], error: null };

const createClient = (
  results: Partial<Record<OperationalSummaryQueryStage, QueryResult>>,
  onIn?: (table: string, count: number) => void,
) =>
  ({
    from(table: string) {
      return new QueryChain(
        (usedIn) => {
          if (table === "vessel_operation_trailers") {
            return results[usedIn ? "vessel_trailer_lookup" : "vessel_trailers"] ?? empty;
          }
          if (table === "vessel_operations") {
            return results.vessel_operations ?? empty;
          }
          if (table === "trailers") {
            return results[usedIn ? "trailer_lookup" : "departures"] ?? empty;
          }
          if (table === "delivery_bookings") {
            return results.delivery_bookings ?? empty;
          }
          if (table === "export_allocations") {
            return results.export_allocations ?? empty;
          }
          return empty;
        },
        (count) => onIn?.(table, count),
      );
    },
  }) as unknown as SupabaseClient<Database>;

const postgrestError = {
  code: "PGRST123",
  message: "JSON could not be generated",
  details: "URI too long",
  hint: "Reduce the number of values in the in() filter",
  apikey: "should-not-leak",
  Authorization: "Bearer should-not-leak",
};

describe("operational summary query diagnostics", () => {
  it("reports the failing query stage and retains PostgREST code, message, details, and hint", async () => {
    const client = createClient({
      vessel_trailers: { data: null, error: postgrestError },
    });

    await expect(loadOperationalSummaryEvents(client)).rejects.toMatchObject({
      name: "OperationalSummaryLoadError",
      stage: "vessel_trailers",
      code: "PGRST123",
      queryMessage: "JSON could not be generated",
      details: "URI too long",
      hint: "Reduce the number of values in the in() filter",
      message: "Unable to load Operational Summary: vessel_trailers — JSON could not be generated",
    });
  });

  it("attributes a later lookup failure to trailer_lookup instead of a generic load error", async () => {
    const client = createClient({
      export_allocations: {
        data: [{ id: "exp-1", trailer_id: "trailer-1", trailer_number: "FS1", status: "collected_loaded" }],
        error: null,
      },
      trailer_lookup: { data: null, error: postgrestError },
    });

    await expect(loadOperationalSummaryEvents(client)).rejects.toMatchObject({
      stage: "trailer_lookup",
      code: "PGRST123",
      queryMessage: "JSON could not be generated",
      details: "URI too long",
      hint: "Reduce the number of values in the in() filter",
    });
  });

  it("does not copy tokens, auth headers, or keys into the retained diagnostic fields", () => {
    const fields = readPostgrestErrorFields(postgrestError);
    expect(fields).toEqual({
      code: "PGRST123",
      message: "JSON could not be generated",
      details: "URI too long",
      hint: "Reduce the number of values in the in() filter",
    });
    expect(JSON.stringify(fields)).not.toMatch(/should-not-leak|Bearer|apikey/i);
  });

  it("logs a structured diagnostic without sensitive payload keys", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    logOperationalSummaryLoadError(
      new OperationalSummaryLoadError({
        stage: "vessel_trailer_lookup",
        code: "PGRST123",
        message: "Requested Range Not Satisfiable",
        details: "URI too long",
        hint: "Use fewer ids",
      }),
    );
    expect(spy).toHaveBeenCalledWith("[operational-summary]", {
      stage: "vessel_trailer_lookup",
      code: "PGRST123",
      message: "Requested Range Not Satisfiable",
      details: "URI too long",
      hint: "Use fewer ids",
    });
    const logged = JSON.stringify(spy.mock.calls[0]);
    expect(logged).not.toMatch(/token|authorization|apikey|password|secret/i);
    spy.mockRestore();
  });

  it("formats the user-facing banner from stage and message", () => {
    const error = new OperationalSummaryLoadError({
      stage: "delivery_bookings",
      code: "PGRST201",
      message: "Could not find a relationship",
      details: "ambiguous",
      hint: "use a hint",
    });
    expect(formatOperationalSummaryLoadError(error)).toBe(
      "Unable to load Operational Summary: delivery_bookings — Could not find a relationship",
    );
  });

  it("does not return empty events after a failed query", async () => {
    const client = createClient({
      departures: { data: null, error: { message: "statement timeout", code: "57014", details: null, hint: null } },
    });
    await expect(loadOperationalSummaryEvents(client)).rejects.toBeInstanceOf(OperationalSummaryLoadError);
  });

  it("keeps a successful empty load as valid empty events, not an error", async () => {
    const events = await loadOperationalSummaryEvents(createClient({}));
    expect(events).toEqual([]);
  });

  it("chunks trailer_lookup ids at the Historical Lists size of 200", async () => {
    const inSizes: number[] = [];
    const exportRows = Array.from({ length: 250 }, (_, index) => ({
      id: `exp-${index}`,
      trailer_id: `trailer-${index}`,
      trailer_number: `FS${index}`,
      status: "allocated",
    }));
    await loadOperationalSummaryEvents(
      createClient(
        {
          export_allocations: { data: exportRows, error: null },
          trailer_lookup: { data: [], error: null },
        },
        (table, count) => {
          if (table === "trailers") inSizes.push(count);
        },
      ),
    );
    expect(inSizes).toEqual([200, 50]);
  });

  it("maps a successful load using the same arrival semantics as before", async () => {
    const events = await loadOperationalSummaryEvents(
      createClient({
        vessel_trailers: {
          data: [
            {
              id: "vot-1",
              trailer_number: "FS1",
              customer: "Customer A",
              booking_reference: "BK-1",
              load_status: "Loaded",
              planning_notes: null,
              arrived_at: "2026-08-21T08:00:00.000Z",
              arrival_confirmed_at: "2026-08-21T09:15:00.000Z",
              arrival_status: "arrived",
              status: "arrived",
              cancelled_at: null,
              no_show_at: null,
              vessel_operation_id: "op-1",
              ownership_type: "company",
              trailer_source: "company",
              external_company: null,
            },
          ],
          error: null,
        },
        vessel_operations: {
          data: [{ id: "op-1", vessel_name: "ISLANDER", origin_port: "POOLE" }],
          error: null,
        },
      }),
    );

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      id: "arrival:vot-1",
      movementType: "arrival",
      occurredAt: "2026-08-21T09:15:00.000Z",
      trailerNumber: "FS1",
      customer: "Customer A",
      sourceOrDestination: "ISLANDER / POOLE",
    });
  });

  it("pages vessel trailers past 1000 historical rows so a recent arrival remains visible", async () => {
    const historical = Array.from({ length: HISTORICAL_LIST_PAGE_SIZE }, (_, index) => ({
      id: `old-${index}`,
      trailer_number: `OLD${index}`,
      customer: null,
      booking_reference: null,
      load_status: null,
      planning_notes: null,
      arrived_at: null,
      arrival_confirmed_at: null,
      arrival_status: "expected",
      status: "expected",
      cancelled_at: null,
      no_show_at: null,
      vessel_operation_id: "op-old",
      ownership_type: "company",
      trailer_source: "company",
      external_company: null,
    }));
    const recent = {
      id: "vot-recent",
      trailer_number: "FS-RECENT",
      customer: "Customer A",
      booking_reference: "BK-NEW",
      load_status: "Loaded",
      planning_notes: null,
      arrived_at: "2026-08-21T08:00:00.000Z",
      arrival_confirmed_at: "2026-08-21T09:15:00.000Z",
      arrival_status: "arrived",
      status: "arrived",
      cancelled_at: null,
      no_show_at: null,
      vessel_operation_id: "op-1",
      ownership_type: "company",
      trailer_source: "company",
      external_company: null,
    };

    const events = await loadOperationalSummaryEvents(
      createClient({
        vessel_trailers: { data: [...historical, recent], error: null },
        vessel_operations: {
          data: [{ id: "op-1", vessel_name: "ISLANDER", origin_port: "POOLE" }],
          error: null,
        },
      }),
    );

    expect(events.map((event) => event.id)).toContain("arrival:vot-recent");
    expect(events).toHaveLength(1);
  });
});

describe("operational summary error-state UI", () => {
  const source = readFileSync(path.resolve(process.cwd(), "src/components/reports/operational-summary-report.tsx"), "utf8");

  it("shows the staged error on the banner and does not render KPI zeros after a failed load", () => {
    expect(source).toContain("{error ? <p className=\"rounded-xl border border-rose-300 bg-rose-950/40 p-3 text-sm text-rose-200\">{error}</p> : null}");
    expect(source).toContain("{!isLoading && !error ? (");
    expect(source).toContain("{!error ? (");
    expect(source).not.toContain("Unable to load operational summary. Please try again.");
    expect(source).toContain("setEvents([])");
    expect(source).toContain("logOperationalSummaryLoadError");
    expect(source).toContain("formatOperationalSummaryLoadError");
  });

  it("does not change the successful-path KPI and print totals", () => {
    expect(source).toContain('{ label: "Arrivals", value: summary.kpis.arrivals }');
    expect(source).toContain('{ label: "Departures", value: summary.kpis.departures }');
    expect(source).toContain('{ label: "Deliveries", value: summary.kpis.deliveries }');
    expect(source).toContain('{ label: "Collections", value: summary.kpis.collections }');
    expect(source).toContain('{ label: "Outsourcings", value: summary.kpis.outsourcings }');
    expect(source).toContain('[...summary.dailyRows, summary.dailyTotal]');
  });

  it("chunks lookup ids using the Historical Lists helper and pages primary sources", () => {
    const querySource = readFileSync(path.resolve(process.cwd(), "src/lib/reports/operational-summary-query.ts"), "utf8");
    expect(HISTORICAL_LIST_ID_CHUNK).toBe(200);
    expect(querySource).toContain("fetchByIdChunks(exportTrailerIds");
    expect(querySource).toContain("fetchByIdChunks(sourceIds");
    expect(querySource).toContain("fetchAllPagedRows");
    expect(querySource).toContain("queryPagedStage(\"vessel_trailers\"");
    expect(querySource).toContain("queryPagedStage(\"departures\"");
    expect(querySource).toContain("queryPagedStage(\"delivery_bookings\"");
    expect(querySource).toContain("queryPagedStage(\"export_allocations\"");
  });
});
