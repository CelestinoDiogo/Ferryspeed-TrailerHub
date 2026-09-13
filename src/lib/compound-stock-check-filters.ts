import type { SupabaseClient } from "@supabase/supabase-js";
import {
  formatStockCheckPhysicalLoadLabel,
  normalizeTrailerNumber,
  parseStockCheckFindingNotes,
  type StockCheckItem,
} from "@/lib/compound-stock-check";
import { formatStockCheckExpectedPosition } from "@/lib/compound-stock-check-expected";
import type { Database } from "@/lib/database.types";

export const STOCK_CHECK_WORKING_FILTERS = ["all", "pending", "present", "not_found", "unexpected"] as const;

export type StockCheckWorkingFilter = (typeof STOCK_CHECK_WORKING_FILTERS)[number];

export const STOCK_CHECK_WORKING_FILTER_LABELS: Record<StockCheckWorkingFilter, string> = {
  all: "All",
  pending: "Pending Check",
  present: "Present / Confirmed",
  not_found: "Not Found",
  unexpected: "Unexpected / Extra",
};

export const STOCK_CHECK_WORKING_FILTER_OPTIONS = STOCK_CHECK_WORKING_FILTERS.map((value) => ({
  value,
  label: STOCK_CHECK_WORKING_FILTER_LABELS[value],
}));

export type StockCheckPrintKind = "missing" | "current";

export type StockCheckKpiFilterKey = "remaining" | "found" | "missing" | "unexpected";

export const STOCK_CHECK_TRAILER_PRINT_DETAIL_CHUNK = 200;

export const STOCK_CHECK_PRINT_MISSING_TITLE = "Compound Stock Check — Missing Trailers";

export type StockCheckTrailerPrintDetails = {
  customer: string | null;
  consignee: string | null;
  container_number: string | null;
  notes: string | null;
};

export type StockCheckPrintRow = {
  trailerNumber: string;
  expectedPosition: string;
  emptyLoaded: string;
  customer: string;
  consignee: string;
  containerNumber: string;
  notes: string;
};

type StockCheckWorkingItem = Pick<
  StockCheckItem,
  | "trailer_id"
  | "trailer_number"
  | "expected_in_compound"
  | "physically_present"
  | "expected_position"
  | "actual_position"
  | "system_operational_status"
  | "system_load_status"
  | "notes"
>;

type TrailerPrintDetailClient = Pick<SupabaseClient<Database>, "from">;

const trailerNaturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

const displayValue = (value?: string | null) => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : "-";
};

export const isStockCheckWorkingFilter = (value: string): value is StockCheckWorkingFilter =>
  (STOCK_CHECK_WORKING_FILTERS as readonly string[]).includes(value);

export const extractStockCheckTrailerPrefix = (value?: string | null) => {
  const normalized = normalizeTrailerNumber(value ?? "");
  if (!normalized) {
    return "";
  }

  const match = normalized.match(/^[A-Z]+/);
  return match?.[0] ?? "";
};

export const itemMatchesStockCheckWorkingFilter = (
  item: Pick<StockCheckItem, "expected_in_compound" | "physically_present">,
  filter: StockCheckWorkingFilter,
) => {
  if (filter === "all") {
    return true;
  }

  if (filter === "pending") {
    return item.expected_in_compound === true && item.physically_present === null;
  }

  if (filter === "present") {
    return item.expected_in_compound === true && item.physically_present === true;
  }

  if (filter === "not_found") {
    return item.expected_in_compound === true && item.physically_present === false;
  }

  return item.expected_in_compound === false && item.physically_present === true;
};

export const itemMatchesStockCheckPrefix = (
  item: Pick<StockCheckItem, "trailer_number">,
  prefixFilter?: string | null,
) => {
  if (!prefixFilter || prefixFilter === "all") {
    return true;
  }

  return extractStockCheckTrailerPrefix(item.trailer_number) === prefixFilter;
};

export const itemMatchesStockCheckSearch = (
  item: Pick<
    StockCheckItem,
    "trailer_number" | "expected_position" | "actual_position" | "system_operational_status" | "system_load_status"
  >,
  searchTerm?: string | null,
) => {
  const normalizedSearch = (searchTerm ?? "").trim().toUpperCase();
  if (!normalizedSearch) {
    return true;
  }

  const haystack = [
    item.trailer_number,
    formatStockCheckExpectedPosition(item.expected_position),
    item.expected_position,
    item.actual_position,
    item.system_operational_status,
    item.system_load_status,
  ]
    .filter(Boolean)
    .map((value) => normalizeTrailerNumber(value ?? ""))
    .join(" ");

  return haystack.includes(normalizedSearch);
};

