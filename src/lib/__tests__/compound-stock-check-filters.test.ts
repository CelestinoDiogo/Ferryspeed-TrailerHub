import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isTrailerPresentInCompoundInventory } from "@/lib/export-allocation";
import {
  AWAITING_POSITION_LABEL,
  isCanonicalStockCheckExpectedTrailer,
  isVisibleOpenStockCheckWorkingItem,
} from "@/lib/compound-stock-check-expected";
import { encodeStockCheckFindingNotes, getStockCheckInvestigationResult } from "@/lib/compound-stock-check";
import {
  STOCK_CHECK_PRINT_ALL_TITLE,
  STOCK_CHECK_PRINT_MISSING_TITLE,
  STOCK_CHECK_TRAILER_PRINT_DETAIL_CHUNK,
  STOCK_CHECK_WORKING_FILTER_LABELS,
  buildStockCheckInvestigationSummary,
  buildStockCheckPrintRows,
  countStockCheckWorkingFilters,
  extractStockCheckTrailerPrefix,
  filterStockCheckWorkingItems,
  formatStockCheckPrintNotes,
  formatStockCheckWorkingFilterOptionLabel,
  itemMatchesStockCheckWorkingFilter,
  loadStockCheckTrailerPrintDetails,
  selectStockCheckPrintItems,
  stockCheckPrintButtonLabel,
  stockCheckPrintTitle,
  stockCheckWorkingFilterForKpi,
} from "@/lib/compound-stock-check-filters";

const stockCheckPage = readFileSync(
  path.resolve(process.cwd(), "src/app/dashboard/compound/stock-check/page.tsx"),
  "utf8",
);

const item = (overrides: Record<string, unknown> = {}) => ({
  id: "item-1",
  trailer_id: "t1",
  trailer_number: "PRO810",
  expected_in_compound: true,
  physically_present: null,
  expected_position: "P10",
  actual_position: null,
  system_operational_status: "In Compound",
  system_load_status: "Empty",
  discrepancy_type: "unchecked",
  resolution_status: "unresolved",
  checked_at: null,
  notes: null,
  ...overrides,
});

const trailer = (overrides: Record<string, unknown> = {}) => ({
  id: "t1",
  trailer_number: "PRO810",
  compound_position: "P10",
  load_status: "empty",
  operational_status: "In Compound",
  departure_date: null,
  is_local: false,
  ...overrides,
});

const workingSet = [
  item({ id: "pending", trailer_number: "AAA100", expected_position: "P01", physically_present: null }),
  item({
    id: "present",
    trailer_id: "t-present",
    trailer_number: "BBB200",
    expected_position: "P02",
    physically_present: true,
  }),
  item({
    id: "missing",
    trailer_id: "t-missing",
    trailer_number: "CCC300",
    expected_position: "P03",
    physically_present: false,
  }),
  item({
    id: "awaiting-missing",
    trailer_id: "t-awaiting",
    trailer_number: "DDD400",
    expected_position: null,
    physically_present: false,
  }),
  item({
    id: "unexpected",
    trailer_id: "t-extra",
    trailer_number: "EEE500",
    expected_in_compound: false,
    physically_present: true,
    expected_position: "P05",
  }),
  item({
    id: "stale-unexpected",
    trailer_id: "t-stale",
    trailer_number: "FFF600",
    expected_in_compound: false,
    physically_present: null,
    expected_position: "P06",
  }),
];

const visibleWorkingItems = workingSet.filter(isVisibleOpenStockCheckWorkingItem);

