import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const reportSource = readFileSync(path.resolve(process.cwd(), "src/components/reports/direct-trailers-report.tsx"), "utf8");
const pageSource = readFileSync(path.resolve(process.cwd(), "src/app/dashboard/reports/page.tsx"), "utf8");
const sidebarSource = readFileSync(path.resolve(process.cwd(), "src/components/layout/sidebar.tsx"), "utf8");

describe("direct trailers report navigation and print", () => {
  it("prints the filtered report and exports csv from those rows", () => {
    expect(reportSource).toContain('import { PrintButton } from "@/components/print/print-button"');
    expect(reportSource).toContain("PrintReportLayout");
    expect(reportSource).toContain("PrintHeader");
    expect(reportSource).toContain("PrintFilters");
    expect(reportSource).toContain("PrintSummary");
    expect(reportSource).toContain("<PrintTable");
    expect(reportSource).toContain("rows={filtered}");
    expect(reportSource).toContain("totalRecords={filtered.length}");
    expect(reportSource).toContain("buildDirectTrailerCsv(filtered)");
    expect(reportSource).toContain('className="screen-only');
    expect(reportSource).toContain('className="print-only"');
  });

  it("exposes the report from the hub and the reports sidebar", () => {
    expect(pageSource).toContain('title: "Direct Trailers / Full Loads"');
    expect(pageSource).toContain('href: "/dashboard/reports/direct-trailers"');
    expect(sidebarSource).toContain('label: "Direct Trailers / Full Loads"');
    expect(sidebarSource).toContain('href: "/dashboard/reports/direct-trailers"');
  });
});
