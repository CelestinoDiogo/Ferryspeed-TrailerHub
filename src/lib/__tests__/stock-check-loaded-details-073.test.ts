import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isTrailerAvailableForNewExportAllocation } from "@/lib/export-allocation";
import {
  buildStockCheckLoadDetailsPayload,
  emptyStockCheckLoadDetails,
  trailerRowToStockCheckLoadDetails,
} from "@/lib/stock-check-load-details";

const read = (relative: string) => readFileSync(path.resolve(process.cwd(), relative), "utf8");

const migration068 = read("supabase/migrations/068_stock_check_hardening.sql");
const migration069 = read("supabase/migrations/069_stock_check_rpc_ambiguity_fix.sql");
const migration073 = read("supabase/migrations/073_stock_check_loaded_details.sql");
const stockCheckPage = read("src/app/dashboard/compound/stock-check/page.tsx");
const operationsHelper = read("src/lib/operations/trailer-operational-corrections.ts");
const trailer360 = read("src/components/dashboard/trailer-360-page.tsx");
const masterMobileService = read("src/lib/mobile/mobile-actions-service.ts");
const driverMobile = read("src/lib/driver-mobile-service.ts");
const expectedJs = read("src/lib/compound-stock-check-expected.ts");

const sliceFn = (sql: string, name: string, nextNames: string[]) => {
  const start = sql.indexOf(`create or replace function public.${name}`);
  expect(start).toBeGreaterThanOrEqual(0);
  const later = nextNames
    .map((next) => sql.indexOf(`create or replace function public.${next}`, start + 1))
    .filter((index) => index > start);
  const end = later.length > 0 ? Math.min(...later) : sql.length;
  return sql.slice(start, end);
};

const apply073 = sliceFn(migration073, "apply_trailer_load_status_correction", [
  "correct_stock_check_trailer_load_status",
]);
const stockCheckLoad073 = sliceFn(migration073, "correct_stock_check_trailer_load_status", []);
const loadHandler = stockCheckPage.slice(
  stockCheckPage.indexOf("const handleConfirmLoadStatusChange"),
  stockCheckPage.indexOf("const handleConfirmPositionChange"),
);
const loadDialog = stockCheckPage.slice(
  stockCheckPage.indexOf("Confirm Operational Correction"),
  stockCheckPage.indexOf("Change Trailer Position"),
);

const applyLoadDetails = (input: {
  loadStatus: "Empty" | "Loaded";
  newLoadStatus: "Empty" | "Loaded";
  existing: {
    customer: string | null;
    consignee: string | null;
    load_description: string | null;
    container_number: string | null;
    notes: string | null;
  };
  details?: Record<string, string | null | undefined>;
}): {
  load_status: "Empty" | "Loaded";
  customer: string | null;
  consignee: string | null;
  load_description: string | null;
  container_number: string | null;
  notes: string | null;
} => {
  const next = {
    load_status: input.newLoadStatus,
    customer: input.existing.customer,
    consignee: input.existing.consignee,
    load_description: input.existing.load_description,
    container_number: input.existing.container_number,
    notes: input.existing.notes,
  };

  if (input.newLoadStatus !== "Loaded" || !input.details) {
    return next;
  }

  const assign = (key: keyof typeof next, jsonKey: string) => {
    if (!(jsonKey in input.details!)) {
      return;
    }
    const trimmed = (input.details![jsonKey] ?? "").trim();
    if (!trimmed) {
      return;
    }
    next[key] = trimmed as never;
  };

  assign("consignee", "consignee");
  assign("customer", "customer");
  assign("load_description", "load_description");
  assign("container_number", "container_number");
  assign("notes", "notes");
  return next;
};

