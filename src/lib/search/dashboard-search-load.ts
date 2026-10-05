import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import {
  buildActiveDeliveryStatusByTrailerId,
  EXPORT_ACTIVE_STATUS_QUERY_VALUES,
  normalizeExportAllocationStatus,
} from "@/lib/export-allocation";
import type { HistoryDateRangeValue } from "@/lib/history-date-range";
import { paddedQueryWindow } from "@/lib/reports/historical-lists";
import { buildIlikeOrFilter, buildIlikePatterns } from "@/lib/search/global-search";

/**
 * PostgREST puts `.in()` lists in the request URL. supabase-js warns once that
 * URL passes 8000 characters, which happens around 200 UUID filters. Stay under
 * that so a growing departed-trailer history cannot fail the search page.
 */
export const DASHBOARD_SEARCH_IN_CHUNK = 80;
export const DASHBOARD_SEARCH_TEXT_LIMIT = 80;
const SEARCH_PAGE_SIZE = 200;
const SEARCH_MAX_PAGES = 50;
const EXACT_VISIT_PAGE_SIZE = 100;
const EXACT_VISIT_MAX_PAGES = 20;

const TRAILER_COLUMNS =
  "id, trailer_number, load_status, customer, consignee, container_number, compound_position, arrival_date, departure_date, trailer_source, external_company, external_reference, is_local, operational_status";
const TRAILER_SEARCH_FIELDS = [
  "trailer_number",
  "customer",
  "consignee",
  "container_number",
  "compound_position",
  "trailer_source",
  "external_company",
  "external_reference",
];
const COMPANY_COLUMNS = "id, trailer_number, prefix, numeric_part";
const EXPORT_COLUMNS = "id, trailer_id, status, customer, collection_date, haulier, booking_reference, updated_at";
const DELIVERY_COLUMNS =
  "id, trailer_id, delivery_date, delivery_time, customer, consignee, delivery_location, booking_reference, escort_required, status, notes, created_at, updated_at, delivered_at, waiting_collection_since, collection_due_date, collected_at, demurrage_free_days, demurrage_daily_rate, demurrage_currency, demurrage_notes";
const VESSEL_TRAILER_COLUMNS =
  "id, vessel_operation_id, trailer_id, trailer_number, customer, booking_reference, load_status, load_description, temperature_required, expected_front_temperature, expected_rear_temperature, expected_temperature_unit, priority_level, priority_reason, planned_destination, planning_notes, status, arrived_at, arrival_status, arrival_confirmed_at, arrival_record_id, arrival_confirmed_by, inspection_started_at, inspection_completed_at, position_assigned_at, assigned_position, has_damage, has_temperature_alert, created_at, updated_at";
const VESSEL_OPERATION_COLUMNS =
  "id, vessel_name, sailing_reference, origin_port, berth, expected_arrival_at, actual_arrival_at, status, list_status, list_confirmed_at, list_confirmed_by, notes, created_at, updated_at";
const EVENT_COLUMNS = "id, trailer_id, trailer_number, event_type, event_description, old_value, new_value, created_at, created_by";

export type DashboardSearchFilter =
  | "compound"
  | "empty"
  | "loaded"
  | "maintenance"
  | "local"
  | "source_outsourced"
  | "source_company"
  | "arrivals_today"
  | "departures_today";

export type DashboardSearchLoadInput = {
  search: string;
  activeFilter: DashboardSearchFilter | null;
  historyDateRange: HistoryDateRangeValue;
};

export type DashboardSearchExportAllocation = {
  id: string;
  status: ReturnType<typeof normalizeExportAllocationStatus>;
  customer?: string | null;
  collection_date?: string | null;
  haulier?: string | null;
  booking_reference?: string | null;
};

