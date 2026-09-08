import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(path.resolve(process.cwd(), "src/app/dashboard/vessel-operations/page.tsx"), "utf8");

describe("vessel operations list filter contract", () => {
  it("pages vessel_operation_trailers instead of stopping at the silent 1000-row limit", () => {
    expect(source).toContain("fetchAllVesselPagedRows");
    expect(source).toContain("buildVesselOperationListItems");
    expect(source).toContain(".range(from, to)");
    expect(source).not.toContain(".limit(1000)");
  });

  it("uses the shared local-date helper for both Today and Tomorrow", () => {
    expect(source).toContain("isVesselOperationScheduledOnLocalDate(item, todayKey)");
    expect(source).toContain("isVesselOperationScheduledOnLocalDate(item, tomorrowKey)");
    expect(source).not.toContain("return expectedKey === tomorrowKey;");
  });

  it("excludes cancelled operations from Upcoming as well as Today and Tomorrow", () => {
    expect(source).toContain('item.status !== "completed" && item.status !== "cancelled"');
  });
});
