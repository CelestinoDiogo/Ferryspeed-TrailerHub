import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { UNASSIGNED_EXPORT_TRAILER_LABEL } from "@/lib/export-allocation";
import { createTrailerActivity } from "@/lib/trailer-activity";
import {
  TRAILER_ACTIVE_EXPORT_ALLOCATION_CODE,
  TRAILER_ACTIVE_EXPORT_ALLOCATION_MESSAGE,
  TRAILER_RESERVED_FOR_DELIVERY_CODE,
  TRAILER_RESERVED_FOR_DELIVERY_MESSAGE,
  TrailerJobConflictError,
} from "@/lib/trailer-job-eligibility";

type RouteSupabase = SupabaseClient<Database>;

export const TRAILER_NO_LONGER_AVAILABLE_FOR_EXPORT_MESSAGE =
  "Trailer is no longer available for Export allocation.";

export type CreateExportAllocationRpcInput = {
  trailerId: string;
  customer: string;
  collectionDate: string;
  collectionAddress?: string | null;
  haulier?: string | null;
  bookingReference?: string | null;
  loadType?: string | null;
  expectedReturnAt?: string | null;
  priority?: string | null;
  escortNeeded?: boolean | null;
  notes?: string | null;
  performedBy?: string | null;
};

export type CreateExportAllocationResult = {
  allocationId: string;
  trailerId: string;
  trailerNumber: string | null;
  status: string;
};

export type CreateExportAllocationRequest = {
  source: "existing" | "outsourced";
  trailerId?: string | null;
  trailerNumber?: string | null;
  externalCompany?: string | null;
  customer: string;
  collectionAddress?: string | null;
  haulier?: string | null;
  bookingReference?: string | null;
  loadType?: string | null;
  collectionDate: string;
  expectedReturnAt?: string | null;
  priority: "low" | "normal" | "high" | "urgent";
  escortNeeded?: boolean | null;
  notes?: string | null;
};

const firstRow = <T,>(data: T[] | T | null | undefined): T | null => {
  if (Array.isArray(data)) {
    return data[0] ?? null;
  }

  return data ?? null;
};

const normalizeTrailerNumber = (value?: string | null) =>
  (value ?? "").trim().replace(/\s+/g, " ").toUpperCase();

export function mapCreateExportAllocationRpcError(message?: string | null): Error {
  const raw = (message ?? "").trim();
  const normalized = raw.toLowerCase();

  if (!raw) {
    return new Error(TRAILER_NO_LONGER_AVAILABLE_FOR_EXPORT_MESSAGE);
  }

  if (normalized.includes("reserved for delivery") || normalized.includes("active delivery booking")) {
    return new TrailerJobConflictError(TRAILER_RESERVED_FOR_DELIVERY_CODE, TRAILER_RESERVED_FOR_DELIVERY_MESSAGE);
  }

  if (normalized.includes("already has an active export") || normalized.includes("already allocated to export")) {
    return new TrailerJobConflictError(TRAILER_ACTIVE_EXPORT_ALLOCATION_CODE, TRAILER_ACTIVE_EXPORT_ALLOCATION_MESSAGE);
  }

  return new Error(raw);
}

export async function createExportAllocationViaRpc(
  supabase: RouteSupabase,
  input: CreateExportAllocationRpcInput,
): Promise<CreateExportAllocationResult> {
  const { data, error } = await supabase.rpc("create_export_allocation", {
    p_trailer_id: input.trailerId,
    p_customer: input.customer,
    p_collection_date: input.collectionDate,
    p_collection_address: input.collectionAddress?.trim() || null,
    p_haulier: input.haulier?.trim() || null,
    p_booking_reference: input.bookingReference?.trim() || null,
    p_load_type: input.loadType?.trim() || null,
    p_expected_return_at: input.expectedReturnAt || null,
    p_priority: input.priority?.trim() || "normal",
    p_escort_needed: input.escortNeeded ?? false,
    p_notes: input.notes?.trim() || null,
    p_performed_by: input.performedBy?.trim() || null,
  });

  const row = firstRow(data);

  if (error || !row) {
    throw mapCreateExportAllocationRpcError(error?.message || TRAILER_NO_LONGER_AVAILABLE_FOR_EXPORT_MESSAGE);
  }

  return {
    allocationId: row.allocation_id,
    trailerId: row.trailer_id,
    trailerNumber: row.trailer_number,
    status: row.allocation_status,
  };
}