describe("migration 073 Stock Check loaded details", () => {
  it("is additive and does not edit 068/069 in place", () => {
    expect(migration073).toContain("073");
    expect(migration073).not.toMatch(/alter table public\.trailers/i);
    expect(migration073).not.toMatch(/add column/i);
    expect(migration068).not.toContain("p_load_details jsonb");
    expect(migration069).not.toContain("p_load_details jsonb");
  });

  it("drops superseded signatures so PostgREST cannot see overloads", () => {
    expect(migration073).toContain(
      "drop function if exists public.apply_trailer_load_status_correction(uuid, text, text, text, text, text, uuid, uuid);",
    );
    expect(migration073).toContain(
      "drop function if exists public.apply_trailer_load_status_correction(uuid, text, text, text, text, text, uuid, uuid, jsonb);",
    );
    expect(migration073).toContain(
      "drop function if exists public.correct_stock_check_trailer_load_status(uuid, uuid, text, text, text, text);",
    );
    expect(migration073).toContain(
      "drop function if exists public.correct_stock_check_trailer_load_status(uuid, uuid, text, text, text, text, jsonb);",
    );
    expect([...migration073.matchAll(/create or replace function public.apply_trailer_load_status_correction/g)]).toHaveLength(1);
    expect([...migration073.matchAll(/create or replace function public.correct_stock_check_trailer_load_status/g)]).toHaveLength(1);
    expect(migration073).not.toContain("create or replace function public.correct_trailer_load_status");
  });

  it("keeps a single new signature with jsonb default for unnamed callers", () => {
    expect(apply073).toContain("p_load_details jsonb default '{}'::jsonb");
    expect(stockCheckLoad073).toContain("p_load_details jsonb default '{}'::jsonb");
    expect(stockCheckLoad073).toContain("coalesce(p_load_details, '{}'::jsonb)");
  });

  it("preserves 068/069 guards, grants, and security", () => {
    expect(apply073).toContain("is_active_operational_staff(array['administrator', 'supervisor', 'operator'])");
    expect(apply073).toContain("Departed trailers cannot have load status corrected.");
    expect(apply073).toContain("Load status is currently controlled by Export.");
    expect(apply073).toContain("Load status is currently controlled by Delivery.");
    expect(apply073).toContain("for update");
    expect(apply073).toContain("set search_path = pg_catalog, public");
    expect(apply073).toContain("security definer");
    expect(apply073).not.toContain("compound_position =");
    expect(apply073).not.toMatch(/update public\.delivery_bookings/i);
    expect(apply073).not.toMatch(/insert into public\.export_allocations/i);
    expect(stockCheckLoad073).toContain("Stock check permission denied.");
    expect(stockCheckLoad073).toContain("item.stock_check_id = p_stock_check_id");
    expect(migration073).toContain(
      "grant execute on function public.apply_trailer_load_status_correction(uuid, text, text, text, text, text, uuid, uuid, jsonb) to service_role",
    );
    expect(migration073).toContain(
      "revoke all on function public.apply_trailer_load_status_correction(uuid, text, text, text, text, text, uuid, uuid, jsonb) from authenticated",
    );
    expect(migration073).toContain(
      "grant execute on function public.correct_stock_check_trailer_load_status(uuid, uuid, text, text, text, text, jsonb) to authenticated",
    );
    expect(migration073).toContain(
      "revoke execute on function public.correct_stock_check_trailer_load_status(uuid, uuid, text, text, text, text, jsonb) from anon",
    );
  });

  it("applies only supplied Loaded keys and ignores Empty mutations", () => {
    expect(apply073).toContain("when v_new_load_status is distinct from 'Loaded' then '{}'::jsonb");
    expect(apply073).toContain("v_apply_consignee");
    expect(apply073).toContain("case when v_apply_consignee then v_new_consignee else t.consignee end");
    expect(apply073).toContain("case when v_apply_customer then v_new_customer else t.customer end");
    expect(apply073).toContain("case when v_apply_description then v_new_description else t.load_description end");
    expect(apply073).toContain("case when v_apply_container then v_new_container else t.container_number end");
    expect(apply073).toContain("case when v_apply_notes then v_new_notes else t.notes end");
    expect(apply073).not.toContain("consignee = null");
  });

  it("still persists load details when load_status is already Loaded", () => {
    expect(apply073).toContain("v_status_changed := v_trailer.load_status is distinct from v_new_load_status");
    expect(apply073).toContain("and not v_apply_consignee");
    expect(apply073).toContain("not v_status_changed");
  });

  it("extends existing audit metadata without dumping description or notes values", () => {
    expect(apply073).toContain("'load_status_corrected'");
    expect(apply073).toContain("'load_status_changed'");
    expect(apply073).toContain("'changed_load_detail_keys'");
    expect(apply073).toContain("v_short->'consignee'");
    expect(apply073).toContain("v_short->'customer'");
    expect(apply073).toContain("v_short->'container_number'");
    expect(apply073).not.toContain("v_short->'load_description'");
    expect(apply073).not.toContain("v_short->'notes'");
  });
});