describe("Stock Check working filters", () => {
  it("All includes every visible working item and still excludes stale unexpected nulls", () => {
    const rows = filterStockCheckWorkingItems(visibleWorkingItems, { statusFilter: "all" });
    expect(rows.map((row) => row.id)).toEqual([
      "awaiting-missing",
      "pending",
      "present",
      "missing",
      "unexpected",
    ]);
    expect(rows.some((row) => row.id === "stale-unexpected")).toBe(false);
    expect(isVisibleOpenStockCheckWorkingItem(item({ expected_in_compound: false, physically_present: null }))).toBe(
      false,
    );
  });

  it("Pending Check is expected_in_compound true and physically_present null", () => {
    const rows = filterStockCheckWorkingItems(visibleWorkingItems, { statusFilter: "pending" });
    expect(rows.map((row) => row.id)).toEqual(["pending"]);
    expect(itemMatchesStockCheckWorkingFilter(item({ physically_present: false }), "pending")).toBe(false);
  });

  it("Found is physically present and still expected", () => {
    const rows = filterStockCheckWorkingItems(visibleWorkingItems, { statusFilter: "present" });
    expect(rows.map((row) => row.id)).toEqual(["present"]);
    expect(
      itemMatchesStockCheckWorkingFilter(
        item({ expected_in_compound: false, physically_present: true }),
        "present",
      ),
    ).toBe(false);
    expect(getStockCheckInvestigationResult(item({ physically_present: true }))).toBe("found");
  });

  it("Not Found is expected and physically_present false", () => {
    const rows = filterStockCheckWorkingItems(visibleWorkingItems, { statusFilter: "not_found" });
    expect(rows.map((row) => row.id)).toEqual(["awaiting-missing", "missing"]);
    expect(getStockCheckInvestigationResult(item({ physically_present: false }))).toBe("not_found");
  });

  it("does not treat unchecked expected trailers as Not Found during the live check", () => {
    const pending = item({ physically_present: null, checked_at: null });
    expect(itemMatchesStockCheckWorkingFilter(pending, "not_found")).toBe(false);
    expect(itemMatchesStockCheckWorkingFilter(pending, "pending")).toBe(true);
    expect(getStockCheckInvestigationResult(pending)).toBe("pending");
  });

  it("Unexpected is expected_in_compound false and physically_present true", () => {
    const rows = filterStockCheckWorkingItems(visibleWorkingItems, { statusFilter: "unexpected" });
    expect(rows.map((row) => row.id)).toEqual(["unexpected"]);
    expect(
      getStockCheckInvestigationResult(
        item({ expected_in_compound: false, physically_present: true }),
      ),
    ).toBe("unexpected");
  });

  it("does not show stale Unexpected rows with physically_present null", () => {
    const stale = item({ expected_in_compound: false, physically_present: null });
    expect(isVisibleOpenStockCheckWorkingItem(stale)).toBe(false);
    expect(itemMatchesStockCheckWorkingFilter(stale, "unexpected")).toBe(false);
    expect(visibleWorkingItems.some((row) => row.id === "stale-unexpected")).toBe(false);
    expect(filterStockCheckWorkingItems(workingSet, { statusFilter: "unexpected" }).map((row) => row.id)).toEqual([
      "unexpected",
    ]);
  });

  it("composes status filter with search and trailer prefix", () => {
    const rows = filterStockCheckWorkingItems(visibleWorkingItems, {
      statusFilter: "not_found",
      searchTerm: "ccc",
      prefixFilter: "CCC",
    });
    expect(rows.map((row) => row.trailer_number)).toEqual(["CCC300"]);

    const prefixOnly = filterStockCheckWorkingItems(visibleWorkingItems, {
      statusFilter: "all",
      prefixFilter: "BBB",
    });
    expect(prefixOnly.map((row) => row.trailer_number)).toEqual(["BBB200"]);

    const searchPosition = filterStockCheckWorkingItems(visibleWorkingItems, {
      statusFilter: "not_found",
      searchTerm: "AWAITING POSITION",
    });
    expect(searchPosition.map((row) => row.id)).toEqual(["awaiting-missing"]);
  });

  it("counts correspond to the visible working result set", () => {
    const counts = countStockCheckWorkingFilters(visibleWorkingItems);
    const summary = buildStockCheckInvestigationSummary(visibleWorkingItems);

    expect(counts).toEqual({
      all: 5,
      pending: 1,
      present: 1,
      not_found: 2,
      unexpected: 1,
    });
    expect(summary).toEqual({
      expected: 4,
      found: 1,
      notFound: 2,
      unexpected: 1,
      pending: 1,
      all: 5,
    });
    expect(formatStockCheckWorkingFilterOptionLabel("all", counts.all)).toBe("All (5)");
    expect(formatStockCheckWorkingFilterOptionLabel("present", counts.present)).toBe("Found (1)");
    expect(formatStockCheckWorkingFilterOptionLabel("not_found", counts.not_found)).toBe("Not Found (2)");
    expect(formatStockCheckWorkingFilterOptionLabel("unexpected", counts.unexpected)).toBe("Unexpected (1)");
    expect(counts.all).toBe(counts.pending + counts.present + counts.not_found + counts.unexpected);
  });

  it("extracts trailer prefixes for the existing prefix filter", () => {
    expect(extractStockCheckTrailerPrefix("pro810")).toBe("PRO");
    expect(extractStockCheckTrailerPrefix("CCC300")).toBe("CCC");
  });
});

