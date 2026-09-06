import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

type ImportSupabase = SupabaseClient<Database>;

type PageResult<T> = { data: T[] | null; error: { message: string } | null };

export const IMPORT_TRAILER_PAGE_SIZE = 1000;

export const IMPORT_TRAILER_CANDIDATE_SELECT =
  "id, trailer_number, customer, consignee, compound_position, arrival_date, departure_date, departure_time, operational_status, is_local, load_status";

export async function fetchAllImportPagedRows<T>(
  loadPage: (from: number, to: number) => PromiseLike<PageResult<T>>,
  pageSize = IMPORT_TRAILER_PAGE_SIZE,
): Promise<T[]> {
  const rows: T[] = [];
  let from = 0;

  for (;;) {
    const { data, error } = await loadPage(from, from + pageSize - 1);
    if (error) {
      throw new Error(error.message);
    }

    const chunk = data ?? [];
    rows.push(...chunk);
    if (chunk.length < pageSize) {
      break;
    }

    from += pageSize;
  }

  return rows;
}

export async function fetchImportTrailerCandidates(supabase: ImportSupabase) {
  return fetchAllImportPagedRows((from, to) =>
    supabase
      .from("trailers")
      .select(IMPORT_TRAILER_CANDIDATE_SELECT)
      .order("id", { ascending: true })
      .range(from, to),
  );
}
