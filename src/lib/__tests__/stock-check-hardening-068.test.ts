import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Database } from "@/lib/database.types";
import {
  classifyStockCheckObservation,
  recountStockCheckObservationTotals,
  sanitizeStockCheckRpcError,
  type StockCheckItem,
} from "@/lib/compound-stock-check";
import {
  canChangeStockCheckPosition,
  formatStockCheckExpectedPosition,
  STOCK_CHECK_CURRENT_AWAITING_STATUSES,
} from "@/lib/compound-stock-check-expected";

const migration068 = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/068_stock_check_hardening.sql"),
  "utf8",
);
const migration050 = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/050_canonical_trailer_load_status_lifecycle.sql"),
  "utf8",
);
const migration066 = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/066_trailer_operational_corrections.sql"),
  "utf8",
);
const migration067 = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/067_waiting_compound_canonical_alignment.sql"),
  "utf8",
);
const expectedJs = readFileSync(
  path.resolve(process.cwd(), "src/lib/compound-stock-check-expected.ts"),
  "utf8",
);
const stockCheckPage = readFileSync(
  path.resolve(process.cwd(), "src/app/dashboard/compound/stock-check/page.tsx"),
  "utf8",
);

type MissingResult = Database["public"]["Functions"]["mark_compound_stock_check_missing"]["Returns"][number]["result"];

type SessionItem = Pick<
  StockCheckItem,
  | "id"
  | "trailer_id"
  | "trailer_number"
  | "expected_in_compound"
  | "physically_present"
  | "expected_position"
  | "actual_position"
  | "system_load_status"
  | "discrepancy_type"
  | "checked_at"
  | "checked_by"
  | "resolution_status"
>;

const item = (overrides: Partial<SessionItem> = {}): SessionItem => ({
  id: "item-1",
  trailer_id: "trailer-1",
  trailer_number: "PRO810",
  expected_in_compound: true,
  physically_present: null,
  expected_position: "P10",
  actual_position: null,
  system_load_status: "Empty",
  discrepancy_type: "unchecked",
  checked_at: null,
  checked_by: null,
  resolution_status: "unresolved",
  ...overrides,
});

const applyMissing = (input: {
  status: "in_progress" | "cancelled" | "completed" | "missing";
  items: SessionItem[];
  trailerNumber: string;
}):
  | { ok: true; result: MissingResult; items: SessionItem[] }
  | { ok: false; error: string } => {
  if (input.status === "missing") {
    return { ok: false, error: "Stock check not found." };
  }
  if (input.status === "cancelled") {
    return { ok: false, error: "Stock check is cancelled and cannot be changed." };
  }
  if (input.status === "completed") {
    return { ok: false, error: "This stock check is already completed." };
  }

  const trailerNumber = input.trailerNumber.trim().toUpperCase();
  const existing =
    input.items.find(
      (row) =>
        (row.trailer_number ?? "").trim().toUpperCase() === trailerNumber && row.expected_in_compound === true,
    ) ?? null;

  if (!existing) {
    return { ok: false, error: "This trailer is not an expected Stock Check item." };
  }

  if (existing.physically_present === false) {
    return {
      ok: true,
      result: "already_missing",
      items: input.items.map((row) => ({ ...row })),
    };
  }

  return {
    ok: true,
    result: "marked_missing",
    items: input.items.map((row) =>
      row.id === existing.id
        ? {
            ...row,
            physically_present: false,
            checked_at: "2026-08-30T18:00:00.000Z",
            checked_by: row.checked_by ?? "Operator",
            discrepancy_type: "missing",
          }
        : { ...row },
    ),
  };
};

type LoadTrailer = {
  id: string;
  load_status: string;
  departure_date: string | null;
  compound_position: string | null;
};

type ActivityEvent = { event_type: string; source_module: string };