describe("canonical presence keeps off-compound trailers out of Not Found", () => {
  it("Not Found only applies to the existing expected set", () => {
    const departed = item({
      trailer_id: "departed",
      expected_in_compound: false,
      physically_present: false,
    });
    expect(itemMatchesStockCheckWorkingFilter(departed, "not_found")).toBe(false);
    expect(isVisibleOpenStockCheckWorkingItem(departed)).toBe(false);
  });

  it("excludes departed, Local, Export off-compound, Delivery off-compound, and cancelled waiting from expected stock", () => {
    expect(isCanonicalStockCheckExpectedTrailer(trailer({ departure_date: "2026-09-12" }))).toBe(false);
    expect(isCanonicalStockCheckExpectedTrailer(trailer({ is_local: true, compound_position: "P12" }))).toBe(false);
    expect(isCanonicalStockCheckExpectedTrailer(trailer(), "delivered_empty")).toBe(false);
    expect(isCanonicalStockCheckExpectedTrailer(trailer(), "waiting_loading")).toBe(false);
    expect(isCanonicalStockCheckExpectedTrailer(trailer(), "collected_loaded")).toBe(false);
    expect(isCanonicalStockCheckExpectedTrailer(trailer(), null, "on_delivery")).toBe(false);
    expect(isCanonicalStockCheckExpectedTrailer(trailer(), null, "delivered")).toBe(false);
    expect(isCanonicalStockCheckExpectedTrailer(trailer(), null, "waiting_collection")).toBe(false);
    expect(
      isCanonicalStockCheckExpectedTrailer(trailer({ compound_position: null }), null, null, {
        hasActiveFormalWaiting: false,
      }),
    ).toBe(false);

    const offCompoundItems = [
      item({ trailer_id: "departed", expected_in_compound: false, physically_present: false }),
      item({ trailer_id: "local", expected_in_compound: false, physically_present: false }),
      item({ trailer_id: "export-off", expected_in_compound: false, physically_present: false }),
      item({ trailer_id: "delivery-off", expected_in_compound: false, physically_present: false }),
    ].filter(isVisibleOpenStockCheckWorkingItem);

    expect(filterStockCheckWorkingItems(offCompoundItems, { statusFilter: "not_found" })).toEqual([]);
  });

  it("keeps an allocated Export still in a compound bay as expected, so it can be Not Found", () => {
    expect(isCanonicalStockCheckExpectedTrailer(trailer(), "allocated")).toBe(true);
    expect(
      isTrailerPresentInCompoundInventory(
        {
          id: "t1",
          compound_position: "P10",
          departure_date: null,
          is_local: false,
        },
        "allocated",
      ),
    ).toBe(true);

    const allocatedMissing = item({
      physically_present: false,
      expected_in_compound: true,
      expected_position: "P10",
    });
    expect(itemMatchesStockCheckWorkingFilter(allocatedMissing, "not_found")).toBe(true);
  });
});

describe("Stock Check KPI filter activation", () => {
  it("Not Found KPI activates the Not Found filter", () => {
    expect(stockCheckWorkingFilterForKpi("missing")).toBe("not_found");
    expect(STOCK_CHECK_WORKING_FILTER_LABELS.not_found).toBe("Not Found");
    expect(stockCheckPage).toContain('stockCheckWorkingFilterForKpi("missing")');
    expect(stockCheckPage).toContain('label="Not Found"');
  });

  it("Pending, Present, and Unexpected KPIs use the same activation pattern", () => {
    expect(stockCheckWorkingFilterForKpi("remaining")).toBe("pending");
    expect(stockCheckWorkingFilterForKpi("found")).toBe("present");
    expect(stockCheckWorkingFilterForKpi("unexpected")).toBe("unexpected");
    expect(stockCheckPage).toContain('stockCheckWorkingFilterForKpi("remaining")');
    expect(stockCheckPage).toContain('stockCheckWorkingFilterForKpi("found")');
    expect(stockCheckPage).toContain('stockCheckWorkingFilterForKpi("unexpected")');
  });
});

