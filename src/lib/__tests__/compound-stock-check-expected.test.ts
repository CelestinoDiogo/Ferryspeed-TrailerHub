import { describe, expect, it } from "vitest";
import { isTrailerPresentInCompoundInventory } from "@/lib/export-allocation";
import {
  AWAITING_POSITION_LABEL,
  canChangeStockCheckPosition,
  filterCanonicalStockCheckExpectedTrailers,
  formatStockCheckExpectedPosition,
  hasPreservedStockCheckObservation,
  isCanonicalStockCheckExpectedTrailer,
  isCurrentStockCheckAwaitingStatus,
  isStockCheckAwaitingPositionItem,
  isVisibleOpenStockCheckWorkingItem,
  planOpenStockCheckExpectedReconcile,
  selectStaleStockCheckExpectedItems,
  shouldOfferStartStockCheck,
  syncOpenStockCheckExpectedStock,
} from "@/lib/compound-stock-check-expected";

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

const item = (overrides: Record<string, unknown> = {}) => ({
  id: "item-1",
  trailer_id: "t1",
  trailer_number: "PRO810",
  expected_in_compound: true,
  expected_position: "P10",
  physically_present: null,
  actual_position: null,
  checked_at: null,
  discrepancy_type: "unchecked",
  resolution_status: "unresolved",
  notes: null,
  ...overrides,
});

describe("canonical Stock Check expected stock", () => {
  it("includes a current Compound trailer", () => {
    expect(isCanonicalStockCheckExpectedTrailer(trailer())).toBe(true);
    expect(isCanonicalStockCheckExpectedTrailer(trailer({ load_status: "loaded" }))).toBe(true);
  });

  it("excludes a departed trailer", () => {
    expect(isCanonicalStockCheckExpectedTrailer(trailer({ departure_date: "2026-08-22" }))).toBe(false);
  });

  it("excludes a departed trailer with a stale compound_position", () => {
    expect(
      isCanonicalStockCheckExpectedTrailer(
        trailer({ departure_date: "2026-08-21", compound_position: "P04" }),
      ),
    ).toBe(false);
  });

  it("excludes Local trailers from Main Compound stock", () => {
    expect(isCanonicalStockCheckExpectedTrailer(trailer({ is_local: true, compound_position: "P12" }))).toBe(false);
  });

  it("keeps Export ALLOCATED trailers that are still physically present", () => {
    expect(isCanonicalStockCheckExpectedTrailer(trailer(), "allocated")).toBe(true);
  });

  it("excludes physically off-compound export statuses", () => {
    expect(isCanonicalStockCheckExpectedTrailer(trailer(), "delivered_empty")).toBe(false);
    expect(isCanonicalStockCheckExpectedTrailer(trailer(), "waiting_loading")).toBe(false);
    expect(isCanonicalStockCheckExpectedTrailer(trailer(), "collected_loaded")).toBe(false);
    expect(isCanonicalStockCheckExpectedTrailer(trailer(), "completed")).toBe(true);
  });

  it("O: excludes Delivery off-compound statuses from Stock Check expected inventory", () => {
    expect(isCanonicalStockCheckExpectedTrailer(trailer(), null, "on_delivery")).toBe(false);
    expect(isCanonicalStockCheckExpectedTrailer(trailer(), null, "delivered")).toBe(false);
    expect(isCanonicalStockCheckExpectedTrailer(trailer(), null, "waiting_collection")).toBe(false);
    expect(isCanonicalStockCheckExpectedTrailer(trailer(), null, "scheduled")).toBe(true);
    expect(isCanonicalStockCheckExpectedTrailer(trailer(), null, "ready")).toBe(true);
  });

  it("does not treat a stale position alone as presence", () => {
    expect(isCanonicalStockCheckExpectedTrailer(trailer({ compound_position: "BAY 4" }))).toBe(false);
  });

  it("does not resurrect departed trailers from an old Stock Check snapshot", () => {
    const canonical = filterCanonicalStockCheckExpectedTrailers(
      [
        trailer({ id: "present" }),
        trailer({ id: "departed", departure_date: "2026-08-03", compound_position: "P01" }),
      ],
      new Map(),
    );
    const stale = selectStaleStockCheckExpectedItems(
      [
        { id: "item-present", trailer_id: "present", expected_in_compound: true },
        { id: "item-departed", trailer_id: "departed", expected_in_compound: true },
        { id: "item-unexpected", trailer_id: "ghost", expected_in_compound: false },
      ],
      new Set(canonical.map((row) => row.id)),
    );

    expect(canonical.map((row) => row.id)).toEqual(["present"]);
    expect(stale.map((row) => row.id)).toEqual(["item-departed"]);
  });
});