export type DashboardSearchTrailer = {
  id: string;
  trailer_number?: string | null;
  load_status?: string | null;
  customer?: string | null;
  consignee?: string | null;
  container_number?: string | null;
  compound_position?: string | null;
  arrival_date?: string | null;
  departure_date?: string | null;
  trailer_source?: string | null;
  external_company?: string | null;
  external_reference?: string | null;
  is_local?: boolean | null;
  operational_status?: string | null;
  active_delivery_status?: string | null;
  active_export_allocation?: DashboardSearchExportAllocation | null;
};

export type DashboardSearchLoadResult = {
  trailers: DashboardSearchTrailer[];
  companyTrailers: Array<{ id: string; trailer_number?: string | null; prefix?: string | null; numeric_part?: number | null }>;
  deliveryBookings: Array<{ id: string; trailer_id: string; status: string }>;
  vesselOperationTrailers: Array<Record<string, unknown> & { id: string; vessel_operation_id?: string }>;
  vesselOperations: Array<Record<string, unknown> & { id: string }>;
  trailerEvents: Array<Record<string, unknown> & { id: string }>;
};

type SearchErrorShape = { message?: string; hint?: string; details?: string; code?: string };
type QueryResult = { data: unknown[] | null; error: SearchErrorShape | null };

type LooseQuery = {
  select: (columns: string) => LooseQuery;
  or: (filters: string) => LooseQuery;
  ilike: (column: string, pattern: string) => LooseQuery;
  is: (column: string, value: null) => LooseQuery;
  gte: (column: string, value: string) => LooseQuery;
  lte: (column: string, value: string) => LooseQuery;
  in: (column: string, values: readonly string[]) => LooseQuery;
  not: (column: string, operator: string, value: string) => LooseQuery;
  eq: (column: string, value: string | number) => LooseQuery;
  order: (column: string, options?: { ascending?: boolean }) => LooseQuery;
  limit: (count: number) => LooseQuery;
  range: (from: number, to: number) => LooseQuery;
} & PromiseLike<QueryResult>;

type SearchScope =
  | { kind: "text" }
  | { kind: "current" }
  | { kind: "arrivals"; fromIso: string; toIso: string }
  | { kind: "departures"; fromIso: string; toIso: string };

const emptyResult = (): DashboardSearchLoadResult => ({
  trailers: [],
  companyTrailers: [],
  deliveryBookings: [],
  vesselOperationTrailers: [],
  vesselOperations: [],
  trailerEvents: [],
});

export function readSearchLoadError(error: unknown): string {
  if (error instanceof Error) {
    const message = error.message.trim();
    if (message) {
      return message;
    }
  }

  if (error && typeof error === "object") {
    const record = error as SearchErrorShape;
    const message = typeof record.message === "string" ? record.message.trim() : "";
    const hint = typeof record.hint === "string" ? record.hint.trim() : "";
    const combined = [message, hint].filter(Boolean).join(" ");
    if (combined) {
      return combined;
    }
  }

  return "Unable to load search data.";
}

export function chunkSearchIds(ids: readonly string[], chunkSize = DASHBOARD_SEARCH_IN_CHUNK): string[][] {
  const unique = Array.from(new Set(ids.map((id) => id.trim()).filter(Boolean)));
  const chunks: string[][] = [];
  for (let index = 0; index < unique.length; index += chunkSize) {
    chunks.push(unique.slice(index, index + chunkSize));
  }
  return chunks;
}

const escapeIlikeExact = (value: string) => value.replace(/[%_\\]/g, (character) => `\\${character}`);

const fromTable = (supabase: SupabaseClient<Database>, table: string) =>
  supabase.from(table as "trailers") as unknown as LooseQuery;

const throwQueryError = (error: SearchErrorShape | null | undefined) => {
  if (error) {
    throw new Error(readSearchLoadError(error));
  }
};

const execute = async (query: LooseQuery) => {
  const result = await query;
  throwQueryError(result.error);
  return result.data ?? [];
};