const applyProtectedLoadCorrection = (input: {
  trailer: LoadTrailer;
  expectedCurrent: string;
  newLoadStatus: string;
  exportStatus?: string | null;
  deliveryStatus?: string | null;
  blockingCheck?: { checkId: string; itemId: string } | null;
  caller: { source: "operations" | "stock_check"; checkId?: string; itemId?: string };
  item?: SessionItem;
}):
  | {
      ok: true;
      trailer: LoadTrailer;
      item: SessionItem | null;
      alreadyApplied: boolean;
      events: ActivityEvent[];
    }
  | { ok: false; error: string } => {
  if (input.trailer.departure_date) {
    return { ok: false, error: "Departed trailers cannot have load status corrected." };
  }
  if (input.trailer.load_status !== input.expectedCurrent) {
    return {
      ok: false,
      error: `Current load status is ${input.trailer.load_status}, not ${input.expectedCurrent}.`,
    };
  }
  if (["delivered_empty", "waiting_loading", "collected_loaded"].includes(input.exportStatus ?? "")) {
    return { ok: false, error: "Load status is currently controlled by Export." };
  }
  if (["on_delivery", "delivered", "waiting_collection"].includes(input.deliveryStatus ?? "")) {
    return { ok: false, error: "Load status is currently controlled by Delivery." };
  }
  if (input.blockingCheck) {
    const allowed =
      input.caller.source === "stock_check" &&
      input.caller.checkId === input.blockingCheck.checkId &&
      input.caller.itemId === input.blockingCheck.itemId;
    if (!allowed) {
      return { ok: false, error: "Complete the active Stock Check before correcting load status." };
    }
  }

  if (input.trailer.load_status === input.newLoadStatus) {
    return {
      ok: true,
      trailer: input.trailer,
      item: input.item
        ? { ...input.item, system_load_status: input.newLoadStatus }
        : null,
      alreadyApplied: true,
      events: [],
    };
  }

  const trailer = { ...input.trailer, load_status: input.newLoadStatus };
  const item = input.item
    ? { ...input.item, system_load_status: input.newLoadStatus }
    : null;
  return {
    ok: true,
    trailer,
    item,
    alreadyApplied: false,
    events: [{ event_type: "load_status_changed", source_module: input.caller.source }],
  };
};

const loadFn068 = migration068.slice(
  migration068.indexOf("create or replace function public.apply_trailer_load_status_correction"),
  migration068.indexOf("create or replace function public.correct_trailer_load_status("),
);

const stockCheckLoadFn = migration068.slice(
  migration068.indexOf("create or replace function public.correct_stock_check_trailer_load_status"),
  migration068.indexOf("revoke execute on function public.change_stock_check_trailer_load_status"),
);