describe("open Stock Check expected reconcile (3 Aug stale-session)", () => {
  it("A-D: a trailer valid at start that later departs is no longer expected, while the recorded observation remains", () => {
    const observedDeparted = item({
      id: "item-departed-observed",
      trailer_id: "departed-observed",
      expected_in_compound: true,
      physically_present: true,
      actual_position: "P04",
      checked_at: "2026-08-03T10:15:00.000Z",
      discrepancy_type: null,
      resolution_status: "unresolved",
    });
    const uncheckedDeparted = item({
      id: "item-departed-unchecked",
      trailer_id: "departed-unchecked",
      expected_in_compound: true,
    });
    const stillPresent = item({
      id: "item-present",
      trailer_id: "present",
      trailer_number: "PRO810",
      expected_in_compound: true,
    });

    const plan = planOpenStockCheckExpectedReconcile(
      [observedDeparted, uncheckedDeparted, stillPresent],
      [trailer({ id: "present", compound_position: "P10" })],
    );

    expect(plan.unexpectIds).toEqual(["item-departed-observed", "item-departed-unchecked"]);
    expect(plan.preservedObservationIds).toEqual(["item-departed-observed"]);
    expect(hasPreservedStockCheckObservation(observedDeparted)).toBe(true);
    expect(hasPreservedStockCheckObservation(uncheckedDeparted)).toBe(false);
    expect(plan.toInsert).toEqual([]);
    expect(plan.expectedTotal).toBe(1);
    expect(isVisibleOpenStockCheckWorkingItem({ expected_in_compound: false, physically_present: true })).toBe(true);
    expect(isVisibleOpenStockCheckWorkingItem({ expected_in_compound: false, physically_present: null })).toBe(false);
  });

  it("inserts newly valid current Compound trailers as unchecked expected rows", () => {
    const plan = planOpenStockCheckExpectedReconcile(
      [item({ id: "item-old", trailer_id: "old", expected_in_compound: true })],
      [trailer({ id: "old" }), trailer({ id: "new-arrival", trailer_number: "PRO900", compound_position: "P11" })],
    );

    expect(plan.toInsert.map((row) => row.id)).toEqual(["new-arrival"]);
    expect(plan.unexpectIds).toEqual([]);
    expect(plan.expectedTotal).toBe(2);
  });

  it("does not convert an unexpected FAB12 finding into Expected or insert a duplicate row", () => {
    const historical = item({
      id: "item-fab12",
      trailer_id: "fa068123-departed",
      trailer_number: "FAB12",
      expected_in_compound: false,
      physically_present: true,
      actual_position: "P27",
      checked_at: "2026-08-03T09:00:00.000Z",
      notes: "seen on 3 Aug",
    });
    const plan = planOpenStockCheckExpectedReconcile(
      [historical],
      [trailer({ id: "0961e6ad-current", trailer_number: "FAB12", compound_position: "P27" })],
    );

    expect(plan.toInsert).toEqual([]);
    expect(plan.unexpectIds).toEqual([]);
    expect(plan.reuseUpdates).toEqual([]);
    expect(plan.expectedTotal).toBe(0);
  });

  it("is idempotent when current expected stock already matches canonical inventory", () => {
    const current = item({
      id: "item-current",
      trailer_id: "current",
      trailer_number: "PRO810",
      expected_in_compound: true,
      expected_position: "P10",
    });
    const stale = item({
      id: "item-stale",
      trailer_id: "departed",
      trailer_number: "OLD99",
      expected_in_compound: false,
    });
    const first = planOpenStockCheckExpectedReconcile(
      [current, stale],
      [trailer({ id: "current", trailer_number: "PRO810", compound_position: "P10" })],
    );
    const second = planOpenStockCheckExpectedReconcile(
      [current, stale],
      [trailer({ id: "current", trailer_number: "PRO810", compound_position: "P10" })],
    );

    expect(first).toEqual(second);
    expect(first.toInsert).toEqual([]);
    expect(first.unexpectIds).toEqual([]);
    expect(first.reuseUpdates).toEqual([]);
    expect(first.expectedTotal).toBe(1);
  });

  it("does not offer Start Stock Check when an in-progress session failed to reconcile", () => {
    expect(
      shouldOfferStartStockCheck({
        isLoading: false,
        openStockCheck: { id: "273206eb-2cb0-4529-8f67-e5d7d8fab4f1" },
        pageError: 'duplicate key value violates unique constraint "compound_stock_check_items_stock_check_id_trailer_number_key"',
      }),
    ).toBe(false);
    expect(
      shouldOfferStartStockCheck({
        isLoading: false,
        openStockCheck: null,
        pageError: "Unable to load stock check data.",
      }),
    ).toBe(false);
    expect(shouldOfferStartStockCheck({ isLoading: false, openStockCheck: null, pageError: null })).toBe(true);
  });

  it("E: Local trailers stay out of current expected stock", () => {
    expect(isCanonicalStockCheckExpectedTrailer(trailer({ is_local: true, compound_position: "P08" }))).toBe(false);
    const plan = planOpenStockCheckExpectedReconcile(
      [item({ trailer_id: "local-1", expected_in_compound: true })],
      [],
    );
    expect(plan.unexpectIds).toEqual(["item-1"]);
    expect(plan.expectedTotal).toBe(0);
  });

  it("I/J: off-compound Export is excluded and ALLOCATED physical presence remains included", () => {
    const allocated = trailer({ id: "allocated" });
    const deliveredEmpty = trailer({ id: "off-compound" });
    const canonical = filterCanonicalStockCheckExpectedTrailers(
      [allocated, deliveredEmpty],
      new Map([
        ["allocated", "allocated"],
        ["off-compound", "delivered_empty"],
      ]),
    );

    expect(canonical.map((row) => row.id)).toEqual(["allocated"]);
  });

  it("L: a no-bay trailer without arrival or active waiting stays out of expected stock", () => {
    const canonical = filterCanonicalStockCheckExpectedTrailers(
      [
        trailer({ id: "compound" }),
        trailer({ id: "local", is_local: true, compound_position: "P02" }),
        trailer({ id: "departed", departure_date: "2026-08-03", compound_position: "P03" }),
        trailer({ id: "waiting", compound_position: null }),
      ],
      new Map(),
    );

    expect(canonical.map((row) => row.id)).toEqual(["compound"]);
  });

  it("a new Stock Check expected_total equals the current canonical Compound count", () => {
    const canonical = filterCanonicalStockCheckExpectedTrailers(
      [
        trailer({ id: "one", compound_position: "P01" }),
        trailer({ id: "two", trailer_number: "PRO811", compound_position: "P02" }),
        trailer({ id: "local", is_local: true, compound_position: "P03" }),
        trailer({ id: "departed", departure_date: "2026-08-21", compound_position: "P04" }),
      ],
      new Map(),
    );
    const plan = planOpenStockCheckExpectedReconcile([], canonical);

    expect(canonical).toHaveLength(2);
    expect(plan.expectedTotal).toBe(2);
    expect(plan.toInsert).toHaveLength(2);
  });

  it("M: a stale compound_position cannot resurrect a departed trailer", () => {
    expect(
      isTrailerPresentInCompoundInventory(
        trailer({ departure_date: "2026-08-04", compound_position: "P22" }),
        null,
      ),
    ).toBe(false);
  });
});