const scopeFor = (input: DashboardSearchLoadInput): SearchScope => {
  if (input.activeFilter === "arrivals_today" || input.activeFilter === "departures_today") {
    const window = paddedQueryWindow(input.historyDateRange);
    return input.activeFilter === "arrivals_today"
      ? { kind: "arrivals", fromIso: window.fromIso, toIso: window.toIso }
      : { kind: "departures", fromIso: window.fromIso, toIso: window.toIso };
  }

  if (input.activeFilter) {
    return { kind: "current" };
  }

  return { kind: "text" };
};

const applyScope = (query: LooseQuery, scope: SearchScope) => {
  if (scope.kind === "current") {
    return query.is("departure_date", null);
  }

  if (scope.kind === "arrivals") {
    return query.gte("arrival_date", scope.fromIso).lte("arrival_date", scope.toIso);
  }

  if (scope.kind === "departures") {
    return query.gte("departure_date", scope.fromIso).lte("departure_date", scope.toIso);
  }

  return query;
};

const fetchPages = async (loadPage: (from: number, to: number) => LooseQuery, pageSize: number, maxPages: number) => {
  const rows: unknown[] = [];
  let from = 0;

  for (let page = 0; page < maxPages; page += 1) {
    const result = await loadPage(from, from + pageSize - 1);
    throwQueryError(result.error);
    const chunk = result.data ?? [];
    rows.push(...chunk);
    if (chunk.length < pageSize) {
      break;
    }
    from += pageSize;
  }

  return rows;
};

const dedupeById = <T extends { id: string }>(rows: T[]) => {
  const seen = new Set<string>();
  const unique: T[] = [];
  for (const row of rows) {
    if (seen.has(row.id)) {
      continue;
    }
    seen.add(row.id);
    unique.push(row);
  }
  return unique;
};

const byArrivalDesc = (left: DashboardSearchTrailer, right: DashboardSearchTrailer) => {
  const byDate = (right.arrival_date ?? "").localeCompare(left.arrival_date ?? "");
  if (byDate !== 0) {
    return byDate;
  }
  return left.id.localeCompare(right.id);
};

const fetchMatchingTrailers = async (
  supabase: SupabaseClient<Database>,
  input: DashboardSearchLoadInput,
  scope: SearchScope,
) => {
  const term = input.search.trim();
  const patterns = term ? buildIlikePatterns(term) : [];
  const orFilter = patterns.length > 0 ? buildIlikeOrFilter(TRAILER_SEARCH_FIELDS, patterns) : "";
  const rows: DashboardSearchTrailer[] = [];

  if (scope.kind !== "text" || !term) {
    const paged = await fetchPages(
      (from, to) => {
        let query = applyScope(fromTable(supabase, "trailers").select(TRAILER_COLUMNS), scope);
        if (orFilter) {
          query = query.or(orFilter);
        }
        return query.order("arrival_date", { ascending: false }).range(from, to);
      },
      SEARCH_PAGE_SIZE,
      SEARCH_MAX_PAGES,
    );
    rows.push(...(paged as DashboardSearchTrailer[]));
  } else if (orFilter) {
    const contains = await execute(
      fromTable(supabase, "trailers").select(TRAILER_COLUMNS).or(orFilter).order("arrival_date", { ascending: false }).limit(DASHBOARD_SEARCH_TEXT_LIMIT),
    );
    rows.push(...(contains as DashboardSearchTrailer[]));
  }

  if (term) {
    const exact = await fetchPages(
      (from, to) =>
        applyScope(fromTable(supabase, "trailers").select(TRAILER_COLUMNS), scope)
          .ilike("trailer_number", escapeIlikeExact(term))
          .order("arrival_date", { ascending: false })
          .range(from, to),
      EXACT_VISIT_PAGE_SIZE,
      EXACT_VISIT_MAX_PAGES,
    );
    rows.push(...(exact as DashboardSearchTrailer[]));
  }

  return dedupeById(rows).sort(byArrivalDesc);
};

