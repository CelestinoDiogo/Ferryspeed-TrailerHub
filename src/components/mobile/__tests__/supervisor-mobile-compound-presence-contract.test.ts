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
    expect(desktopCompoundSource).toContain("isTrailerEligibleForCompoundViews");
    expect(desktopDashboardSource).toContain("isTrailerPresentInCompoundInventory");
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
  });
});