describe("Stock Check expected stock includes Awaiting Position", () => {
  it("1: includes a positioned canonical trailer", () => {
    expect(isCanonicalStockCheckExpectedTrailer(trailer({ compound_position: "P01" }))).toBe(true);
  });

  it("2: excludes a departed trailer", () => {
    expect(isCanonicalStockCheckExpectedTrailer(trailer({ departure_date: "2026-08-28" }))).toBe(false);
    expect(
      isCanonicalStockCheckExpectedTrailer(
        trailer({ departure_date: "2026-08-28", compound_position: null, arrival_date: "2026-08-27T08:00:00.000Z" }),
        null,
        null,
        { hasActiveFormalWaiting: true },
      ),
    ).toBe(false);
  });

  it("3: excludes Local trailers even with a bay or waiting evidence", () => {
    expect(isCanonicalStockCheckExpectedTrailer(trailer({ is_local: true, compound_position: "P12" }))).toBe(false);
    expect(
      isCanonicalStockCheckExpectedTrailer(
        trailer({ is_local: true, compound_position: null, arrival_date: "2026-08-27T08:00:00.000Z" }),
        null,
        null,
        { hasActiveFormalWaiting: true },
      ),
    ).toBe(false);
  });

  it("4: excludes Export delivered_empty", () => {
    expect(isCanonicalStockCheckExpectedTrailer(trailer(), "delivered_empty")).toBe(false);
    expect(
      isCanonicalStockCheckExpectedTrailer(
        trailer({ compound_position: null, arrival_date: "2026-08-27T08:00:00.000Z" }),
        "delivered_empty",
      ),
    ).toBe(false);
  });

  it("5: excludes Export waiting_loading", () => {
    expect(isCanonicalStockCheckExpectedTrailer(trailer(), "waiting_loading")).toBe(false);
  });

  it("6: excludes Export collected_loaded", () => {
    expect(isCanonicalStockCheckExpectedTrailer(trailer(), "collected_loaded")).toBe(false);
  });

  it("7: excludes Delivery on_delivery", () => {
    expect(isCanonicalStockCheckExpectedTrailer(trailer(), null, "on_delivery")).toBe(false);
  });

  it("8: excludes Delivery delivered", () => {
    expect(isCanonicalStockCheckExpectedTrailer(trailer(), null, "delivered")).toBe(false);
  });

  it("9: excludes Delivery waiting_collection", () => {
    expect(isCanonicalStockCheckExpectedTrailer(trailer(), null, "waiting_collection")).toBe(false);
  });

  it("10: includes a formal active Waiting trailer with no bay", () => {
    expect(
      isCanonicalStockCheckExpectedTrailer(
        trailer({ id: "wait-1", compound_position: null, arrival_date: null, operational_status: "In Compound" }),
        null,
        null,
        { hasActiveFormalWaiting: true },
      ),
    ).toBe(true);
  });

  it("11: includes Awaiting Position with no bay, including underscore/case variants", () => {
    expect(
      isCanonicalStockCheckExpectedTrailer(
        trailer({ id: "await-1", compound_position: null, arrival_date: null, operational_status: "Awaiting Position" }),
      ),
    ).toBe(true);
    expect(
      isCanonicalStockCheckExpectedTrailer(
        trailer({ id: "await-2", compound_position: null, operational_status: "awaiting_position" }),
      ),
    ).toBe(true);
    expect(isCurrentStockCheckAwaitingStatus("Awaiting Position")).toBe(true);
    expect(isCurrentStockCheckAwaitingStatus("awaiting_position")).toBe(true);
  });

  it("12: includes waiting_for_compound with no bay", () => {
    expect(
      isCanonicalStockCheckExpectedTrailer(
        trailer({ id: "wait-compound-1", compound_position: null, arrival_date: null, operational_status: "waiting_for_compound" }),
      ),
    ).toBe(true);
    expect(
      isCanonicalStockCheckExpectedTrailer(
        trailer({ id: "wait-compound-2", compound_position: null, operational_status: "WAITING FOR COMPOUND" }),
      ),
    ).toBe(true);
    expect(isCurrentStockCheckAwaitingStatus("waiting_for_compound")).toBe(true);
    expect(isCurrentStockCheckAwaitingStatus("WAITING FOR COMPOUND")).toBe(true);
  });

  it("13: excludes old arrival_date only with no bay", () => {
    expect(
      isCanonicalStockCheckExpectedTrailer(
        trailer({
          id: "historical-arrival",
          compound_position: null,
          arrival_date: "2026-08-01T07:00:00.000Z",
          operational_status: "In Compound",
        }),
      ),
    ).toBe(false);
  });

  it("13b: excludes completed Export with historical arrival_date and no bay", () => {
    expect(
      isCanonicalStockCheckExpectedTrailer(
        trailer({
          compound_position: null,
          arrival_date: "2026-07-15T08:00:00.000Z",
          operational_status: "In Compound",
        }),
        "completed",
      ),
    ).toBe(false);
  });

  it("13c: excludes collected/completed Delivery with historical arrival_date and no bay", () => {
    expect(
      isCanonicalStockCheckExpectedTrailer(
        trailer({
          compound_position: null,
          arrival_date: "2026-07-20T08:00:00.000Z",
          operational_status: "In Compound",
        }),
        null,
        "collected",
      ),
    ).toBe(false);
    expect(
      isCanonicalStockCheckExpectedTrailer(
        trailer({
          compound_position: null,
          arrival_date: "2026-07-20T08:00:00.000Z",
          operational_status: "In Compound",
        }),
        null,
        "completed",
      ),
    ).toBe(false);
  });

  it("13d: excludes future/planning no-bay trailers", () => {
    expect(
      isCanonicalStockCheckExpectedTrailer(
        trailer({ compound_position: null, arrival_date: null, operational_status: "Planned" }),
      ),
    ).toBe(false);
    expect(
      isCanonicalStockCheckExpectedTrailer(
        trailer({ compound_position: null, operational_status: "On Vessel" }),
      ),
    ).toBe(false);
    expect(isCanonicalStockCheckExpectedTrailer(trailer({ compound_position: null, arrival_date: null }))).toBe(false);
  });

  it("13e: excludes a cancelled waiting row alone", () => {
    const canonical = filterCanonicalStockCheckExpectedTrailers(
      [trailer({ id: "cancelled-wait", compound_position: null, arrival_date: null })],
      new Map(),
      new Map(),
      new Set(),
    );
    expect(canonical).toEqual([]);
    expect(
      isCanonicalStockCheckExpectedTrailer(
        trailer({ id: "cancelled-wait", compound_position: null }),
        null,
        null,
        { hasActiveFormalWaiting: false },
      ),
    ).toBe(false);
  });

  it("14: Awaiting Position renders the correct label instead of '-'", () => {
    expect(formatStockCheckExpectedPosition(null)).toBe(AWAITING_POSITION_LABEL);
    expect(formatStockCheckExpectedPosition("")).toBe(AWAITING_POSITION_LABEL);
    expect(formatStockCheckExpectedPosition("P10")).toBe("P10");
    expect(formatStockCheckExpectedPosition(null)).not.toBe("-");
    expect(isStockCheckAwaitingPositionItem({ expected_position: null })).toBe(true);
  });

  it("keeps current Awaiting Position production candidates included without arrival_date", () => {
    const productionCandidates = [
      "FS81",
      "FSC1310",
      "FSC1322",
      "FSC1323",
      "FSC1324",
      "PFC14",
      "PFW1308",
      "PFW1314",
      "PKD19",
      "PKD35",
      "PRO725",
      "PRO808",
    ];
    for (const trailerNumber of productionCandidates) {
      expect(
        isCanonicalStockCheckExpectedTrailer(
          trailer({
            id: trailerNumber,
            trailer_number: trailerNumber,
            compound_position: null,
            arrival_date: "2026-08-29T08:00:00.000Z",
            operational_status: "Awaiting Position",
          }),
        ),
      ).toBe(true);
    }
  });

  it("15: Awaiting Position has no Change Position action", () => {
    expect(canChangeStockCheckPosition({ expected_position: null })).toBe(false);
    expect(canChangeStockCheckPosition({ expected_position: "P22" })).toBe(true);
  });
});

