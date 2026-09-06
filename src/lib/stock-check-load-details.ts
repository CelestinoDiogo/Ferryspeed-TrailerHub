export const STOCK_CHECK_LOAD_DETAIL_KEYS = [
  "consignee",
  "customer",
  "load_description",
  "container_number",
  "notes",
] as const;

export type StockCheckLoadDetailKey = (typeof STOCK_CHECK_LOAD_DETAIL_KEYS)[number];

export type StockCheckLoadDetailsForm = Record<StockCheckLoadDetailKey, string>;

export const emptyStockCheckLoadDetails = (): StockCheckLoadDetailsForm => ({
  consignee: "",
  customer: "",
  load_description: "",
  container_number: "",
  notes: "",
});

export const trailerRowToStockCheckLoadDetails = (row?: {
  consignee?: string | null;
  customer?: string | null;
  load_description?: string | null;
  container_number?: string | null;
  notes?: string | null;
} | null): StockCheckLoadDetailsForm => ({
  consignee: row?.consignee?.trim() ?? "",
  customer: row?.customer?.trim() ?? "",
  load_description: row?.load_description?.trim() ?? "",
  container_number: row?.container_number?.trim() ?? "",
  notes: row?.notes?.trim() ?? "",
});

export const buildStockCheckLoadDetailsPayload = (
  values: StockCheckLoadDetailsForm,
  originals: StockCheckLoadDetailsForm = emptyStockCheckLoadDetails(),
): Partial<Record<StockCheckLoadDetailKey, string>> => {
  const payload: Partial<Record<StockCheckLoadDetailKey, string>> = {};

  for (const key of STOCK_CHECK_LOAD_DETAIL_KEYS) {
    const next = values[key].trim();
    if (!next) {
      continue;
    }

    if (next === originals[key].trim()) {
      continue;
    }

    payload[key] = next;
  }

  return payload;
};
