import { describe, expect, it } from "vitest";
import {
  formatStockCheckInvestigationResultLabel,
  getStockCheckInvestigationResult,
} from "@/lib/compound-stock-check";
import { isCanonicalStockCheckExpectedTrailer } from "@/lib/compound-stock-check-expected";
import {
  buildStockCheckInvestigationSummary,
  buildStockCheckPrintRows,
  countStockCheckWorkingFilters,
  filterStockCheckWorkingItems,
  itemMatchesStockCheckWorkingFilter,
  selectStockCheckPrintItems,
} from "@/lib/compound-stock-check-filters";

const item = (overrides: Record<string, unknown> = {}) => ({
  id: "item-1",
  trailer_id: "t1",
  trailer_number: "PRO810",
  expected_in_compound: true,
  physically_present: null,
  expected_position: "P10",
  actual_position: null,
  system_operational_status: "In Compound",
  system_load_status: "empty",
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

describe("Stock Check investigation results", () => {
  it("1. expected + checked trailer is FOUND", () => {
    const found = item({
      physically_present: true,
      actual_position: "P10",
      checked_at: "2026-09-20T10:00:00.000Z",
    });

    expect(getStockCheckInvestigationResult(found)).toBe("found");
    expect(formatStockCheckInvestigationResultLabel(found)).toBe("Found");
    expect(itemMatchesStockCheckWorkingFilter(found, "present")).toBe(true);
    expect(itemMatchesStockCheckWorkingFilter(found, "not_found")).toBe(false);
    expect(itemMatchesStockCheckWorkingFilter(found, "unexpected")).toBe(false);
  });

  it("2. expected + marked not present is NOT FOUND", () => {
    const notFound = item({
      physically_present: false,
      checked_at: "2026-09-20T10:05:00.000Z",
    });

    expect(getStockCheckInvestigationResult(notFound)).toBe("not_found");
    expect(formatStockCheckInvestigationResultLabel(notFound)).toBe("Not Found");
    expect(itemMatchesStockCheckWorkingFilter(notFound, "not_found")).toBe(true);
    expect(itemMatchesStockCheckWorkingFilter(notFound, "present")).toBe(false);
  });

  it("3. not expected + physically checked is UNEXPECTED", () => {
    const unexpected = item({
      expected_in_compound: false,
      physically_present: true,
      actual_position: "P22",
      checked_at: "2026-09-20T10:08:00.000Z",
    });

    expect(getStockCheckInvestigationResult(unexpected)).toBe("unexpected");
    expect(formatStockCheckInvestigationResultLabel(unexpected)).toBe("Unexpected");
    expect(itemMatchesStockCheckWorkingFilter(unexpected, "unexpected")).toBe(true);
    expect(itemMatchesStockCheckWorkingFilter(unexpected, "present")).toBe(false);
    expect(itemMatchesStockCheckWorkingFilter(unexpected, "not_found")).toBe(false);
  });

  it("4. a trailer physically off-compound is not NOT FOUND merely because it exists in trailers", () => {
    expect(isCanonicalStockCheckExpectedTrailer(trailer({ departure_date: "2026-09-19" }))).toBe(false);
    expect(isCanonicalStockCheckExpectedTrailer(trailer(), null, "on_delivery")).toBe(false);
    expect(isCanonicalStockCheckExpectedTrailer(trailer(), null, "delivered")).toBe(false);
    expect(isCanonicalStockCheckExpectedTrailer(trailer(), null, "waiting_collection")).toBe(false);
    expect(isCanonicalStockCheckExpectedTrailer(trailer(), "delivered_empty")).toBe(false);

    const offCompound = item({
      trailer_id: "departed",
      expected_in_compound: false,
      physically_present: false,
    });
    expect(itemMatchesStockCheckWorkingFilter(offCompound, "not_found")).toBe(false);
    expect(getStockCheckInvestigationResult(offCompound)).toBeNull();
    expect(
      filterStockCheckWorkingItems([offCompound], { statusFilter: "not_found" }),
    ).toEqual([]);
  });

  it("5. result filters return the matching investigation rows", () => {
    const rows = [
      item({ id: "found", trailer_number: "AAA1", physically_present: true }),
      item({ id: "not-found", trailer_number: "BBB2", physically_present: false }),
      item({
        id: "unexpected",
        trailer_number: "CCC3",
        expected_in_compound: false,
        physically_present: true,
      }),
      item({ id: "pending", trailer_number: "DDD4", physically_present: null }),
    ];

    expect(filterStockCheckWorkingItems(rows, { statusFilter: "present" }).map((row) => row.id)).toEqual(["found"]);
    expect(filterStockCheckWorkingItems(rows, { statusFilter: "not_found" }).map((row) => row.id)).toEqual([
      "not-found",
    ]);
    expect(filterStockCheckWorkingItems(rows, { statusFilter: "unexpected" }).map((row) => row.id)).toEqual([
      "unexpected",
    ]);
    expect(filterStockCheckWorkingItems(rows, { statusFilter: "all" }).map((row) => row.id)).toEqual([
      "found",
      "not-found",
      "unexpected",
      "pending",
    ]);
  });

  it("6. counts correspond to the underlying result set", () => {
    const rows = [
      item({ id: "found", physically_present: true }),
      item({ id: "found-2", trailer_number: "PRO811", physically_present: true }),
      item({ id: "not-found", physically_present: false }),
      item({
        id: "unexpected",
        expected_in_compound: false,
        physically_present: true,
      }),
      item({ id: "pending", physically_present: null }),
    ];
    const counts = countStockCheckWorkingFilters(rows);
    const summary = buildStockCheckInvestigationSummary(rows);

    expect(counts.all).toBe(5);
    expect(counts.present).toBe(2);
    expect(counts.not_found).toBe(1);
    expect(counts.unexpected).toBe(1);
    expect(counts.pending).toBe(1);
    expect(summary.expected).toBe(4);
    expect(summary.found).toBe(2);
    expect(summary.notFound).toBe(1);
    expect(summary.unexpected).toBe(1);
    expect(summary.found + summary.notFound + summary.pending).toBe(summary.expected);
  });

  it("7. print uses the currently selected filter", () => {
    const rows = [
      item({ id: "found", trailer_number: "AAA1", physically_present: true }),
      item({ id: "not-found", trailer_number: "BBB2", physically_present: false }),
      item({
        id: "unexpected",
        trailer_number: "CCC3",
        expected_in_compound: false,
        physically_present: true,
      }),
    ];

    expect(
      selectStockCheckPrintItems(rows, { printKind: "current", statusFilter: "not_found" }).map((row) => row.id),
    ).toEqual(["not-found"]);
    expect(
      selectStockCheckPrintItems(rows, { printKind: "current", statusFilter: "unexpected" }).map((row) => row.id),
    ).toEqual(["unexpected"]);
    expect(
      selectStockCheckPrintItems(rows, { printKind: "current", statusFilter: "all" }).map((row) => row.id),
    ).toEqual(["found", "not-found", "unexpected"]);

    const printed = buildStockCheckPrintRows(
      selectStockCheckPrintItems(rows, { printKind: "current", statusFilter: "not_found" }),
    );
    expect(printed).toHaveLength(1);
    expect(printed[0].result).toBe("Not Found");
    expect(printed[0].trailerNumber).toBe("BBB2");
  });

  it("8. existing live Stock Check behaviour remains: pending stays pending until marked", () => {
    const pending = item({ physically_present: null, checked_at: null });
    expect(getStockCheckInvestigationResult(pending)).toBe("pending");
    expect(itemMatchesStockCheckWorkingFilter(pending, "pending")).toBe(true);
    expect(itemMatchesStockCheckWorkingFilter(pending, "not_found")).toBe(false);
    expect(itemMatchesStockCheckWorkingFilter(pending, "present")).toBe(false);
  });
});
