export const PLANNING_FULL_LOAD_CUSTOMER_REQUIRED = "Customer is required for Full Load for Customer.";
export const PLANNING_FULL_LOAD_LOCAL_BLOCK = "Full Load for Customer cannot be received as a Local Trailer.";
export const PLANNING_FULL_LOAD_LOCKED = "Full Load for Customer cannot be changed after reception.";
export const BULK_RECEPTION_FULL_LOAD_REASON = "Full Load for Customer requires individual Confirm Reception.";

export function readPlanningFullLoad(row: { full_load_for_customer?: boolean | null } | null | undefined) {
  return row?.full_load_for_customer === true;
}

export function isPlannedFullLoadForCustomer(trailer: { full_load_for_customer?: boolean | null } | null | undefined) {
  return readPlanningFullLoad(trailer);
}

export function isPlanningFullLoadLocked(arrivalRecordId?: string | null) {
  return Boolean(arrivalRecordId);
}

export function isPersistedLocalFullLoad(input: {
  full_load_for_customer: boolean;
  trailer_source: string;
  persistedFullLoad?: boolean;
  persistedTrailerSource?: string | null;
}) {
  return input.full_load_for_customer
    && input.trailer_source === "local"
    && input.persistedFullLoad === true
    && input.persistedTrailerSource === "local";
}

export function getPlanningFullLoadBlock(input: {
  full_load_for_customer: boolean;
  customer: string;
  trailer_source: string;
  persistedFullLoad?: boolean;
  persistedTrailerSource?: string | null;
}) {
  if (!input.full_load_for_customer) {
    return null;
  }

  if (!input.customer.trim()) {
    return PLANNING_FULL_LOAD_CUSTOMER_REQUIRED;
  }

  if (input.trailer_source === "local" && !isPersistedLocalFullLoad(input)) {
    return PLANNING_FULL_LOAD_LOCAL_BLOCK;
  }

  return null;
}

export function planningFullLoadColumnWrite(input: {
  fullLoadForCustomer: boolean;
  arrivalRecordId?: string | null;
}): { full_load_for_customer: boolean } | Record<string, never> {
  if (isPlanningFullLoadLocked(input.arrivalRecordId)) {
    return {};
  }

  return { full_load_for_customer: input.fullLoadForCustomer === true };
}

export function setPlanningFullLoad<T extends { full_load_for_customer: boolean }>(draft: T, checked: boolean): T {
  return { ...draft, full_load_for_customer: checked };
}
