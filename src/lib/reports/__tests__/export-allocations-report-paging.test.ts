import { describe, expect, it } from "vitest";
import { IMPORT_TRAILER_PAGE_SIZE } from "@/lib/imports/fetch-import-trailers";
import { loadExportAllocationsForReport } from "@/lib/reports/report-data";

describe("export allocation report paging", () => {
  it("pages beyond the oldest 1000 allocations so newly created rows remain visible", async () => {
    const ranges: Array<[number, number]> = [];
    const oldest = Array.from({ length: IMPORT_TRAILER_PAGE_SIZE }, (_, index) => ({
      id: `old-${index}`,
      collection_date: "2024-01-01",
      customer: "Historical",
    }));
    const newest = [
      { id: "created-today", collection_date: "2026-09-11", customer: "Imported Today" },
      { id: "created-future", collection_date: "2026-09-20", customer: "Imported Future" },
    ];

    const supabase = {
      from(table: string) {
        expect(table).toBe("export_allocations");
        return {
          select() {
            return this;
          },
          order() {
            return this;
          },
          range(from: number, to: number) {
            ranges.push([from, to]);
            return Promise.resolve({
              data: from === 0 ? oldest : newest,
              error: null,
            });
          },
        };
      },
    };

    const rows = await loadExportAllocationsForReport(supabase as never);

    expect(ranges).toEqual([
      [0, IMPORT_TRAILER_PAGE_SIZE - 1],
      [IMPORT_TRAILER_PAGE_SIZE, IMPORT_TRAILER_PAGE_SIZE * 2 - 1],
    ]);
    expect(rows).toHaveLength(IMPORT_TRAILER_PAGE_SIZE + 2);
    expect(rows.at(-1)).toMatchObject({ id: "created-future" });
    expect(rows.some((row) => row.id === "created-today")).toBe(true);
  });
});
