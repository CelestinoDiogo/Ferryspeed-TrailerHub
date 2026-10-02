import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { COMPOUND_CAPACITY, COMPOUND_POSITIONS } from "@/lib/compound-capacity";
import { isCanonicalStockCheckExpectedTrailer } from "@/lib/compound-stock-check-expected";
import { normalizeCompoundPosition } from "@/lib/compound-yard";
import {
  getFirstAssignableCompoundPosition,
  isTrailerPresentInCompoundInventory,
} from "@/lib/export-allocation";
import { hasValidCompoundBay } from "@/lib/operations/trailer-current-state";
import { getFirstAvailableCompoundPosition } from "@/lib/vessel-operations";

const read = (relativePath: string) => readFileSync(path.resolve(process.cwd(), relativePath), "utf8");

const presentTrailer = (position: string) => ({
  id: `trailer-${position}`,
  trailer_number: "PRO810",
  departure_date: null,
  is_local: false,
  compound_position: position,
  load_status: "Empty",
  operational_status: "In Compound",
});

describe("compound capacity P01-P80", () => {
  it("accepts physical Compound bays P01 through P80 and rejects P81", () => {
    expect(hasValidCompoundBay("P01")).toBe(true);
    expect(hasValidCompoundBay("P50")).toBe(true);
    expect(hasValidCompoundBay("P51")).toBe(true);
    expect(hasValidCompoundBay("P80")).toBe(true);
    expect(hasValidCompoundBay("P81")).toBe(false);
    expect(normalizeCompoundPosition("P01")).toBe("P01");
    expect(normalizeCompoundPosition("P50")).toBe("P50");
    expect(normalizeCompoundPosition("p51")).toBe("P51");
    expect(normalizeCompoundPosition("P80")).toBe("P80");
    expect(normalizeCompoundPosition("P81")).toBeNull();
  });

  it("generates exactly P01 through P80 in allocation order", () => {
    expect(COMPOUND_CAPACITY).toBe(80);
    expect(COMPOUND_POSITIONS).toHaveLength(80);
    expect(COMPOUND_POSITIONS[0]).toBe("P01");
    expect(COMPOUND_POSITIONS[49]).toBe("P50");
    expect(COMPOUND_POSITIONS[50]).toBe("P51");
    expect(COMPOUND_POSITIONS.at(-1)).toBe("P80");
    expect(new Set(COMPOUND_POSITIONS).size).toBe(80);
  });

  it("auto-assigns P51 only after P01-P50 are occupied", () => {
    const occupied = new Set(COMPOUND_POSITIONS.slice(0, 50));
    expect(getFirstAvailableCompoundPosition(occupied)).toBe("P51");
    expect(getFirstAvailableCompoundPosition(new Set())).toBe("P01");

    const occupants = COMPOUND_POSITIONS.slice(0, 50).map((position) => presentTrailer(position));
    expect(getFirstAssignableCompoundPosition(occupants)).toBe("P51");
    expect(getFirstAssignableCompoundPosition([])).toBe("P01");
  });

  it("treats P80 as canonically present and still excludes an off-compound delivery", () => {
    expect(isTrailerPresentInCompoundInventory(presentTrailer("P80"), null, null)).toBe(true);
    expect(isTrailerPresentInCompoundInventory(presentTrailer("P01"), null, null)).toBe(true);
    expect(isTrailerPresentInCompoundInventory(presentTrailer("P80"), null, "delivered")).toBe(false);
    expect(isTrailerPresentInCompoundInventory(presentTrailer("P81"), null, null)).toBe(false);
    expect(isCanonicalStockCheckExpectedTrailer(presentTrailer("P51"))).toBe(true);
    expect(isCanonicalStockCheckExpectedTrailer(presentTrailer("P80"))).toBe(true);
    expect(isCanonicalStockCheckExpectedTrailer(presentTrailer("P80"), null, "on_delivery")).toBe(false);
  });

  it("uses 80 as the occupancy denominator", () => {
    expect(Math.round((40 / COMPOUND_CAPACITY) * 100)).toBe(50);
    expect(Math.round((80 / COMPOUND_CAPACITY) * 100)).toBe(100);

    const dashboard = read("src/components/dashboard/trailer-dashboard.tsx");
    const operationsCentre = read("src/app/dashboard/operations-centre/page.tsx");
    const executive = read("src/lib/reports/executive-dashboard-report.ts");
    const alerts = read("src/lib/operational-alerts.ts");
    for (const source of [dashboard, operationsCentre, executive, alerts]) {
      expect(source).toContain("COMPOUND_CAPACITY");
      expect(source).not.toContain("/ 50");
    }
  });

  it("lets full-load and bulk reception share the extended allocator", () => {
    const reception = read("src/app/dashboard/vessel-operations/[id]/hooks/use-vessel-reception.ts");
    expect(reception).toContain("const prepared = await prepareVesselReceptionWrite");
    expect(reception).toContain("confirm_vessel_trailer_full_load_for_customer");
    expect(reception).toContain("p_compound_position: prepared.confirmedPosition");
    expect(reception).toContain("await confirmVesselTrailerReception");
    expect(reception).toContain("getFirstAvailableCompoundPosition");
    expect(getFirstAvailableCompoundPosition(new Set(COMPOUND_POSITIONS.slice(0, 79)))).toBe("P80");
  });

  it("widens canonical and assignable bays to P80 without replacing the generic normalizer", () => {
    const migration = read("supabase/migrations/079_compound_capacity_80.sql");
    const lowered = migration.toLowerCase();
    const physicalBay = "^P(0[1-9]|[1-7][0-9]|80)$";
    const legacyBay = "^P(0[1-9]|[1-4][0-9]|50)$";

    expect(lowered).not.toContain("create or replace function public.normalize_compound_position");
    expect(lowered).not.toMatch(/reindex\s+index/);
    expect(migration.match(/create or replace function public\.is_canonical_compound_physical_presence/g)).toHaveLength(1);
    expect(migration.match(/create or replace function public\.is_compound_position_assignable/g)).toHaveLength(1);
    expect(migration.match(/\^P\(0\[1-9\]\|\[1-7\]\[0-9\]\|80\)\$/g)).toHaveLength(2);
    expect(migration).not.toContain(legacyBay);

    const canonical = migration.slice(
      migration.indexOf("create or replace function public.is_canonical_compound_physical_presence"),
      migration.indexOf("create or replace function public.is_compound_position_assignable"),
    );
    const assignable = migration.slice(
      migration.indexOf("create or replace function public.is_compound_position_assignable"),
      migration.indexOf("create or replace function public.undo_export_allocation_delivered_empty"),
    );
    expect(canonical).toContain(physicalBay);
    expect(assignable).toContain(physicalBay);
    expect(canonical).toContain("p_departure_date is null");
    expect(canonical).toContain("coalesce(p_is_local, false) = false");
    expect(assignable).toContain("public.is_compound_position_held_by_unique_index(p_position, p_exclude_trailer_id)");

    expect(lowered).toContain("physical_capacity = 80");
    expect(lowered).toContain("warning_level = 72");
    expect(lowered).toContain("critical_level = 77");
    expect(lowered).toContain("where id = 1");
    expect(lowered).not.toContain("compound_name");
    expect(lowered).toContain("found % row(s).");
    expect(lowered).not.toContain("automatic_assignment");
    expect(lowered).not.toContain("get_first_available_compound_position");
    expect(migration).toContain("generate_series(1, 80)");
    expect(migration).not.toContain("generate_series(1, 50)");
    expect(migration.match(/generate_series\(1, 80\)/g)).toHaveLength(1);
    expect(lowered).toContain("begin;");
    expect(lowered).toContain("commit;");
    expect(lowered).toContain("where id = v_allocation.trailer_id");
    expect(lowered).not.toContain("backfill");

    const undoStart = "create or replace function public.undo_export_allocation_delivered_empty";
    const undoBody = (sql: string) => {
      const start = sql.indexOf(undoStart);
      const end = sql.indexOf("$$;", start);
      return sql.slice(start, end);
    };
    const historicalUndo = read("supabase/migrations/019_export_allocation_compound_transition_rpcs.sql");
    expect(undoBody(migration).replace("generate_series(1, 80)", "generate_series(1, 50)")).toBe(undoBody(historicalUndo));

    const historical = read("supabase/migrations/065_delivery_canonical_compound_presence.sql");
    expect(historical).toContain(legacyBay);
    const historical067 = read("supabase/migrations/067_waiting_compound_canonical_alignment.sql");
    expect(historical067).toContain(legacyBay);
    expect(historicalUndo).toContain("generate_series(1, 50)");
  });
});