describe("syncOpenStockCheckExpectedStock", () => {
  const createClient = (input: {
    stockCheck: { id: string; status: string; expected_total?: number };
    trailers: ReturnType<typeof trailer>[];
    items: Array<Record<string, unknown>>;
    allocations?: Array<{ trailer_id: string; status: string }>;
    waitingList?: Array<{ trailer_id?: string | null; trailer_number?: string | null; status?: string | null }>;
  }) => {
    const stockCheck = { ...input.stockCheck };
    const items = input.items.map((row) => ({ ...row }));
    const operations: string[] = [];

    const supabase = {
      from(table: string) {
        const state: {
          op: "select" | "update" | "insert" | "delete";
          payload: Record<string, unknown> | Array<Record<string, unknown>> | null;
          eq: Record<string, unknown>;
          inIds: string[] | null;
        } = { op: "select", payload: null, eq: {}, inIds: null };

        const builder = {
          select() {
            return builder;
          },
          in(column: string, values: string[]) {
            if (column === "id") {
              state.inIds = values;
            }
            return builder;
          },
          eq(column: string, value: unknown) {
            state.eq[column] = value;
            return builder;
          },
          range() {
            if (table === "trailers") {
              return Promise.resolve({ data: input.trailers, error: null });
            }
            if (table === "export_allocations") {
              return Promise.resolve({ data: input.allocations ?? [], error: null });
            }
            if (table === "compound_stock_check_items") {
              return Promise.resolve({ data: items, error: null });
            }
            if (table === "compound_waiting_list") {
              return Promise.resolve({ data: input.waitingList ?? [], error: null });
            }
            return Promise.resolve({ data: [], error: null });
          },
          update(payload: Record<string, unknown>) {
            state.op = "update";
            state.payload = payload;
            return builder;
          },
          insert(payload: Array<Record<string, unknown>>) {
            state.op = "insert";
            state.payload = payload;
            operations.push("insert");
            for (const row of payload) {
              const number = String(row.trailer_number ?? "").trim().toUpperCase();
              if (
                number &&
                items.some(
                  (existing) =>
                    String(existing.trailer_number ?? "").trim().toUpperCase() === number,
                )
              ) {
                operations.push("duplicate-key");
                return Promise.resolve({
                  data: null,
                  error: { message: 'duplicate key value violates unique constraint "compound_stock_check_items_stock_check_id_trailer_number_key"' },
                });
              }
            }
            items.push(...payload);
            return Promise.resolve({ data: payload, error: null });
          },
          delete() {
            state.op = "delete";
            operations.push("delete");
            return builder;
          },
          maybeSingle() {
            if (table === "compound_stock_checks") {
              if (state.op === "update" && state.payload && !Array.isArray(state.payload)) {
                Object.assign(stockCheck, state.payload);
                operations.push("update-check");
              }
              return Promise.resolve({ data: stockCheck, error: null });
            }
            return Promise.resolve({ data: null, error: null });
          },
          then(resolve: (value: { data: unknown; error: null }) => unknown) {
            if (table === "compound_stock_check_items" && state.op === "update") {
              operations.push("update-items");
              const payload = state.payload as Record<string, unknown>;
              const targetIds = state.inIds ?? (typeof state.eq.id === "string" ? [state.eq.id] : []);
              for (const row of items) {
                if (targetIds.includes(String(row.id))) {
                  Object.assign(row, payload);
                }
              }
            }
            if (state.op === "delete") {
              operations.push("delete-applied");
            }
            return Promise.resolve(resolve({ data: null, error: null }));
          },
        };

        return builder;
      },
    };

    return { supabase, stockCheck, items, operations };
  };

  it("K: completed historical Stock Checks remain unchanged", async () => {
    const completed = {
      id: "check-completed",
      status: "completed",
      expected_total: 33,
    };
    const { supabase, items, operations } = createClient({
      stockCheck: completed,
      trailers: [trailer({ id: "present" })],
      items: [
        item({
          id: "historical-row",
          trailer_id: "departed",
          expected_in_compound: true,
          physically_present: true,
        }),
      ],
    });

    const result = await syncOpenStockCheckExpectedStock(supabase as never, completed);

    expect(result.expected_total).toBe(33);
    expect(items[0]?.expected_in_compound).toBe(true);
    expect(operations).toEqual([]);
  });

  it("reconciles an open 3 Aug-style session without deleting recorded observations", async () => {
    const openCheck = { id: "273206eb-2cb0-4529-8f67-e5d7d8fab4f1", status: "in_progress", expected_total: 33 };
    const { supabase, stockCheck, items, operations } = createClient({
      stockCheck: openCheck,
      trailers: [
        trailer({ id: "still-here", compound_position: "P10" }),
        trailer({ id: "departed-observed", departure_date: "2026-08-04", compound_position: "P04" }),
      ],
      items: [
        item({
          id: "item-observed",
          trailer_id: "departed-observed",
          expected_in_compound: true,
          physically_present: true,
          actual_position: "P04",
          checked_at: "2026-08-03T09:00:00.000Z",
        }),
        item({
          id: "item-present",
          trailer_id: "still-here",
          expected_in_compound: true,
        }),
      ],
    });

    const result = await syncOpenStockCheckExpectedStock(supabase as never, openCheck);

    expect(operations).not.toContain("delete");
    expect(operations).not.toContain("delete-applied");
    expect(items.find((row) => row.id === "item-observed")).toMatchObject({
      expected_in_compound: false,
      physically_present: true,
      actual_position: "P04",
      checked_at: "2026-08-03T09:00:00.000Z",
    });
    expect(items.find((row) => row.id === "item-present")?.expected_in_compound).toBe(true);
    expect(result.expected_total).toBe(1);
    expect(stockCheck.expected_total).toBe(1);
  });

  it("keeps an unexpected FAB12 finding unexpected instead of inserting a duplicate-key row", async () => {
    const openCheck = { id: "273206eb-2cb0-4529-8f67-e5d7d8fab4f1", status: "in_progress", expected_total: 33 };
    const { supabase, items, operations } = createClient({
      stockCheck: openCheck,
      trailers: [trailer({ id: "0961e6ad-current", trailer_number: "FAB12", compound_position: "P27" })],
      items: [
        item({
          id: "item-fab12",
          trailer_id: "fa068123-departed",
          trailer_number: "FAB12",
          expected_in_compound: false,
          physically_present: true,
          actual_position: "P27",
          checked_at: "2026-08-03T09:00:00.000Z",
          notes: "seen on 3 Aug",
        }),
      ],
    });

    const first = await syncOpenStockCheckExpectedStock(supabase as never, openCheck);
    const second = await syncOpenStockCheckExpectedStock(supabase as never, openCheck);

    expect(operations).not.toContain("duplicate-key");
    expect(operations.filter((operation) => operation === "insert")).toHaveLength(0);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: "item-fab12",
      expected_in_compound: false,
      physically_present: true,
      actual_position: "P27",
      checked_at: "2026-08-03T09:00:00.000Z",
      notes: "seen on 3 Aug",
    });
    expect(first.expected_total).toBe(0);
    expect(second.expected_total).toBe(0);
  });

  it("inserts current Awaiting Position and formal-waiting trailers, not arrival_date-only ghosts", async () => {
    const openCheck = { id: "check-awaiting", status: "in_progress", expected_total: 0 };
    const { supabase, items } = createClient({
      stockCheck: openCheck,
      trailers: [
        trailer({ id: "bay", compound_position: "P01" }),
        trailer({
          id: "awaiting-status",
          trailer_number: "WAIT01",
          compound_position: null,
          operational_status: "Awaiting Position",
        }),
        trailer({
          id: "formal-waiting",
          trailer_number: "WAIT02",
          compound_position: null,
          arrival_date: null,
        }),
        trailer({
          id: "ghost",
          trailer_number: "GHOST",
          compound_position: null,
          arrival_date: "2026-08-01T08:00:00.000Z",
          operational_status: "In Compound",
        }),
      ],
      waitingList: [{ trailer_id: "formal-waiting", trailer_number: "WAIT02", status: "waiting" }],
      items: [],
    });

    const result = await syncOpenStockCheckExpectedStock(supabase as never, openCheck);

    expect(result.expected_total).toBe(3);
    expect(items.map((row) => row.trailer_id).sort()).toEqual(["awaiting-status", "bay", "formal-waiting"]);
    expect(items.find((row) => row.trailer_id === "awaiting-status")?.expected_position).toBeNull();
    expect(items.find((row) => row.trailer_id === "ghost")).toBeUndefined();
  });
});