const fetchMatchingCompanyTrailers = async (supabase: SupabaseClient<Database>, term: string) => {
  const patterns = buildIlikePatterns(term);
  const orFilter = patterns.length > 0 ? buildIlikeOrFilter(["trailer_number", "prefix"], patterns) : "";
  const rows: DashboardSearchLoadResult["companyTrailers"] = [];

  if (orFilter) {
    const contains = await execute(
      fromTable(supabase, "company_trailers").select(COMPANY_COLUMNS).or(orFilter).order("trailer_number", { ascending: true }).limit(DASHBOARD_SEARCH_TEXT_LIMIT),
    );
    rows.push(...(contains as DashboardSearchLoadResult["companyTrailers"]));
  }

  const exact = await execute(
    fromTable(supabase, "company_trailers").select(COMPANY_COLUMNS).ilike("trailer_number", escapeIlikeExact(term)).limit(20),
  );
  rows.push(...(exact as DashboardSearchLoadResult["companyTrailers"]));

  if (/^\d+$/.test(term)) {
    const numeric = await execute(
      fromTable(supabase, "company_trailers").select(COMPANY_COLUMNS).eq("numeric_part", Number(term)).limit(20),
    );
    rows.push(...(numeric as DashboardSearchLoadResult["companyTrailers"]));
  }

  return dedupeById(rows);
};

const fetchRelations = async (
  supabase: SupabaseClient<Database>,
  trailers: DashboardSearchTrailer[],
  companyTrailers: DashboardSearchLoadResult["companyTrailers"],
) => {
  const trailerIds = trailers.map((row) => row.id);
  const trailerNumbers = Array.from(
    new Set(
      [...trailers, ...companyTrailers]
        .map((row) => row.trailer_number?.trim() ?? "")
        .filter(Boolean),
    ),
  );

  const exportRows: Array<{ trailer_id?: string | null; id: string; status?: string | null; customer?: string | null; collection_date?: string | null; haulier?: string | null; booking_reference?: string | null }> = [];
  const deliveryRows: DashboardSearchLoadResult["deliveryBookings"] = [];
  const vesselTrailerRows: DashboardSearchLoadResult["vesselOperationTrailers"] = [];
  const eventRows: DashboardSearchLoadResult["trailerEvents"] = [];

  for (const chunk of chunkSearchIds(trailerIds)) {
    const [exportsResult, deliveriesResult, eventsResult, vesselResult] = await Promise.all([
      execute(
        fromTable(supabase, "export_allocations")
          .select(EXPORT_COLUMNS)
          .in("trailer_id", chunk)
          .in("status", [...EXPORT_ACTIVE_STATUS_QUERY_VALUES])
          .order("updated_at", { ascending: false })
          .limit(200),
      ),
      execute(
        fromTable(supabase, "delivery_bookings")
          .select(DELIVERY_COLUMNS)
          .in("trailer_id", chunk)
          .not("status", "in", '("collected","cancelled")')
          .order("updated_at", { ascending: false })
          .limit(200),
      ),
      execute(
        fromTable(supabase, "trailer_events")
          .select(EVENT_COLUMNS)
          .in("trailer_id", chunk)
          .order("created_at", { ascending: false })
          .limit(200),
      ),
      execute(
        fromTable(supabase, "vessel_operation_trailers")
          .select(VESSEL_TRAILER_COLUMNS)
          .in("trailer_id", chunk)
          .order("created_at", { ascending: false })
          .limit(200),
      ),
    ]);

    exportRows.push(...(exportsResult as typeof exportRows));
    deliveryRows.push(...(deliveriesResult as DashboardSearchLoadResult["deliveryBookings"]));
    eventRows.push(...(eventsResult as DashboardSearchLoadResult["trailerEvents"]));
    vesselTrailerRows.push(...(vesselResult as DashboardSearchLoadResult["vesselOperationTrailers"]));
  }

  for (const chunk of chunkSearchIds(trailerNumbers)) {
    const [eventsByNumber, vesselByNumber] = await Promise.all([
      execute(
        fromTable(supabase, "trailer_events")
          .select(EVENT_COLUMNS)
          .in("trailer_number", chunk)
          .order("created_at", { ascending: false })
          .limit(200),
      ),
      execute(
        fromTable(supabase, "vessel_operation_trailers")
          .select(VESSEL_TRAILER_COLUMNS)
          .in("trailer_number", chunk)
          .order("created_at", { ascending: false })
          .limit(200),
      ),
    ]);
    eventRows.push(...(eventsByNumber as DashboardSearchLoadResult["trailerEvents"]));
    vesselTrailerRows.push(...(vesselByNumber as DashboardSearchLoadResult["vesselOperationTrailers"]));
  }

  const vesselOperationIds = vesselTrailerRows
    .map((row) => row.vessel_operation_id)
    .filter((value): value is string => Boolean(value));
  const vesselOperations: DashboardSearchLoadResult["vesselOperations"] = [];
  for (const chunk of chunkSearchIds(vesselOperationIds)) {
    const rows = await execute(
      fromTable(supabase, "vessel_operations").select(VESSEL_OPERATION_COLUMNS).in("id", chunk),
    );
    vesselOperations.push(...(rows as DashboardSearchLoadResult["vesselOperations"]));
  }

  return {
    exportRows,
    deliveryRows,
    vesselTrailerRows: dedupeById(vesselTrailerRows),
    vesselOperations: dedupeById(vesselOperations),
    eventRows: dedupeById(eventRows),
  };
};

