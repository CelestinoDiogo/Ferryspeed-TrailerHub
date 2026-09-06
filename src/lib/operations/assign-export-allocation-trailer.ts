import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { UNASSIGNED_EXPORT_TRAILER_LABEL } from "@/lib/export-allocation";
import { createTrailerActivity } from "@/lib/trailer-activity";
import { mapCreateExportAllocationRpcError } from "@/lib/operations/create-export-allocation";

type RouteSupabase = SupabaseClient<Database>;

export type AssignExportAllocationTrailerResult = {
  allocationId: string;
  trailerId: string;
  trailerNumber: string | null;
  previousTrailerId: string | null;
  previousTrailerNumber: string | null;
};

const firstRow = <T,>(data: T[] | T | null | undefined): T | null => {
  if (Array.isArray(data)) {
    return data[0] ?? null;
  }

  return data ?? null;
};

export async function assignExportAllocationTrailer(input: {
  supabase: RouteSupabase;
  allocationId: string;
  trailerId: string;
  operatorName: string;
}): Promise<AssignExportAllocationTrailerResult> {
  const trailerId = input.trailerId.trim();
  if (!trailerId) {
    throw new Error("Select an eligible trailer before saving.");
  }

  const { data, error } = await input.supabase.rpc("assign_export_allocation_trailer", {
    p_allocation_id: input.allocationId,
    p_trailer_id: trailerId,
    p_performed_by: input.operatorName.trim() || null,
  });

  const row = firstRow(data);

  if (error || !row) {
    throw mapCreateExportAllocationRpcError(error?.message || "Unable to assign trailer.");
  }

  const assignedTrailerId = row.trailer_id;
  const assignedTrailerNumber = row.trailer_number ?? null;

  try {
    await createTrailerActivity({
      supabaseClient: input.supabase,
      trailerId: assignedTrailerId,
      trailerNumber: assignedTrailerNumber ?? UNASSIGNED_EXPORT_TRAILER_LABEL,
      eventType: "export_allocated",
      eventTitle: "Export trailer assigned",
      eventDescription: row.previous_trailer_id
        ? `Export allocation trailer changed to ${assignedTrailerNumber ?? assignedTrailerId}.`
        : `Trailer ${assignedTrailerNumber ?? assignedTrailerId} assigned to previously unassigned export allocation.`,
      sourceModule: "export",
      sourceRecordId: row.allocation_id,
      previousStatus: "allocated",
      newStatus: "allocated",
      performedBy: input.operatorName,
    });
  } catch {
    // History insert is best-effort; the trailer assignment itself is already persisted.
  }

  return {
    allocationId: row.allocation_id,
    trailerId: assignedTrailerId,
    trailerNumber: assignedTrailerNumber,
    previousTrailerId: row.previous_trailer_id ?? null,
    previousTrailerNumber: row.previous_trailer_number ?? null,
  };
}
