import { describe, expect, it } from "vitest";
import { createHistoryDateRange } from "@/lib/history-date-range";
import {
  DASHBOARD_SEARCH_IN_CHUNK,
  loadDashboardSearchData,
  readSearchLoadError,
  type DashboardSearchFilter,
} from "@/lib/search/dashboard-search-load";
import {
  historicalSearchHitLabel,
  partitionDashboardSearchTrailers,
} from "@/lib/search/dashboard-search-presentation";

type QueryRow = Record<string, unknown> & { id: string };

type RecordedQuery = {
  table: string;
  orFilter: string;
  ilike: Array<[string, string]>;
  isNull: string[];
  gte: Array<[string, string]>;
  inLists: Array<{ column: string; size: number }>;
};

const range = createHistoryDateRange("today", "2026-10-05");

const visit = (overrides: Partial<QueryRow>): QueryRow => ({
  id: "trailer",
  trailer_number: "16510TBX",
  load_status: "loaded",
  customer: "Example",
  consignee: null,
  container_number: null,
  compound_position: null,
  arrival_date: "2026-08-01T08:00:00.000Z",
  departure_date: null,
  trailer_source: "company",
  external_company: null,
  external_reference: null,
  is_local: false,
  operational_status: "In Compound",
  ...overrides,
});

const currentVisit = visit({
  id: "current-16510",
  trailer_number: "16510TBX",
  compound_position: "P12",
  arrival_date: "2026-10-05T08:00:00.000Z",
  departure_date: null,
  operational_status: "In Compound",
});

const departedAugust = visit({
  id: "departed-august",
  trailer_number: "16510tbx",
  arrival_date: "2026-08-20T08:00:00.000Z",
  departure_date: "2026-08-28T18:00:00.000Z",
  operational_status: "Departed",
});

const departedJune = visit({
  id: "departed-june",
  trailer_number: "16510TBX",
  arrival_date: "2026-06-02T08:00:00.000Z",
  departure_date: "2026-06-11T12:00:00.000Z",
  operational_status: "Departed",
});

const otherTrailer = visit({
  id: "other-trailer",
  trailer_number: "99999ZZZ",
  arrival_date: "2026-10-04T08:00:00.000Z",
});

class QueryMock {
  private orFilter = "";
  private readonly ilikeFilters = new Map<string, string>();
  private readonly isNull: string[] = [];
  private readonly gteFilters: Array<[string, string]> = [];
  private readonly lteFilters: Array<[string, string]> = [];
  private readonly inLists: Array<{ column: string; values: readonly unknown[] }> = [];
  private limitCount: number | null = null;
  private rangeFrom = 0;
  private rangeTo: number | null = null;

  constructor(
    private readonly table: string,
    private readonly tables: Record<string, QueryRow[]>,
    private readonly recorded: RecordedQuery[],
  ) {}

  select() {
    return this;
  }

  or(filters: string) {
    this.orFilter = filters;
    return this;
  }

  ilike(column: string, pattern: string) {
    this.ilikeFilters.set(column, pattern);
    return this;
  }

  is(column: string, value: null) {
    if (value === null) {
      this.isNull.push(column);
    }
    return this;
  }

  gte(column: string, value: string) {
    this.gteFilters.push([column, value]);
    return this;
  }

  lte(column: string, value: string) {
    this.lteFilters.push([column, value]);
    return this;
  }

  in(column: string, values: readonly unknown[]) {
    this.inLists.push({ column, values });
    return this;
  }

  not() {
    return this;
  }

  eq() {
    return this;
  }

  order() {
    return this;
  }

  limit(count: number) {
    this.limitCount = count;
    return this;
  }

  range(from: number, to: number) {
    this.rangeFrom = from;
    this.rangeTo = to;
    return this;
  }

  private record() {
    this.recorded.push({
      table: this.table,
      orFilter: this.orFilter,
      ilike: Array.from(this.ilikeFilters.entries()),
      isNull: [...this.isNull],
      gte: [...this.gteFilters],
      inLists: this.inLists.map((entry) => ({ column: entry.column, size: entry.values.length })),
    });
  }