describe("Stock Check print lists", () => {
  it("Print Missing contains only Not Found rows and ignores search/prefix", () => {
    const rows = selectStockCheckPrintItems(visibleWorkingItems, {
      printKind: "missing",
      statusFilter: "pending",
      searchTerm: "AAA",
      prefixFilter: "AAA",
    });
    expect(rows.map((row) => row.id)).toEqual(["awaiting-missing", "missing"]);
    expect(rows.every((row) => row.expected_in_compound === true && row.physically_present === false)).toBe(true);
    expect(stockCheckPrintTitle("missing", "all")).toBe(STOCK_CHECK_PRINT_MISSING_TITLE);
  });

  it("Print Current List follows the active filter, search, and prefix", () => {
    const pending = selectStockCheckPrintItems(visibleWorkingItems, {
      printKind: "current",
      statusFilter: "pending",
    });
    expect(pending.map((row) => row.id)).toEqual(["pending"]);

    const unexpected = selectStockCheckPrintItems(visibleWorkingItems, {
      printKind: "current",
      statusFilter: "unexpected",
    });
    expect(unexpected.map((row) => row.id)).toEqual(["unexpected"]);

    const allVisible = selectStockCheckPrintItems(visibleWorkingItems, {
      printKind: "current",
      statusFilter: "all",
    });
    expect(allVisible.map((row) => row.id)).toEqual([
      "awaiting-missing",
      "pending",
      "present",
      "missing",
      "unexpected",
    ]);

    const composed = selectStockCheckPrintItems(visibleWorkingItems, {
      printKind: "current",
      statusFilter: "not_found",
      searchTerm: "DDD",
      prefixFilter: "DDD",
    });
    expect(composed.map((row) => row.id)).toEqual(["awaiting-missing"]);
    expect(stockCheckPrintTitle("current", "all")).toBe(STOCK_CHECK_PRINT_ALL_TITLE);
    expect(stockCheckPrintTitle("current", "not_found")).toBe("Compound Stock Check — Not Found");
    expect(stockCheckPrintTitle("current", "present")).toBe("Compound Stock Check — Found");
    expect(stockCheckPrintTitle("current", "unexpected")).toBe("Compound Stock Check — Unexpected");
    expect(stockCheckPrintButtonLabel("all")).toBe("Print Stock Check");
    expect(stockCheckPrintButtonLabel("not_found")).toBe("Print Not Found");
    expect(stockCheckPrintButtonLabel("unexpected")).toBe("Print Unexpected");
  });

  it("prints Pxx where known and Awaiting Position where that is the expected state", () => {
    const printRows = buildStockCheckPrintRows([
      item({ expected_position: "P03", physically_present: false, trailer_number: "CCC300" }),
      item({ expected_position: null, physically_present: false, trailer_number: "DDD400" }),
      item({ expected_position: "   ", physically_present: false, trailer_number: "EEE500" }),
    ]);

    expect(printRows[0].expectedPosition).toBe("P03");
    expect(printRows[1].expectedPosition).toBe(AWAITING_POSITION_LABEL);
    expect(printRows[2].expectedPosition).toBe(AWAITING_POSITION_LABEL);
    expect(printRows.some((row) => row.expectedPosition === "-")).toBe(false);
  });

  it("does not expose internal UUIDs on print rows", () => {
    const details = new Map([
      [
        "t-missing",
        {
          customer: "Acme",
          consignee: "Harbor",
          container_number: "CONT-1",
          notes: "Check rear doors",
          trailer_type: "Box",
        },
      ],
    ]);
    const printRows = buildStockCheckPrintRows(
      [
        item({
          trailer_id: "t-missing",
          trailer_number: "CCC300",
          physically_present: false,
          notes: encodeStockCheckFindingNotes({
            physicalLoad: null,
            positionConflictOccupant: null,
            unknownTrailer: false,
            operatorNote: "Not on P03",
          }),
        }),
      ],
      details,
    );

    expect(printRows[0]).toEqual({
      trailerNumber: "CCC300",
      expectedPosition: "P10",
      emptyLoaded: "Empty",
      trailerType: "Box",
      customer: "Acme",
      consignee: "Harbor",
      containerNumber: "CONT-1",
      result: "Not Found",
      notes: "Not on P03 · Check rear doors",
    });
    expect(JSON.stringify(printRows[0])).not.toContain("t-missing");
    expect(JSON.stringify(printRows[0])).not.toContain("item-1");
  });

  it("uses trailer notes when the stock check item has no operator note", () => {
    expect(
      formatStockCheckPrintNotes(item({ notes: null }), {
        customer: null,
        consignee: null,
        container_number: null,
        notes: "Yard note",
        trailer_type: null,
      }),
    ).toBe("Yard note");
  });
});

