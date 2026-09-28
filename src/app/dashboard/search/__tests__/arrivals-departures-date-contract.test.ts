import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const searchSource = readFileSync(path.resolve(process.cwd(), "src/app/dashboard/search/page.tsx"), "utf8");
const dashboardSource = readFileSync(path.resolve(process.cwd(), "src/components/dashboard/trailer-dashboard.tsx"), "utf8");

describe("today arrivals and departures local date contract", () => {
  it("uses the same local operational date helper on dashboard and search", () => {
    expect(dashboardSource).toContain("toOperationalLocalDateKey(item.arrival_date)");
    expect(dashboardSource).toContain("toOperationalLocalDateKey(item.departure_date)");
    expect(searchSource).toContain("toOperationalLocalDateKey(item.arrival_date)");
    expect(searchSource).toContain("toOperationalLocalDateKey(item.departure_date)");
    expect(searchSource).toContain("getLocalDateInputValue()");
    expect(searchSource).toContain("fetchAllPagedRows");
    expect(searchSource).not.toContain("getDateKey(new Date().toISOString())");
    expect(searchSource).not.toContain(".limit(SEARCH_RESULTS_LIMIT)\n              .order(\"arrival_date\"");
  });
});
