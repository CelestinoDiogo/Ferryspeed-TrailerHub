import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isTrailerPresentInCompoundInventory } from "@/lib/export-allocation";

const mobileSource = readFileSync(
  path.resolve(process.cwd(), "src/components/mobile/supervisor-mobile-dashboard.tsx"),
  "utf8",
);
const desktopCompoundSource = readFileSync(
  path.resolve(process.cwd(), "src/app/dashboard/compound/page.tsx"),
  "utf8",
);
const desktopDashboardSource = readFileSync(
  path.resolve(process.cwd(), "src/components/dashboard/trailer-dashboard.tsx"),
  "utf8",
);

describe("Master Mobile Compound presence contract", () => {
  it("uses the shared canonical presence helper for count and list", () => {
    expect(mobileSource).toContain("isTrailerPresentInCompoundInventory");
    expect(mobileSource).toContain("buildActiveExportStatusByTrailerId");
    expect(mobileSource).not.toContain('row.is_local !== true && (row.compound_position ?? "").trim().length > 0');
    expect(mobileSource).toContain("buildActiveDeliveryStatusByTrailerId");
    expect(mobileSource).toContain("row.activeDeliveryStatus");
    expect(desktopCompoundSource).toContain("buildActiveDeliveryStatusByTrailerId");
    expect(desktopDashboardSource).toContain("buildActiveDeliveryStatusByTrailerId");
  });

  it("uses the same Loaded visual helper as desktop Compound", () => {
    expect(mobileSource).toContain("shouldApplyCompoundLoadedHighlight");
    expect(mobileSource).toContain("COMPOUND_LOADED_BADGE_LABEL");
    expect(desktopCompoundSource).toContain("shouldApplyCompoundLoadedHighlight");
    expect(desktopCompoundSource).toContain("COMPOUND_LOADED_BADGE_LABEL");
    expect(mobileSource).toContain("@/lib/compound-loaded-visual");
    expect(desktopCompoundSource).toContain("@/lib/compound-loaded-visual");
  });

  it("matches Desktop Compound: leftover Delivered Empty bays are absent, completed-with-bay remains present", () => {
    const present = {
      id: "present",
      compound_position: "P01",
      departure_date: null,
      is_local: false,
    };

    expect(isTrailerPresentInCompoundInventory(present, "delivered_empty")).toBe(false);
    expect(isTrailerPresentInCompoundInventory(present, "completed")).toBe(true);
    expect(isTrailerPresentInCompoundInventory(present, "allocated")).toBe(true);
    expect(isTrailerPresentInCompoundInventory(present, null, "delivered")).toBe(false);
    expect(isTrailerPresentInCompoundInventory(present, null, "on_delivery")).toBe(false);
    expect(isTrailerPresentInCompoundInventory(present, null, "waiting_collection")).toBe(false);
  });
});