export const sortStockCheckWorkingItems = <T extends Pick<StockCheckItem, "trailer_number" | "expected_position">>(
  items: T[],
) =>
  [...items].sort((left, right) => {
    const leftPosition = formatStockCheckExpectedPosition(left.expected_position);
    const rightPosition = formatStockCheckExpectedPosition(right.expected_position);
    if (leftPosition !== rightPosition) {
      return trailerNaturalCollator.compare(leftPosition, rightPosition);
    }

    return trailerNaturalCollator.compare(
      normalizeTrailerNumber(left.trailer_number ?? ""),
      normalizeTrailerNumber(right.trailer_number ?? ""),
    );
  });

export const filterStockCheckWorkingItems = <T extends StockCheckWorkingItem>(
  items: T[],
  options: {
    statusFilter?: StockCheckWorkingFilter;
    searchTerm?: string | null;
    prefixFilter?: string | null;
  } = {},
) => {
  const statusFilter = options.statusFilter ?? "all";
  const filtered = items.filter(
    (item) =>
      itemMatchesStockCheckWorkingFilter(item, statusFilter) &&
      itemMatchesStockCheckPrefix(item, options.prefixFilter) &&
      itemMatchesStockCheckSearch(item, options.searchTerm),
  );

  return sortStockCheckWorkingItems(filtered);
};

export const selectStockCheckPrintItems = <T extends StockCheckWorkingItem>(
  workingItems: T[],
  options: {
    printKind: StockCheckPrintKind;
    statusFilter: StockCheckWorkingFilter;
    searchTerm?: string | null;
    prefixFilter?: string | null;
  },
) => {
  if (options.printKind === "missing") {
    return sortStockCheckWorkingItems(
      workingItems.filter((item) => itemMatchesStockCheckWorkingFilter(item, "not_found")),
    );
  }

  return filterStockCheckWorkingItems(workingItems, options);
};

export const stockCheckWorkingFilterForKpi = (kpi: StockCheckKpiFilterKey): StockCheckWorkingFilter => {
  if (kpi === "remaining") {
    return "pending";
  }

  if (kpi === "found") {
    return "present";
  }

  if (kpi === "missing") {
    return "not_found";
  }

  return "unexpected";
};

export const stockCheckPrintTitle = (printKind: StockCheckPrintKind, statusFilter: StockCheckWorkingFilter) => {
  if (printKind === "missing") {
    return STOCK_CHECK_PRINT_MISSING_TITLE;
  }

  return `Compound Stock Check — ${STOCK_CHECK_WORKING_FILTER_LABELS[statusFilter]}`;
};

export const formatStockCheckPrintNotes = (
  item: Pick<StockCheckItem, "notes">,
  trailerDetails?: StockCheckTrailerPrintDetails | null,
) => {
  const finding = parseStockCheckFindingNotes(item.notes);
  const itemNote = finding.operatorNote?.trim() || "";
  const trailerNote = trailerDetails?.notes?.trim() || "";

  if (itemNote && trailerNote && itemNote !== trailerNote) {
    return `${itemNote} · ${trailerNote}`;
  }

  return displayValue(itemNote || trailerNote);
};

export const buildStockCheckPrintRows = (
  items: StockCheckWorkingItem[],
  detailsByTrailerId: Map<string, StockCheckTrailerPrintDetails> = new Map(),
): StockCheckPrintRow[] =>
  items.map((item) => {
    const details = item.trailer_id ? detailsByTrailerId.get(item.trailer_id) : undefined;
    return {
      trailerNumber: displayValue(normalizeTrailerNumber(item.trailer_number ?? "")),
      expectedPosition: formatStockCheckExpectedPosition(item.expected_position),
      emptyLoaded: formatStockCheckPhysicalLoadLabel(item.system_load_status),
      customer: displayValue(details?.customer),
      consignee: displayValue(details?.consignee),
      containerNumber: displayValue(details?.container_number),
      notes: formatStockCheckPrintNotes(item, details),
    };
  });

export async function loadStockCheckTrailerPrintDetails(
  supabase: TrailerPrintDetailClient,
  trailerIds: Array<string | null | undefined>,
) {
  const uniqueIds = Array.from(
    new Set(
      trailerIds
        .map((id) => id?.trim() ?? "")
        .filter((id): id is string => Boolean(id)),
    ),
  );
  const details = new Map<string, StockCheckTrailerPrintDetails>();

  for (let index = 0; index < uniqueIds.length; index += STOCK_CHECK_TRAILER_PRINT_DETAIL_CHUNK) {
    const chunk = uniqueIds.slice(index, index + STOCK_CHECK_TRAILER_PRINT_DETAIL_CHUNK);
    const { data, error } = await supabase
      .from("trailers")
      .select("id, customer, consignee, container_number, notes")
      .in("id", chunk);

    if (error) {
      throw error;
    }

    for (const row of data ?? []) {
      details.set(row.id, {
        customer: row.customer,
        consignee: row.consignee,
        container_number: row.container_number,
        notes: row.notes,
      });
    }
  }

  return details;
}
