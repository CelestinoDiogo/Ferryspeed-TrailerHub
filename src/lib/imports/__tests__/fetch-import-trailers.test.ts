import { describe, expect, it } from "vitest";
import {
  fetchAllImportPagedRows,
  fetchImportTrailerCandidates,
  IMPORT_TRAILER_CANDIDATE_SELECT,
  IMPORT_TRAILER_PAGE_SIZE,
} from "@/lib/imports/fetch-import-trailers";

describe("import trailer candidate paging", () => {
  it("retrieves candidates beyond the first Supabase page", async () => {
    const first = Array.from({ length: IMPORT_TRAILER_PAGE_SIZE }, (_, index) => ({ id: `row-${index}` }));
    const second = [
      { id: "historical-1" },
      { id: "current-late" },
    ];

    const rows = await fetchAllImportPagedRows(async (from) => ({
      data: from === 0 ? first : second,
      error: null,
    }));

    expect(rows).toHaveLength(IMPORT_TRAILER_PAGE_SIZE + 2);
    expect(rows.at(-1)).toEqual({ id: "current-late" });
  });

  it("keeps historical departed rows instead of filtering to current-only", async () => {
    const ranges: Array<[number, number]> = [];
    const supabase = {
      from(table: string) {
        expect(table).toBe("trailers");
        return {
          select(columns: string) {
            expect(columns).toBe(IMPORT_TRAILER_CANDIDATE_SELECT);
            return this;
          },
          order(column: string, options: { ascending: boolean }) {
            expect(column).toBe("id");
            expect(options.ascending).toBe(true);
            return this;
          },
          range(from: number, to: number) {
            ranges.push([from, to]);
            return Promise.resolve({
              data: [
                { id: "current", departure_date: null, operational_status: "In Compound" },
                { id: "historical", departure_date: "2026-07-01", operational_status: "Departed" },
              ],
              error: null,
            });
          },
        };
      },
    };

    const rows = await fetchImportTrailerCandidates(supabase as never);

    expect(ranges).toEqual([[0, IMPORT_TRAILER_PAGE_SIZE - 1]]);
    expect(rows).toHaveLength(2);
    expect(rows.some((row) => row.departure_date === "2026-07-01")).toBe(true);
    expect(rows.some((row) => row.departure_date == null)).toBe(true);
  });
});
