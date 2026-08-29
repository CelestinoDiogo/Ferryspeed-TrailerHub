import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

type CorrectionSupabase = SupabaseClient<Database>;

export const PHYSICAL_LOAD_STATUSES = ["Empty", "Loaded"] as const;
export type PhysicalLoadStatus = (typeof PHYSICAL_LOAD_STATUSES)[number];

export class TrailerOperationalCorrectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TrailerOperationalCorrectionError";
  }
}

export type CorrectTrailerLoadStatusResult = {
  trailer_id: string;
  trailer_number: string | null;
  previous_load_status: string | null;
  new_load_status: string | null;
  already_applied: boolean;
  occurred_at: string;
};

export type ConvertTrailerToLocalResult = {
  trailer_id: string;
  trailer_number: string | null;
  previous_is_local: boolean;
  new_is_local: boolean;
  previous_compound_position: string | null;
  new_compound_position: string | null;
  previous_operational_status: string | null;
  new_operational_status: string | null;
  waiting_list_cancelled: boolean;
  already_applied: boolean;
  occurred_at: string;
};

export function normalizePhysicalLoadStatus(value?: string | null): PhysicalLoadStatus | null {
  const normalized = (value ?? "").trim().toLowerCase();
  if (normalized === "empty") {
    return "Empty";
  }
  if (normalized === "loaded") {
    return "Loaded";
  }
  return null;
}

export function oppositePhysicalLoadStatus(value?: string | null): PhysicalLoadStatus | null {
  const current = normalizePhysicalLoadStatus(value);
  if (current === "Empty") {
    return "Loaded";
  }
  if (current === "Loaded") {
    return "Empty";
  }
  return null;
}

const firstRow = <T,>(data: T | T[] | null | undefined): T | null => {
  if (Array.isArray(data)) {
    return data[0] ?? null;
  }
  return data ?? null;
};

export async function correctTrailerLoadStatus(
  supabase: CorrectionSupabase,
  input: {
    trailerId: string;
    expectedCurrent: string;
    newLoadStatus: PhysicalLoadStatus;
    reason?: string | null;
    performedBy?: string | null;
  },
): Promise<CorrectTrailerLoadStatusResult> {
  const { data, error } = await supabase.rpc("correct_trailer_load_status", {
    p_trailer_id: input.trailerId,
    p_expected_current: input.expectedCurrent,
    p_new_load_status: input.newLoadStatus,
    p_reason: input.reason?.trim() || null,
    p_performed_by: input.performedBy ?? null,
  });

  const row = firstRow(data);
  if (error || !row) {
    throw new TrailerOperationalCorrectionError(error?.message?.trim() || "Unable to correct trailer load status.");
  }

  return row;
}

export async function convertTrailerToLocal(
  supabase: CorrectionSupabase,
  input: {
    trailerId: string;
    reason?: string | null;
    performedBy?: string | null;
  },
): Promise<ConvertTrailerToLocalResult> {
  const { data, error } = await supabase.rpc("convert_trailer_to_local", {
    p_trailer_id: input.trailerId,
    p_reason: input.reason?.trim() || null,
    p_performed_by: input.performedBy ?? null,
  });

  const row = firstRow(data);
  if (error || !row) {
    throw new TrailerOperationalCorrectionError(error?.message?.trim() || "Unable to convert trailer to Local.");
  }

  return row;
}