  private matchesIlike(row: QueryRow) {
    for (const [column, pattern] of this.ilikeFilters.entries()) {
      const value = String(row[column] ?? "");
      const expression = pattern.replace(/\\([%_\\])/g, "$1");
      if (expression.includes("%")) {
        const token = expression.replace(/%/g, "").toLowerCase();
        if (!value.toLowerCase().includes(token)) {
          return false;
        }
      } else if (value.toLowerCase() !== expression.toLowerCase()) {
        return false;
      }
    }
    return true;
  }

  private matchesOr(row: QueryRow) {
    if (!this.orFilter) {
      return true;
    }

    const tokens = Array.from(this.orFilter.matchAll(/%([^%]+)%/g)).map((match) => match[1]?.toLowerCase() ?? "");
    if (tokens.length === 0) {
      return false;
    }

    const haystack = Object.values(row)
      .filter((value) => typeof value === "string")
      .join(" ")
      .toLowerCase();
    return tokens.some((token) => token && haystack.includes(token));
  }

  private matchingRows() {
    return (this.tables[this.table] ?? []).filter((row) => {
      if (this.isNull.includes("departure_date") && row.departure_date != null && row.departure_date !== "") {
        return false;
      }
      if (this.gteFilters.some(([column]) => column === "arrival_date") && row.arrival_date == null) {
        return false;
      }
      if (this.gteFilters.some(([column]) => column === "departure_date") && row.departure_date == null) {
        return false;
      }
      return this.matchesIlike(row) && this.matchesOr(row);
    });
  }

  private oversizedInList() {
    return this.inLists.find((entry) => entry.values.length > DASHBOARD_SEARCH_IN_CHUNK);
  }

  then(onFulfilled?: (value: { data: QueryRow[] | null; error: { message: string; hint: string; details: string; code: string } | null }) => unknown, onRejected?: (reason: unknown) => unknown) {
    this.record();
    const oversized = this.oversizedInList();
    if (this.table === "trailers" && !this.orFilter && this.ilikeFilters.size === 0 && this.isNull.length === 0 && this.gteFilters.length === 0) {
      return Promise.reject(new Error("Unbounded trailers read.")).then(onFulfilled, onRejected);
    }

    if (oversized) {
      return Promise.resolve({
        data: null,
        error: {
          message: "TypeError: Failed to fetch",
          details: "",
          hint: `Your request URL is ${oversized.values.length * 37} characters. If filtering with large arrays (e.g., .in('${oversized.column}', [200+ IDs])), consider using an RPC function instead.`,
          code: "",
        },
      }).then(onFulfilled, onRejected);
    }

    let rows = this.matchingRows();
    if (this.rangeTo !== null) {
      rows = rows.slice(this.rangeFrom, this.rangeTo + 1);
    }
    if (this.limitCount !== null) {
      rows = rows.slice(0, this.limitCount);
    }

    return Promise.resolve({ data: rows, error: null }).then(onFulfilled, onRejected);
  }
}

const createSupabase = (tables: Record<string, QueryRow[]>) => {
  const recorded: RecordedQuery[] = [];
  return {
    recorded,
    from(table: string) {
      return new QueryMock(table, tables, recorded);
    },
  };
};

const searchTables = () => ({
  trailers: [currentVisit, departedAugust, departedJune, otherTrailer],
  company_trailers: [{ id: "fleet-16510", trailer_number: "16510TBX", prefix: "16510", numeric_part: 16510 }],
  export_allocations: [],
  delivery_bookings: [],
  vessel_operation_trailers: [],
  vessel_operations: [],
  trailer_events: [],
});