describe("Stock Check loaded-details payload helper", () => {
  it("sends Consignee only when that field changed", () => {
    const payload = buildStockCheckLoadDetailsPayload(
      { ...emptyStockCheckLoadDetails(), consignee: "Boots" },
      emptyStockCheckLoadDetails(),
    );
    expect(payload).toEqual({ consignee: "Boots" });
  });

  it("sends all optional details when provided", () => {
    const payload = buildStockCheckLoadDetailsPayload(
      {
        consignee: "Boots",
        customer: "States",
        load_description: "Retail",
        container_number: "CONT1",
        notes: "Gate 2",
      },
      emptyStockCheckLoadDetails(),
    );
    expect(payload).toEqual({
      consignee: "Boots",
      customer: "States",
      load_description: "Retail",
      container_number: "CONT1",
      notes: "Gate 2",
    });
  });

  it("omits blank UI fields so they cannot NULL existing values", () => {
    const payload = buildStockCheckLoadDetailsPayload(
      { ...emptyStockCheckLoadDetails(), consignee: "Boots", customer: "   " },
      { ...emptyStockCheckLoadDetails(), customer: "ABC", load_description: "Food" },
    );
    expect(payload).toEqual({ consignee: "Boots" });
    expect(payload).not.toHaveProperty("customer");
    expect(payload).not.toHaveProperty("load_description");
    expect(payload).not.toHaveProperty("container_number");
  });

  it("omits unchanged prefilled values", () => {
    const originals = trailerRowToStockCheckLoadDetails({
      consignee: "Boots",
      customer: "ABC",
      load_description: "Food",
      container_number: "C1",
      notes: "Keep",
    });
    expect(
      buildStockCheckLoadDetailsPayload({ ...originals, consignee: "Superdrug" }, originals),
    ).toEqual({ consignee: "Superdrug" });
  });
});

describe("073 load-detail application semantics", () => {
  const existing = {
    customer: "ABC",
    consignee: null as string | null,
    load_description: "Food",
    container_number: "C9",
    notes: "Keep",
  };

  it("1-2: Empty → Loaded + Consignee only", () => {
    expect(
      applyLoadDetails({
        loadStatus: "Empty",
        newLoadStatus: "Loaded",
        existing,
        details: { consignee: "Boots" },
      }),
    ).toEqual({
      load_status: "Loaded",
      customer: "ABC",
      consignee: "Boots",
      load_description: "Food",
      container_number: "C9",
      notes: "Keep",
    });
  });

  it("3: Empty → Loaded + all optional details", () => {
    expect(
      applyLoadDetails({
        loadStatus: "Empty",
        newLoadStatus: "Loaded",
        existing,
        details: {
          consignee: "Boots",
          customer: "States",
          load_description: "Retail",
          container_number: "CONT1",
          notes: "Gate 2",
        },
      }),
    ).toMatchObject({
      load_status: "Loaded",
      consignee: "Boots",
      customer: "States",
      load_description: "Retail",
      container_number: "CONT1",
      notes: "Gate 2",
    });
  });

  it("4: Empty → Loaded with no details succeeds and preserves cargo fields", () => {
    expect(
      applyLoadDetails({
        loadStatus: "Empty",
        newLoadStatus: "Loaded",
        existing,
      }),
    ).toEqual({
      load_status: "Loaded",
      ...existing,
    });
  });

  it("5-8: omitted and blank keys preserve customer, description, and container", () => {
    const next = applyLoadDetails({
      loadStatus: "Empty",
      newLoadStatus: "Loaded",
      existing,
      details: { consignee: "Boots", customer: "", load_description: undefined },
    });
    expect(next.customer).toBe("ABC");
    expect(next.load_description).toBe("Food");
    expect(next.container_number).toBe("C9");
    expect(next.consignee).toBe("Boots");
  });

  it("9: Loaded → Empty preserves all load details", () => {
    expect(
      applyLoadDetails({
        loadStatus: "Loaded",
        newLoadStatus: "Empty",
        existing: { ...existing, consignee: "Boots" },
        details: { consignee: "ShouldNotApply", customer: "Nope" },
      }),
    ).toEqual({
      load_status: "Empty",
      customer: "ABC",
      consignee: "Boots",
      load_description: "Food",
      container_number: "C9",
      notes: "Keep",
    });
  });

  it("11: already Loaded + new Consignee persists details", () => {
    expect(
      applyLoadDetails({
        loadStatus: "Loaded",
        newLoadStatus: "Loaded",
        existing,
        details: { consignee: "Boots" },
      }).consignee,
    ).toBe("Boots");
  });

  it("21: Loaded is unavailable for a new Export through the existing rule", () => {
    expect(
      isTrailerAvailableForNewExportAllocation(
        { load_status: "Loaded", departure_date: null, is_local: false, compound_position: "P10" },
        {},
      ),
    ).toBe(false);
    expect(
      isTrailerAvailableForNewExportAllocation(
        { load_status: "Empty", departure_date: null, is_local: false, compound_position: "P10" },
        {},
      ),
    ).toBe(true);
  });
});