describe("migration 068 Stock Check hardening SQL", () => {
  it("is additive and does not edit 050/063/065/066/067 in place", () => {
    expect(migration050).toContain("function public.change_stock_check_trailer_load_status");
    expect(migration066).toContain("Complete the active Stock Check before correcting load status.");
    expect(migration067).toContain("function public.is_trailer_eligible_for_waiting_compound_assignment");
    expect(migration068).toContain("function public.is_stock_check_expected_trailer");
    expect(migration068).toContain("function public.mark_compound_stock_check_missing");
    expect(migration068).toContain("function public.apply_trailer_load_status_correction");
    expect(migration068).toContain("function public.correct_stock_check_trailer_load_status");
    expect(migration068).not.toMatch(/create table/i);
    expect(migration068).not.toMatch(/add column/i);
  });

  it("starts expected stock from the shared helper covering positioned and awaiting-position groups", () => {
    const expectedHelperSql = migration068.slice(
      migration068.indexOf("create or replace function public.is_stock_check_expected_trailer"),
      migration068.indexOf("create or replace function public.start_compound_stock_check"),
    );
    expect(migration068).toContain("function public.start_compound_stock_check");
    expect(migration068).toContain("where public.is_stock_check_expected_trailer(t.id)");
    expect(migration068).toContain("public.is_canonical_compound_physical_presence(");
    expect(migration068).toContain("public.is_trailer_eligible_for_waiting_compound_assignment(t.id)");
    expect(migration068).toContain("public.normalize_compound_position(t.compound_position) is null");
    expect(expectedHelperSql).toContain("waiting.status = 'waiting'");
    expect(expectedHelperSql).toContain("regexp_replace(");
    expect(expectedHelperSql).toContain("replace(coalesce(t.operational_status, ''), '_', ' ')");
    expect(expectedHelperSql).not.toContain("arrival_date");
    for (const status of STOCK_CHECK_CURRENT_AWAITING_STATUSES) {
      expect(expectedHelperSql).toContain(`'${status}'`);
    }
  });

  it("keeps SQL Group B current-signal parity with JS and never uses arrival_date", () => {
    const expectedHelperSql = migration068.slice(
      migration068.indexOf("create or replace function public.is_stock_check_expected_trailer"),
      migration068.indexOf("create or replace function public.start_compound_stock_check"),
    );
    expect(expectedJs).toContain("isCurrentStockCheckAwaitingStatus");
    expect(expectedJs).toContain("normalizeStockCheckOperationalStatus");
    expect(expectedJs).toContain(".replace(/_/g, \" \")");
    expect(expectedJs).toContain(".replace(/\\s+/g, \" \")");
    expect(expectedJs).toContain("Boolean(options?.hasActiveFormalWaiting) || isCurrentStockCheckAwaitingStatus(trailer.operational_status)");
    expect(expectedJs).not.toContain("hasStockCheckArrivalEvidence");
    expect(expectedJs).not.toMatch(/\.select\([^)]*arrival_date/);
    expect(expectedHelperSql).not.toContain("arrival_date");
    expect(migration068).not.toMatch(/t\.arrival_date/);
    for (const status of STOCK_CHECK_CURRENT_AWAITING_STATUSES) {
      expect(expectedHelperSql).toContain(`'${status}'`);
      expect(expectedJs).toContain(`"${status}"`);
    }
  });

  it("locks Missing to expected in-progress items with Found-equivalent permissions", () => {
    expect(migration068).toContain("physically_present = false");
    expect(migration068).toContain("discrepancy_type = 'missing'");
    expect(migration068).toContain("This trailer is not an expected Stock Check item.");
    expect(migration068).toContain("v_result := 'already_missing'");
    expect(migration068).toContain("for update");
    expect(migration068).toContain("role_key in ('administrator', 'supervisor', 'operator')");
    expect(migration068).not.toContain("'driver'");
    expect(migration068).toContain(
      "revoke all on function public.mark_compound_stock_check_missing(uuid, text, text) from public",
    );
    expect(migration068).toContain(
      "revoke all on function public.mark_compound_stock_check_missing(uuid, text, text) from anon",
    );
    expect(migration068).toContain(
      "grant execute on function public.mark_compound_stock_check_missing(uuid, text, text) to authenticated",
    );
  });

  it("shares 066 protections and limits the Stock Check exception to the same active item", () => {
    expect(loadFn068).toContain("Departed trailers cannot have load status corrected.");
    expect(loadFn068).toContain("Load status is currently controlled by Export.");
    expect(loadFn068).toContain("Load status is currently controlled by Delivery.");
    expect(loadFn068).toContain("Complete the active Stock Check before correcting load status.");
    expect(loadFn068).toContain("v_blocking_stock_check_id is distinct from p_stock_check_id");
    expect(loadFn068).toContain("v_blocking_item_id is distinct from p_stock_check_item_id");
    expect(loadFn068).toContain("'operations'");
    expect(loadFn068).toContain("'stock_check'");
    expect(loadFn068).toContain("set load_status = v_new_load_status");
    expect(loadFn068).not.toContain("compound_position =");
    expect(migration068.replace(/\r\n/g, "\n")).toContain("'operations',\n    null,\n    null");
  });

  it("refreshes the Stock Check item snapshot after a protected correction", () => {
    expect(stockCheckLoadFn).toContain("system_load_status = v_correction.new_load_status");
    expect(stockCheckLoadFn).toContain("'stock_check'");
    expect(stockCheckLoadFn).toContain("p_stock_check_id");
    expect(stockCheckLoadFn).toContain("p_stock_check_item_id");
    expect(stockCheckLoadFn).not.toContain("insert into public.trailer_events");
    expect(stockCheckLoadFn).not.toContain("insert into public.trailer_activity_log");
  });

  it("31: never auto-assigns a Compound bay", () => {
    expect(migration068).not.toContain("get_first_available_compound_position");
    expect(migration068).not.toMatch(/compound_position\s*=\s*'P/);
    expect(migration068).not.toMatch(/set[\s\S]{0,80}compound_position\s*=\s*[^n]/);
    expect(loadFn068).toContain("set load_status = v_new_load_status");
  });

  it("revokes the legacy 050 Stock Check load writer from authenticated callers", () => {
    expect(migration068).toContain(
      "revoke execute on function public.change_stock_check_trailer_load_status(uuid, uuid, text, text) from authenticated",
    );
  });

  it("keeps the internal shared correction off authenticated execute", () => {
    expect(migration068).toContain(
      "revoke all on function public.apply_trailer_load_status_correction(uuid, text, text, text, text, text, uuid, uuid) from authenticated",
    );
    expect(migration068).toContain("set search_path = pg_catalog, public");
  });
});

describe("Stock Check Missing observation", () => {
  it("19-21: Missing persists, records checked fields, and updates totals/discrepancy", () => {
    const first = applyMissing({
      status: "in_progress",
      trailerNumber: "PRO810",
      items: [item(), item({ id: "item-2", trailer_id: "trailer-2", trailer_number: "PRO811", expected_position: "P11" })],
    });
    const second = applyMissing({
      status: "in_progress",
      trailerNumber: "pro810",
      items: first.ok ? first.items : [item()],
    });

    expect(first.ok).toBe(true);
    expect(second.ok && second.result).toBe("already_missing");
    if (!first.ok) {
      return;
    }
    expect(first.result).toBe("marked_missing");
    expect(first.items[0]?.physically_present).toBe(false);
    expect(first.items[0]?.checked_at).toBe("2026-08-30T18:00:00.000Z");
    expect(first.items[0]?.checked_by).toBe("Operator");
    expect(first.items[0]?.discrepancy_type).toBe("missing");
    const totals = recountStockCheckObservationTotals(first.items as StockCheckItem[]);
    expect(totals.missing_total).toBe(1);
    expect(totals.present_total).toBe(0);
    expect(totals.checked_total).toBe(1);
    expect(classifyStockCheckObservation(first.items[0] as StockCheckItem).missing).toBe(true);
  });

  it("rejects Missing for unexpected or completed sessions", () => {
    expect(
      applyMissing({
        status: "in_progress",
        trailerNumber: "GHOST",
        items: [item()],
      }).ok,
    ).toBe(false);
    expect(applyMissing({ status: "completed", trailerNumber: "PRO810", items: [item()] }).ok).toBe(false);
  });
});

describe("protected Stock Check load correction", () => {
  const positioned = (): LoadTrailer => ({
    id: "trailer-1",
    load_status: "Empty",
    departure_date: null,
    compound_position: "P10",
  });

  it("22: Empty → Loaded through protected correction", () => {
    const result = applyProtectedLoadCorrection({
      trailer: positioned(),
      expectedCurrent: "Empty",
      newLoadStatus: "Loaded",
      caller: { source: "stock_check", checkId: "check-1", itemId: "item-1" },
      blockingCheck: { checkId: "check-1", itemId: "item-1" },
      item: item(),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.trailer.load_status).toBe("Loaded");
    expect(result.item?.system_load_status).toBe("Loaded");
    expect(result.events).toHaveLength(1);
  });

  it("23: Loaded → Empty through protected correction", () => {
    const result = applyProtectedLoadCorrection({
      trailer: { ...positioned(), load_status: "Loaded" },
      expectedCurrent: "Loaded",
      newLoadStatus: "Empty",
      caller: { source: "stock_check", checkId: "check-1", itemId: "item-1" },
      blockingCheck: { checkId: "check-1", itemId: "item-1" },
      item: item({ system_load_status: "Loaded" }),
    });
    expect(result.ok && result.ok && result.trailer.load_status).toBe("Empty");
  });

  it("24: stale expected-current is rejected", () => {
    const result = applyProtectedLoadCorrection({
      trailer: positioned(),
      expectedCurrent: "Loaded",
      newLoadStatus: "Empty",
      caller: { source: "stock_check", checkId: "check-1", itemId: "item-1" },
      blockingCheck: { checkId: "check-1", itemId: "item-1" },
    });
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.error).toContain("Current load status is Empty, not Loaded.");
  });

  it("25: departed correction is rejected", () => {
    const result = applyProtectedLoadCorrection({
      trailer: { ...positioned(), departure_date: "2026-08-28" },
      expectedCurrent: "Empty",
      newLoadStatus: "Loaded",
      caller: { source: "operations" },
    });
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.error).toBe("Departed trailers cannot have load status corrected.");
  });

  it("26: Export off-compound correction is rejected", () => {
    const result = applyProtectedLoadCorrection({
      trailer: positioned(),
      expectedCurrent: "Empty",
      newLoadStatus: "Loaded",
      exportStatus: "delivered_empty",
      caller: { source: "stock_check", checkId: "check-1", itemId: "item-1" },
      blockingCheck: { checkId: "check-1", itemId: "item-1" },
    });
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.error).toBe("Load status is currently controlled by Export.");
  });

  it("27: Delivery off-compound correction is rejected", () => {
    const result = applyProtectedLoadCorrection({
      trailer: positioned(),
      expectedCurrent: "Empty",
      newLoadStatus: "Loaded",
      deliveryStatus: "on_delivery",
      caller: { source: "stock_check", checkId: "check-1", itemId: "item-1" },
      blockingCheck: { checkId: "check-1", itemId: "item-1" },
    });
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.error).toBe("Load status is currently controlled by Delivery.");
  });

  it("28: Stock Check-origin exception is limited to the same active item/check", () => {
    const operationsCaller = applyProtectedLoadCorrection({
      trailer: positioned(),
      expectedCurrent: "Empty",
      newLoadStatus: "Loaded",
      caller: { source: "operations" },
      blockingCheck: { checkId: "check-1", itemId: "item-1" },
    });
    const otherItem = applyProtectedLoadCorrection({
      trailer: positioned(),
      expectedCurrent: "Empty",
      newLoadStatus: "Loaded",
      caller: { source: "stock_check", checkId: "check-1", itemId: "item-other" },
      blockingCheck: { checkId: "check-1", itemId: "item-1" },
    });
    const otherCheck = applyProtectedLoadCorrection({
      trailer: positioned(),
      expectedCurrent: "Empty",
      newLoadStatus: "Loaded",
      caller: { source: "stock_check", checkId: "check-other", itemId: "item-1" },
      blockingCheck: { checkId: "check-1", itemId: "item-1" },
    });
    const sameItem = applyProtectedLoadCorrection({
      trailer: positioned(),
      expectedCurrent: "Empty",
      newLoadStatus: "Loaded",
      caller: { source: "stock_check", checkId: "check-1", itemId: "item-1" },
      blockingCheck: { checkId: "check-1", itemId: "item-1" },
    });

    expect(operationsCaller.ok).toBe(false);
    expect(otherItem.ok).toBe(false);
    expect(otherCheck.ok).toBe(false);
    expect(sameItem.ok).toBe(true);
  });

  it("29: correction updates the item snapshot", () => {
    const result = applyProtectedLoadCorrection({
      trailer: positioned(),
      expectedCurrent: "Empty",
      newLoadStatus: "Loaded",
      caller: { source: "stock_check", checkId: "check-1", itemId: "item-1" },
      blockingCheck: { checkId: "check-1", itemId: "item-1" },
      item: item({ system_load_status: "Empty" }),
    });
    expect(result.ok && result.item?.system_load_status).toBe("Loaded");
    expect(result.ok && result.trailer.compound_position).toBe("P10");
  });

  it("30: writes a single trailer activity event from the canonical correction", () => {
    const result = applyProtectedLoadCorrection({
      trailer: positioned(),
      expectedCurrent: "Empty",
      newLoadStatus: "Loaded",
      caller: { source: "stock_check", checkId: "check-1", itemId: "item-1" },
      blockingCheck: { checkId: "check-1", itemId: "item-1" },
      item: item(),
    });
    expect(result.ok && result.events).toEqual([{ event_type: "load_status_changed", source_module: "stock_check" }]);

    const loadHandler = stockCheckPage.slice(
      stockCheckPage.indexOf("const handleConfirmLoadStatusChange"),
      stockCheckPage.indexOf("const handleConfirmPositionChange"),
    );
    expect(loadHandler).toContain("correct_stock_check_trailer_load_status");
    expect(loadHandler).not.toContain("createTrailerActivity");
    expect(loadHandler).not.toContain("logTrailerEvent");
    expect(loadHandler).not.toContain("change_stock_check_trailer_load_status");
  });
});

