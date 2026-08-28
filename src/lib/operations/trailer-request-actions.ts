import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import type { TrailerRequestCreateInput, TrailerRequestLine } from "@/lib/trailer-requests";
import { explodeTrailerRequestQuantity, validateTrailerRequestCreateInput } from "@/lib/trailer-requests";

type RouteSupabase = SupabaseClient<Database>;

const firstRpcRow = <T,>(data: T[] | T | null): T | null => {
  if (Array.isArray(data)) {
    return data[0] ?? null;
  }

  return data ?? null;
};

const asRequestLines = (data: TrailerRequestLine[] | TrailerRequestLine | null): TrailerRequestLine[] => {
  if (Array.isArray(data)) {
    return data;
  }

  return data ? [data] : [];
};

export type AllocateTrailerRequestResult = {
  requestLineId: string;
  exportAllocationId: string;
  trailerId: string;
  trailerNumber: string | null;
  requestStatus: string;
};

export type UnassignTrailerRequestResult = {
  requestLineId: string;
  requestStatus: string;
  cancelledAllocationId: string;
};

export type CancelTrailerRequestResult = {
  requestLineId: string;
  requestStatus: string;
};

export async function createTrailerRequestLines(input: {
  supabase: RouteSupabase;
  payload: TrailerRequestCreateInput;
  createdBy: string;
}): Promise<TrailerRequestLine[]> {
  const validationError = validateTrailerRequestCreateInput(input.payload);
  if (validationError) {
    throw new Error(validationError);
  }

  const quantity = explodeTrailerRequestQuantity(input.payload.quantity);
  const { data, error } = await input.supabase.rpc("create_trailer_request_lines", {
    p_customer: input.payload.customer.trim(),
    p_week_commencing: input.payload.weekCommencing,
    p_collection_date: input.payload.collectionDate,
    p_collection_address: input.payload.collectionAddress.trim(),
    p_load_type: input.payload.loadType.trim(),
    p_requested_trailer_type: input.payload.requestedTrailerType.trim(),
    p_priority: input.payload.priority,
    p_quantity: quantity,
    p_booking_reference: input.payload.bookingReference?.trim() || null,
    p_expected_return_at: input.payload.expectedReturnAt || null,
    p_notes: input.payload.notes?.trim() || null,
    p_created_by: input.createdBy,
  });

  if (error) {
    throw new Error(error.message || "Unable to create trailer requests.");
  }

  const lines = asRequestLines(data as TrailerRequestLine[] | TrailerRequestLine | null);
  if (lines.length !== quantity) {
    throw new Error("Trailer request quantity was not created atomically.");
  }

  return lines;
}

export async function allocateTrailerRequestLine(input: {
  supabase: RouteSupabase;
  requestLineId: string;
  trailerId: string;
  performedBy: string;
}): Promise<AllocateTrailerRequestResult> {
  const { data, error } = await input.supabase.rpc("allocate_trailer_request_line", {
    p_request_line_id: input.requestLineId,
    p_trailer_id: input.trailerId,
    p_performed_by: input.performedBy,
  });

  if (error) {
    throw new Error(error.message || "Unable to allocate trailer request.");
  }

  const row = firstRpcRow(data);
  if (!row?.export_allocation_id || !row.request_line_id) {
    throw new Error("Trailer request allocation did not return a result.");
  }

  return {
    requestLineId: row.request_line_id,
    exportAllocationId: row.export_allocation_id,
    trailerId: row.trailer_id,
    trailerNumber: row.trailer_number,
    requestStatus: row.request_status,
  };
}

export async function unassignTrailerRequestLine(input: {
  supabase: RouteSupabase;
  requestLineId: string;
  performedBy: string;
}): Promise<UnassignTrailerRequestResult> {
  const { data, error } = await input.supabase.rpc("unassign_trailer_request_line", {
    p_request_line_id: input.requestLineId,
    p_performed_by: input.performedBy,
  });

  if (error) {
    throw new Error(error.message || "Unable to unassign trailer request.");
  }

  const row = firstRpcRow(data);
  if (!row?.request_line_id) {
    throw new Error("Trailer request unassign did not return a result.");
  }

  return {
    requestLineId: row.request_line_id,
    requestStatus: row.request_status,
    cancelledAllocationId: row.cancelled_allocation_id,
  };
}

export async function cancelTrailerRequestLine(input: {
  supabase: RouteSupabase;
  requestLineId: string;
  performedBy: string;
}): Promise<CancelTrailerRequestResult> {
  const { data, error } = await input.supabase.rpc("cancel_trailer_request_line", {
    p_request_line_id: input.requestLineId,
    p_performed_by: input.performedBy,
  });

  if (error) {
    throw new Error(error.message || "Unable to cancel trailer request.");
  }

  const row = firstRpcRow(data);
  if (!row?.request_line_id) {
    throw new Error("Trailer request cancel did not return a result.");
  }

  return {
    requestLineId: row.request_line_id,
    requestStatus: row.request_status,
  };
}