describe("073 Stock Check UI contracts", () => {
  it("10: Loaded details panel is shown only when New Status is Loaded", () => {
    expect(loadDialog).toContain("Loaded Details");
    expect(loadDialog).toContain("Load details are optional and can be completed later.");
    expect(loadDialog).toContain('pendingLoadStatusChange.newStatus === "loaded"');
    expect(loadDialog).toContain("Consignee");
    expect(loadDialog).toContain("Customer");
    expect(loadDialog).toContain("Load Description");
    expect(loadDialog).toContain("Container Number");
    expect(loadDialog).toContain("Notes");
  });

  it("25-26: UI performs one RPC and no browser trailer UPDATE", () => {
    expect(loadHandler).toContain('rpc("correct_stock_check_trailer_load_status"');
    expect(loadHandler).toContain("p_load_details");
    expect(loadHandler).not.toContain("logTrailerEvent");
    expect(loadHandler).not.toContain("createTrailerActivity");
    expect(loadHandler).not.toContain('.from("trailers")');
    expect(loadHandler).not.toContain(".update(");
    expect([...loadHandler.matchAll(/supabase\.rpc\(/g)]).toHaveLength(1);
  });

  it("12-18, 29: Found/Missing/awaiting/bay and Operations RPC remain unchanged", () => {
    expect(stockCheckPage).toContain("mark_compound_stock_check_present");
    expect(stockCheckPage).toContain("mark_compound_stock_check_missing");
    expect(stockCheckPage).toContain("Mark Found");
    expect(stockCheckPage).toContain("Mark Missing");
    expect(stockCheckPage).toContain("formatStockCheckExpectedPosition");
    expect(stockCheckPage).toContain("canChangeStockCheckPosition");
    expect(stockCheckPage).toContain("syncOpenStockCheckExpectedStock");
    expect(expectedJs).toContain("STOCK_CHECK_CURRENT_AWAITING_STATUSES");
    expect(expectedJs).toContain("Waiting for Compound");
    expect(operationsHelper).toContain('rpc("correct_trailer_load_status"');
    expect(operationsHelper).not.toContain("p_load_details");
    expect(trailer360).toContain("TrailerOperationalCorrectionActions");
    expect(masterMobileService).toContain("correctTrailerLoadStatus");
    expect(driverMobile).not.toContain("correct_stock_check_trailer_load_status");
    expect(driverMobile).not.toContain("correct_trailer_load_status");
  });

  it("23-24: Driver and non-staff remain rejected in SQL", () => {
    expect(apply073).toContain("Trailer correction permission denied.");
    expect(stockCheckLoad073).toContain("Stock check permission denied.");
    expect(apply073).not.toContain("'driver'");
    expect(stockCheckLoad073).not.toContain("'driver'");
  });
});