const enrichTrailers = (
  trailers: DashboardSearchTrailer[],
  exportRows: Array<{ trailer_id?: string | null; id: string; status?: string | null; customer?: string | null; collection_date?: string | null; haulier?: string | null; booking_reference?: string | null }>,
  deliveryRows: DashboardSearchLoadResult["deliveryBookings"],
) => {
  const exportByTrailer = new Map<string, DashboardSearchExportAllocation>();
  exportRows.forEach((row) => {
    if (!row.trailer_id || exportByTrailer.has(row.trailer_id)) {
      return;
    }

    exportByTrailer.set(row.trailer_id, {
      id: row.id,
      status: normalizeExportAllocationStatus(row.status),
      customer: row.customer ?? null,
      collection_date: row.collection_date ?? null,
      haulier: row.haulier ?? null,
      booking_reference: row.booking_reference ?? null,
    });
  });

  const deliveryStatusByTrailer = buildActiveDeliveryStatusByTrailerId(deliveryRows);
  return trailers.map((item) => ({
    ...item,
    active_export_allocation: exportByTrailer.get(item.id) ?? null,
    active_delivery_status: deliveryStatusByTrailer.get(item.id) ?? null,
  }));
};

export async function loadDashboardSearchData(
  supabase: SupabaseClient<Database>,
  input: DashboardSearchLoadInput,
): Promise<DashboardSearchLoadResult> {
  const term = input.search.trim();
  if (!term && !input.activeFilter) {
    return emptyResult();
  }

  const scope = scopeFor(input);
  const [trailers, companyTrailers] = await Promise.all([
    fetchMatchingTrailers(supabase, input, scope),
    term && !input.activeFilter ? fetchMatchingCompanyTrailers(supabase, term) : Promise.resolve([]),
  ]);
  const relations = await fetchRelations(supabase, trailers, companyTrailers);

  return {
    trailers: enrichTrailers(trailers, relations.exportRows, relations.deliveryRows),
    companyTrailers,
    deliveryBookings: relations.deliveryRows,
    vesselOperationTrailers: relations.vesselTrailerRows,
    vesselOperations: relations.vesselOperations,
    trailerEvents: relations.eventRows,
  };
}