describe("dashboard trailer search load", () => {
  it("surfaces the plain Supabase URL-length error that the page previously replaced", () => {
    const supabaseError = {
      message: "TypeError: Failed to fetch",
      details: "",
      hint: "Your request URL is 12000 characters. If filtering with large arrays (e.g., .in('id', [200+ IDs])), consider using an RPC function instead.",
      code: "",
    };

    expect(supabaseError instanceof Error).toBe(false);
    expect(supabaseError instanceof Error ? supabaseError.message : "Unable to load search data.").toBe("Unable to load search data.");
    expect(readSearchLoadError(supabaseError)).toContain(".in(");
    expect(readSearchLoadError(supabaseError)).not.toBe("Unable to load search data.");
  });

  it("searching exact trailer number 16510tbx returns current and departed visits without an unbounded in() list", async () => {
    const supabase = createSupabase(searchTables());
    const result = await loadDashboardSearchData(supabase as never, {
      search: "16510tbx",
      activeFilter: null,
      historyDateRange: range,
    });

    const ids = result.trailers.map((row) => row.id);
    expect(ids).toEqual(["current-16510", "departed-august", "departed-june"]);
    expect(ids).not.toContain("other-trailer");

    const partitioned = partitionDashboardSearchTrailers(result.trailers);
    expect(partitioned.active.map((row) => row.id)).toEqual(["current-16510"]);
    expect(partitioned.historical.map((row) => row.id)).toEqual(["departed-august", "departed-june"]);
    expect(new Set(partitioned.historical.map((row) => row.departure_date)).size).toBe(2);

    const label = historicalSearchHitLabel();
    expect(label.group).toBe("Historical movements");
    expect(label.status).toBe("Departed");
    expect(label.location).toBe("Not in Compound");

    const trailerQueries = supabase.recorded.filter((query) => query.table === "trailers");
    expect(trailerQueries.length).toBeGreaterThan(0);
    expect(trailerQueries.every((query) => query.orFilter || query.ilike.length > 0 || query.isNull.length > 0 || query.gte.length > 0)).toBe(true);
    expect(trailerQueries.some((query) => query.ilike.some(([column, pattern]) => column === "trailer_number" && pattern.toLowerCase() === "16510tbx"))).toBe(true);
    expect(trailerQueries.some((query) => query.isNull.includes("departure_date"))).toBe(false);
    expect(supabase.recorded.flatMap((query) => query.inLists).every((list) => list.size <= DASHBOARD_SEARCH_IN_CHUNK)).toBe(true);
    expect(supabase.recorded.some((query) => query.table === "trailer_events" && query.inLists.some((list) => list.column === "trailer_id"))).toBe(true);
  });

  it("keeps a departed exact match out of current dashboard filters", async () => {
    const supabase = createSupabase(searchTables());
    const result = await loadDashboardSearchData(supabase as never, {
      search: "16510tbx",
      activeFilter: "compound" satisfies DashboardSearchFilter,
      historyDateRange: range,
    });

    expect(result.trailers.map((row) => row.id)).toEqual(["current-16510"]);
    expect(supabase.recorded.filter((query) => query.table === "trailers").every((query) => query.isNull.includes("departure_date"))).toBe(true);
  });

  it("chunks relation filters once current trailers exceed the URL-safe in() size", async () => {
    const currentTrailers = Array.from({ length: 100 }, (_, index) =>
      visit({
        id: `current-${index}`,
        trailer_number: `CUR${index}`,
        departure_date: null,
        arrival_date: `2026-10-05T08:00:00.000Z`,
      }),
    );
    const supabase = createSupabase({
      trailers: currentTrailers,
      company_trailers: [],
      export_allocations: [],
      delivery_bookings: [],
      vessel_operation_trailers: [],
      vessel_operations: [],
      trailer_events: [],
    });

    const result = await loadDashboardSearchData(supabase as never, {
      search: "",
      activeFilter: "empty",
      historyDateRange: range,
    });

    expect(result.trailers).toHaveLength(100);
    const inLists = supabase.recorded.flatMap((query) => query.inLists);
    expect(inLists.some((list) => list.column === "trailer_id" && list.size === DASHBOARD_SEARCH_IN_CHUNK)).toBe(true);
    expect(inLists.every((list) => list.size <= DASHBOARD_SEARCH_IN_CHUNK)).toBe(true);
    expect(supabase.recorded.filter((query) => query.table === "trailers").every((query) => query.isNull.includes("departure_date"))).toBe(true);
  });

  it("does not query Supabase before a search term or dashboard filter exists", async () => {
    const supabase = createSupabase(searchTables());
    const result = await loadDashboardSearchData(supabase as never, {
      search: "   ",
      activeFilter: null,
      historyDateRange: range,
    });

    expect(result.trailers).toEqual([]);
    expect(supabase.recorded).toEqual([]);
  });
});