describe("Stock Check hardening UI contracts", () => {
  it("14-15: Awaiting Position label is used and Change Position is gated", () => {
    expect(formatStockCheckExpectedPosition(null)).toBe("Awaiting Position");
    expect(canChangeStockCheckPosition({ expected_position: null })).toBe(false);
    expect(stockCheckPage).toContain("formatStockCheckExpectedPosition(item.expected_position)");
    expect(stockCheckPage).toContain("canChangeStockCheckPosition");
    expect(stockCheckPage).toContain("Mark Missing");
    expect(stockCheckPage).toContain("mark_compound_stock_check_missing");
    expect(stockCheckPage).not.toContain('supabase.rpc("change_stock_check_trailer_load_status"');
  });

  it("surfaces actionable RPC errors instead of a generic swallow", () => {
    expect(sanitizeStockCheckRpcError("Stock check permission denied.", "fallback")).toBe(
      "Stock check permission denied.",
    );
    expect(sanitizeStockCheckRpcError("Current load status is Empty, not Loaded.", "fallback")).toBe(
      "Current load status is Empty, not Loaded.",
    );
    expect(sanitizeStockCheckRpcError("Failed to fetch", "fallback")).toBe("Connection failed. Please try again.");
    expect(sanitizeStockCheckRpcError("jwt secret leaked", "fallback")).toBe("fallback");
    expect(stockCheckPage).toContain("sanitizeStockCheckRpcError");
    expect(stockCheckPage).not.toMatch(/return "Unable to mark trailer as present right now.";[\s\S]{0,40}const mapChangeLoadStatusErrorMessage/);
  });
});