describe("Stock Check trailer print detail loading", () => {
  it("loads trailer details in chunks instead of N+1 queries", async () => {
    const calls: string[][] = [];
    const supabase = {
      from(table: string) {
        expect(table).toBe("trailers");
        return {
          select(columns: string) {
            expect(columns).toBe("id, customer, consignee, container_number, notes, trailer_type");
            return {
              in(_column: string, ids: string[]) {
                calls.push(ids);
                return {
                  data: ids.map((id) => ({
                    id,
                    customer: "Acme",
                    consignee: "Harbor",
                    container_number: "C1",
                    notes: "n",
                    trailer_type: "Box",
                  })),
                  error: null,
                };
              },
            };
          },
        };
      },
    };

    const ids = Array.from({ length: STOCK_CHECK_TRAILER_PRINT_DETAIL_CHUNK + 1 }, (_, index) => `id-${index}`);
    const details = await loadStockCheckTrailerPrintDetails(supabase as never, [...ids, ids[0], ""]);

    expect(calls).toHaveLength(2);
    expect(calls[0]).toHaveLength(STOCK_CHECK_TRAILER_PRINT_DETAIL_CHUNK);
    expect(calls[1]).toHaveLength(1);
    expect(details.size).toBe(STOCK_CHECK_TRAILER_PRINT_DETAIL_CHUNK + 1);
    expect(details.get("id-0")).toEqual({
      customer: "Acme",
      consignee: "Harbor",
      container_number: "C1",
      notes: "n",
      trailer_type: "Box",
    });
  });
});

describe("Stock Check operational UX contracts", () => {
  it("keeps filters and print actions on the open working page", () => {
    expect(stockCheckPage).toContain("STOCK_CHECK_WORKING_FILTER_OPTIONS");
    expect(stockCheckPage).toContain("formatStockCheckWorkingFilterOptionLabel");
    expect(stockCheckPage).toContain("Pending Check");
    expect(stockCheckPage).toContain("Not Found");
    expect(stockCheckPage).toContain("stockCheckInvestigationRowClassName");
    expect(stockCheckPage).toContain("border-l-rose-600");
    expect(stockCheckPage).toContain("border-l-amber-500");
    expect(stockCheckPage).toContain("Print Missing Trailers");
    expect(stockCheckPage).toContain("stockCheckPrintButtonLabel");
    expect(stockCheckPage).toContain("loadStockCheckTrailerPrintDetails");
    expect(stockCheckPage).toContain("PrintReportLayout");
    expect(stockCheckPage).toContain('orientation="landscape"');
    expect(stockCheckPage).toContain("print-yard-search");
    expect(stockCheckPage).toContain("print-notes-cell");
    expect(stockCheckPage).toContain("PrintButton");
    expect(stockCheckPage).toContain("Search / Tick");
    expect(stockCheckPage).toContain('header: "Result"');
    expect(stockCheckPage).toContain('stockCheckWorkingFilterForKpi("missing")');
    expect(STOCK_CHECK_WORKING_FILTER_LABELS.present).toBe("Found");
    expect(STOCK_CHECK_WORKING_FILTER_LABELS.unexpected).toBe("Unexpected");
    expect(stockCheckPage).not.toContain("syncOpenStockCheckExpectedStock =");
  });

  it("prints the currently selected filter rather than always printing the full list", () => {
    expect(stockCheckPage).toContain("requestStockCheckPrint(\"current\")");
    expect(stockCheckPage).toContain("stockCheckPrintButtonLabel(workingFilter)");
    expect(stockCheckPage).toContain("statusFilter: workingFilter");
    expect(selectStockCheckPrintItems(visibleWorkingItems, { printKind: "current", statusFilter: "not_found" }).map((row) => row.id)).toEqual([
      "awaiting-missing",
      "missing",
    ]);
    expect(selectStockCheckPrintItems(visibleWorkingItems, { printKind: "current", statusFilter: "unexpected" }).map((row) => row.id)).toEqual([
      "unexpected",
    ]);
  });
});
