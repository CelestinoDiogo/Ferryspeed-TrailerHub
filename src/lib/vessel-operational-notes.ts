import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

export const VESSEL_OPERATIONAL_NOTES_LABEL = "Operational Notes (optional)";
export const VESSEL_WORKSPACE_NOTES_HELPER =
  "Add any operational facts, timings or events you want included in the final AI report.";
export const VESSEL_DISCHARGE_NOTES_HELPER =
  "Record any operational events, delays or issues for the final AI report.";

type NotesClient = Pick<SupabaseClient<Database>, "from">;

export const normalizeVesselOperationalNotes = (notes: string) => notes.trim() || null;

export async function saveVesselOperationNotes(
  supabase: NotesClient,
  operationId: string,
  notes: string,
) {
  const normalized = normalizeVesselOperationalNotes(notes);
  const { error } = await supabase
    .from("vessel_operations")
    .update({
      notes: normalized,
      updated_at: new Date().toISOString(),
    })
    .eq("id", operationId);

  if (error) {
    throw error;
  }

  return normalized;
}