const resolveExistingTrailerId = async (supabase: RouteSupabase, trailerId: string) => {
  const { data, error } = await supabase
    .from("trailers")
    .select("id, trailer_number")
    .eq("id", trailerId)
    .maybeSingle();

  if (error) {
    throw new Error(error.message || "Unable to validate selected trailer.");
  }

  if (!data?.id) {
    throw new Error("Trailer was not found.");
  }

  return data.id;
};

const resolveOutsourcedTrailerId = async (
  supabase: RouteSupabase,
  input: { trailerNumber: string; externalCompany?: string | null; customer?: string | null },
) => {
  const normalizedNumber = normalizeTrailerNumber(input.trailerNumber);
  if (!normalizedNumber) {
    throw new Error("Trailer Number is required for outsourced allocations.");
  }

  const { data: matchingTrailerRows, error: matchingTrailerError } = await supabase
    .from("trailers")
    .select("id, trailer_number")
    .is("departure_date", null)
    .ilike("trailer_number", normalizedNumber);

  if (matchingTrailerError) {
    throw new Error(matchingTrailerError.message || "Unable to validate outsourced trailer number.");
  }

  const existing = (matchingTrailerRows ?? []).find(
    (row) => normalizeTrailerNumber(row.trailer_number) === normalizedNumber,
  );

  if (existing?.id) {
    return existing.id;
  }

  const { data: createdTrailer, error: createTrailerError } = await supabase
    .from("trailers")
    .insert({
      trailer_number: normalizedNumber,
      trailer_source: "outsourced",
      external_company: input.externalCompany?.trim() || null,
      load_status: "Empty",
      customer: input.customer?.trim() || null,
      is_local: false,
      operational_status: "In Compound",
    })
    .select("id")
    .single();

  if (createTrailerError || !createdTrailer) {
    throw new Error(createTrailerError?.message || "Unable to create outsourced trailer.");
  }

  return createdTrailer.id;
};

export async function createExportAllocation(input: {
  supabase: RouteSupabase;
  operatorName: string;
  request: CreateExportAllocationRequest;
}): Promise<CreateExportAllocationResult> {
  const customer = input.request.customer.trim();
  if (!customer) {
    throw new Error("Customer is required.");
  }

  if (!input.request.collectionDate.trim()) {
    throw new Error("Collection Date is required.");
  }

  const trailerId =
    input.request.source === "existing"
      ? await resolveExistingTrailerId(input.supabase, (input.request.trailerId ?? "").trim())
      : await resolveOutsourcedTrailerId(input.supabase, {
          trailerNumber: input.request.trailerNumber ?? "",
          externalCompany: input.request.externalCompany,
          customer,
        });

  const created = await createExportAllocationViaRpc(input.supabase, {
    trailerId,
    customer,
    collectionDate: input.request.collectionDate,
    collectionAddress: input.request.collectionAddress,
    haulier: input.request.haulier,
    bookingReference: input.request.bookingReference,
    loadType: input.request.loadType,
    expectedReturnAt: input.request.expectedReturnAt,
    priority: input.request.priority,
    escortNeeded: input.request.escortNeeded,
    notes: input.request.notes,
    performedBy: input.operatorName,
  });

  try {
    await createTrailerActivity({
      supabaseClient: input.supabase,
      trailerId: created.trailerId,
      trailerNumber: created.trailerNumber ?? UNASSIGNED_EXPORT_TRAILER_LABEL,
      eventType: "export_allocated",
      eventTitle: "Export allocation created",
      eventDescription: `Trailer allocated to ${customer}.`,
      sourceModule: "export",
      sourceRecordId: created.allocationId,
      newStatus: "allocated",
      performedBy: input.operatorName,
      metadata: {
        export_allocation_id: created.allocationId,
        customer,
        collection_address: input.request.collectionAddress?.trim() || null,
        haulier: input.request.haulier?.trim() || null,
        booking_reference: input.request.bookingReference?.trim() || null,
        load_type: input.request.loadType?.trim() || null,
        collection_date: input.request.collectionDate,
        expected_return_at: input.request.expectedReturnAt || null,
        priority: input.request.priority,
        source: input.request.source,
        trailer_source: input.request.source === "outsourced" ? "outsourced" : null,
        external_company:
          input.request.source === "outsourced" ? input.request.externalCompany?.trim() || null : null,
      },
    });
  } catch {
    // History insert is best-effort; the allocation itself is already persisted.
  }

  return created;
}
