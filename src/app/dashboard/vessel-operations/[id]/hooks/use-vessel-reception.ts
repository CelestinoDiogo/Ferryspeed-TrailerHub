"use client";

import { useCallback, useState } from "react";
import { fetchAllPagedRows } from "@/lib/reports/historical-lists-query";
import { supabase } from "@/lib/supabase";
import { syncTrailerCurrentOperationalState } from "@/lib/operations/trailer-current-state";
import {
  canConfirmVesselTrailerReception,
  COMPOUND_POSITIONS,
  getFirstAvailableCompoundPosition,
  logVesselSupabaseError,
  normalizeCompoundPosition,
  normalizeTrailerNumber,
  resolveVesselReceptionLoadStatus,
  resolveVesselReceptionOwnership,
  type VesselOperationRecord,
  type VesselOperationTrailerRecord,
  type VesselReceptionDestination,
  type VesselReceptionLoadStatus,
} from "@/lib/vessel-operations";
import { BULK_RECEPTION_FULL_LOAD_REASON, isPlannedFullLoadForCustomer } from "@/lib/vessel-planning-full-load";
import type { Database } from "@/lib/database.types";

type ActiveTrailerRow = Pick<
  Database["public"]["Tables"]["trailers"]["Row"],
  | "id"
  | "trailer_number"
  | "load_status"
  | "customer"
  | "compound_position"
  | "notes"
  | "departure_date"
  | "trailer_source"
  | "external_company"
  | "external_reference"
  | "is_local"
  | "operational_status"
  | "arrival_date"
  | "source_vessel_operation_trailer_id"
>;

type VesselTrailerSnapshot = Pick<
  VesselOperationTrailerRecord,
  | "id"
  | "trailer_id"
  | "trailer_number"
  | "customer"
  | "load_status"
  | "ownership_type"
  | "trailer_source"
  | "external_company"
  | "status"
  | "arrival_status"
  | "arrival_record_id"
  | "arrival_confirmed_at"
  | "arrived_at"
  | "assigned_position"
  | "inspection_completed_at"
>;

export type ReceptionFormState = {
  destination: VesselReceptionDestination;
  loadStatus: VesselReceptionLoadStatus;
  customer: string;
  notes: string;
  fullLoadForCustomer: boolean;
};

type UseVesselReceptionOptions = {
  operation: VesselOperationRecord | null;
  onSuccess?: (message: string) => Promise<void> | void;
};

type SubmitResult = {
  message: string;
};

const initialFormState: ReceptionFormState = {
  destination: "compound",
  loadStatus: "",
  customer: "",
  notes: "",
  fullLoadForCustomer: false,
};

export function reduceReceptionFormState<K extends keyof ReceptionFormState>(
  current: ReceptionFormState,
  field: K,
  value: ReceptionFormState[K],
): ReceptionFormState {
  const next: ReceptionFormState = { ...current, [field]: value };
  if (!next.fullLoadForCustomer) {
    return next;
  }

  if (next.destination === "local") {
    next.destination = "compound";
  }
  next.loadStatus = "Loaded";
  return next;
}

export function getFullLoadReceptionBlock(form: Pick<ReceptionFormState, "fullLoadForCustomer" | "customer" | "destination" | "loadStatus">) {
  if (!form.fullLoadForCustomer) {
    return null;
  }

  if (!form.customer.trim()) {
    return "Customer is required for Full Load for Customer.";
  }

  if (form.destination === "local") {
    return "Full Load for Customer cannot be received as a Local Trailer.";
  }

  if (form.loadStatus !== "Loaded") {
    return "Full Load for Customer must be received Loaded.";
  }

  return null;
}

export function buildInitialReceptionFormState(input: {
  trailer: Pick<VesselOperationTrailerRecord, "customer" | "load_status" | "full_load_for_customer">;
  activeTrailer?: {
    customer?: string | null;
    load_status?: string | null;
    is_local?: boolean | null;
  } | null;
}): ReceptionFormState {
  const fullLoad = input.trailer.full_load_for_customer === true;
  const activeCustomer = input.activeTrailer?.customer?.trim() || "";
  const vesselCustomer = input.trailer.customer?.trim() || "";
  const base: ReceptionFormState = {
    destination: input.activeTrailer?.is_local === true ? "local" : "compound",
    loadStatus: resolveVesselReceptionLoadStatus(input.activeTrailer?.load_status, input.trailer.load_status),
    customer: fullLoad ? (vesselCustomer || activeCustomer) : (activeCustomer || vesselCustomer),
    notes: "",
    fullLoadForCustomer: false,
  };

  return reduceReceptionFormState(base, "fullLoadForCustomer", fullLoad);
}

const resolveOperatorName = async () => {
  const { data } = await supabase.auth.getUser();
  const user = data.user;

  if (!user) {
    return "TrailerHub User";
  }

  const metadataName =
    (typeof user.user_metadata?.full_name === "string" && user.user_metadata.full_name.trim()) ||
    (typeof user.user_metadata?.name === "string" && user.user_metadata.name.trim());

  return metadataName || user.email || user.id || "TrailerHub User";
};

const getActiveTrailerCandidates = async (normalizedTrailerNumber: string) => {
  const { data, error } = await supabase
    .from("trailers")
    .select(
      "id, trailer_number, load_status, customer, compound_position, notes, departure_date, trailer_source, external_company, external_reference, is_local, operational_status, arrival_date, source_vessel_operation_trailer_id",
    )
    .is("departure_date", null)
    .ilike("trailer_number", normalizedTrailerNumber);

  if (error) {
    throw error;
  }

  return ((data ?? []) as ActiveTrailerRow[]).filter(
    (item) => normalizeTrailerNumber(item.trailer_number) === normalizedTrailerNumber,
  );
};

const getExistingActiveTrailer = async (normalizedTrailerNumber: string) => {
  const matches = await getActiveTrailerCandidates(normalizedTrailerNumber);

  if (matches.length > 1) {
    throw new Error(`Multiple active trailer records exist for ${normalizedTrailerNumber}. Resolve the duplicate before reception.`);
  }

  return matches[0] ?? null;
};

const getOccupiedPositions = async (currentTrailerId?: string) => {
  const rows = await fetchAllPagedRows<{ id: string; compound_position: string | null }>((from, to) => {
    const query = supabase
      .from("trailers")
      .select("id, compound_position")
      .is("departure_date", null)
      .neq("is_local", true);
    return (currentTrailerId ? query.neq("id", currentTrailerId) : query).range(from, to);
  });

  const occupiedPositions = new Set<string>();
  rows.forEach((item) => {
    const normalizedPosition = normalizeCompoundPosition(item.compound_position);
    if (normalizedPosition) {
      occupiedPositions.add(normalizedPosition);
    }
  });

  return occupiedPositions;
};

export const countAvailableCompoundPositions = (occupiedPositions: Set<string>) =>
  COMPOUND_POSITIONS.filter((position) => !occupiedPositions.has(position)).length;

export const loadAvailableCompoundPositionCount = async () => {
  const occupiedPositions = await getOccupiedPositions();
  return countAvailableCompoundPositions(occupiedPositions);
};

const getNextAvailableCompoundPosition = async (currentTrailerId?: string) => {
  const occupiedPositions = await getOccupiedPositions(currentTrailerId);
  return {
    occupiedPositions,
    nextAvailablePosition: getFirstAvailableCompoundPosition(occupiedPositions),
  };
};

const getCurrentVesselTrailer = async (trailerId: string) => {
  const { data, error } = await supabase
    .from("vessel_operation_trailers")
    .select(
      "id, trailer_id, trailer_number, customer, load_status, ownership_type, trailer_source, external_company, status, arrival_status, arrival_record_id, arrival_confirmed_at, arrived_at, assigned_position, inspection_completed_at",
    )
    .eq("id", trailerId)
    .single();

  if (error || !data) {
    throw error ?? new Error("Vessel trailer not found.");
  }

  return data as VesselTrailerSnapshot;
};

export type ConfirmVesselTrailerReceptionInput = {
  vesselOperationTrailerId: string;
  operation: VesselOperationRecord;
  destination: VesselReceptionDestination;
  loadStatus: VesselReceptionLoadStatus;
  customer?: string;
  notes?: string;
};

export type ConfirmVesselTrailerReceptionResult = {
  message: string;
  assignedPosition: string | null;
  trailerNumber: string | null;
};

type PreparedVesselReception = {
  vesselTrailerId: string;
  normalizedTrailerNumber: string;
  nowIso: string;
  operatorName: string;
  confirmedPosition: string | null;
  destination: VesselReceptionDestination;
  customerValue: string | null;
  arrivalNotes: string | null;
  ownership: ReturnType<typeof resolveVesselReceptionOwnership>;
};

const firstRpcRow = <T,>(data: T[] | T | null | undefined): T | null => {
  if (Array.isArray(data)) {
    return data[0] ?? null;
  }

  return data ?? null;
};

async function syncAfterVesselReception(trailerId: string, destination: VesselReceptionDestination) {
  await syncTrailerCurrentOperationalState(supabase, trailerId, {
    intent: destination === "compound" ? "place_on_compound" : "sync",
  });
}

async function prepareVesselReceptionWrite(input: ConfirmVesselTrailerReceptionInput): Promise<PreparedVesselReception> {
  if (!input.loadStatus) {
    throw new Error("Choose Loaded or Empty before completing reception.");
  }

  const currentTrailer = await getCurrentVesselTrailer(input.vesselOperationTrailerId);
  if (!canConfirmVesselTrailerReception(currentTrailer, input.operation)) {
    throw new Error(currentTrailer.arrival_record_id ? "Reception already confirmed for this trailer." : "Trailer is not available for reception.");
  }

  const normalizedTrailerNumber = normalizeTrailerNumber(currentTrailer.trailer_number);
  if (!normalizedTrailerNumber) {
    throw new Error("Trailer Number is required before reception can be confirmed.");
  }

  const nowIso = new Date().toISOString();
  const operatorName = await resolveOperatorName();
  const existingTrailer = await getExistingActiveTrailer(normalizedTrailerNumber);
  const previousPosition =
    input.destination === "compound" && existingTrailer && existingTrailer.is_local !== true
      ? normalizeCompoundPosition(existingTrailer.compound_position)
      : null;

  let automaticPosition: string | null = null;
  if (input.destination === "compound") {
    const firstAttempt = await getNextAvailableCompoundPosition(existingTrailer?.id);
    automaticPosition = previousPosition ?? firstAttempt.nextAvailablePosition;

    if (!automaticPosition) {
      throw new Error("The Compound is full. No position is available.");
    }

    const availabilityCheck = await getNextAvailableCompoundPosition(existingTrailer?.id);
    if (availabilityCheck.occupiedPositions.has(automaticPosition)) {
      automaticPosition = getFirstAvailableCompoundPosition(availabilityCheck.occupiedPositions);
    }

    if (!automaticPosition) {
      throw new Error("The Compound is full. No position is available.");
    }

    const retryCheck = await getNextAvailableCompoundPosition(existingTrailer?.id);
    if (retryCheck.occupiedPositions.has(automaticPosition)) {
      const retriedPosition = getFirstAvailableCompoundPosition(retryCheck.occupiedPositions);
      if (!retriedPosition) {
        throw new Error("The Compound is full. No position is available.");
      }

      automaticPosition = retriedPosition;
    }
  }

  const destination = input.destination;
  const confirmedPosition = destination === "compound" ? automaticPosition : null;

  if (destination === "compound" && !confirmedPosition) {
    throw new Error("No Compound position is available. The trailer should be placed in Awaiting Position.");
  }

  const customerValue = (input.customer ?? "").trim() || currentTrailer.customer?.trim() || existingTrailer?.customer?.trim() || null;
  const ownership = resolveVesselReceptionOwnership({
    ownershipType: currentTrailer.ownership_type,
    vesselTrailerSource: currentTrailer.trailer_source,
    vesselExternalCompany: currentTrailer.external_company,
    currentTrailerSource: existingTrailer?.trailer_source,
    currentExternalCompany: existingTrailer?.external_company,
    trailerNumber: currentTrailer.trailer_number,
  });

  return {
    vesselTrailerId: currentTrailer.id,
    normalizedTrailerNumber,
    nowIso,
    operatorName,
    confirmedPosition,
    destination,
    customerValue,
    arrivalNotes: (input.notes ?? "").trim() || null,
    ownership,
  };
}

export async function confirmVesselTrailerReception(
  input: ConfirmVesselTrailerReceptionInput,
): Promise<ConfirmVesselTrailerReceptionResult> {
  const prepared = await prepareVesselReceptionWrite(input);
  const destination = prepared.destination;
  const { data: mainTrailerId, error: receptionError } = await supabase.rpc("confirm_vessel_trailer_arrival", {
    p_vessel_operation_trailer_id: prepared.vesselTrailerId,
    p_received_at: prepared.nowIso,
    p_compound_position: prepared.confirmedPosition,
    p_arrival_notes: prepared.arrivalNotes,
    p_condition_on_arrival: null,
    p_confirmed_by: prepared.operatorName,
    p_explicit_load_status: input.loadStatus,
    p_customer: prepared.customerValue,
    p_destination: destination === "hold" ? "awaiting_position" : destination,
    p_trailer_source: prepared.ownership.trailerSource,
    p_external_company: prepared.ownership.externalCompany,
    p_is_local: destination === "local",
  });

  if (receptionError || !mainTrailerId) {
    logVesselSupabaseError("Failed to confirm vessel reception", receptionError);
    throw new Error(receptionError?.message || "Unable to confirm vessel reception.");
  }

  const receivedTrailerId = typeof mainTrailerId === "string" ? mainTrailerId : String(mainTrailerId);
  await syncAfterVesselReception(receivedTrailerId, destination);

  const successMessage = destination === "compound"
    ? `Trailer received and assigned to Compound position ${prepared.confirmedPosition}.`
    : `Reception confirmed for ${prepared.normalizedTrailerNumber}.`;

  return {
    message: successMessage,
    assignedPosition: prepared.confirmedPosition,
    trailerNumber: prepared.normalizedTrailerNumber,
  };
}

export async function confirmVesselTrailerFullLoadForCustomer(
  input: ConfirmVesselTrailerReceptionInput,
): Promise<ConfirmVesselTrailerReceptionResult> {
  const currentTrailer = await getCurrentVesselTrailer(input.vesselOperationTrailerId);
  if (currentTrailer.arrival_record_id) {
    const operatorName = await resolveOperatorName();
    const destination = input.destination === "local" ? "compound" : input.destination;
    const { data, error: receptionError } = await supabase.rpc("confirm_vessel_trailer_full_load_for_customer", {
      p_vessel_operation_trailer_id: currentTrailer.id,
      p_received_at: new Date().toISOString(),
      p_compound_position: null,
      p_arrival_notes: (input.notes ?? "").trim() || null,
      p_condition_on_arrival: null,
      p_confirmed_by: operatorName,
      p_customer: (input.customer ?? "").trim() || null,
      p_destination: destination === "hold" ? "awaiting_position" : destination,
      p_trailer_source: null,
      p_external_company: null,
    });
    const existingRow = firstRpcRow(data);
    if (receptionError || !existingRow?.trailer_id || !existingRow.delivery_booking_id) {
      logVesselSupabaseError("Failed to confirm full load reception", receptionError);
      throw new Error(receptionError?.message || "Unable to confirm full load reception.");
    }

    await syncAfterVesselReception(existingRow.trailer_id, destination);
    const customerLabel = (input.customer ?? "").trim() || currentTrailer.customer?.trim() || "customer";
    return {
      message: `Full Load for ${customerLabel} is already received and scheduled for delivery.`,
      assignedPosition: destination === "compound" ? normalizeCompoundPosition(currentTrailer.assigned_position) : null,
      trailerNumber: normalizeTrailerNumber(currentTrailer.trailer_number),
    };
  }

  const fullLoadBlock = getFullLoadReceptionBlock({
    fullLoadForCustomer: true,
    customer: input.customer ?? "",
    destination: input.destination,
    loadStatus: "Loaded",
  });
  if (fullLoadBlock) {
    throw new Error(fullLoadBlock);
  }

  const prepared = await prepareVesselReceptionWrite({
    ...input,
    loadStatus: "Loaded",
    customer: (input.customer ?? "").trim(),
  });
  const rpcDestination = prepared.destination === "hold" ? "awaiting_position" : prepared.destination;
  const { data, error: receptionError } = await supabase.rpc("confirm_vessel_trailer_full_load_for_customer", {
    p_vessel_operation_trailer_id: prepared.vesselTrailerId,
    p_received_at: prepared.nowIso,
    p_compound_position: prepared.confirmedPosition,
    p_arrival_notes: prepared.arrivalNotes,
    p_condition_on_arrival: null,
    p_confirmed_by: prepared.operatorName,
    p_customer: prepared.customerValue,
    p_destination: rpcDestination,
    p_trailer_source: prepared.ownership.trailerSource,
    p_external_company: prepared.ownership.externalCompany,
  });
  const fullLoadRow = firstRpcRow(data);

  if (receptionError || !fullLoadRow?.trailer_id || !fullLoadRow.delivery_booking_id) {
    logVesselSupabaseError("Failed to confirm full load reception", receptionError);
    throw new Error(receptionError?.message || "Unable to confirm full load reception.");
  }

  await syncAfterVesselReception(fullLoadRow.trailer_id, prepared.destination);

  const customerLabel = prepared.customerValue ?? "customer";
  const successMessage = prepared.destination === "compound"
    ? `Full Load for ${customerLabel} received at Compound position ${prepared.confirmedPosition}. Delivery scheduled.`
    : `Full Load for ${customerLabel} received into Waiting Compound. Delivery scheduled.`;

  return {
    message: successMessage,
    assignedPosition: prepared.confirmedPosition,
    trailerNumber: prepared.normalizedTrailerNumber,
  };
}

export async function confirmVesselTrailersReceptionSequentially(input: {
  trailers: VesselOperationTrailerRecord[];
  operation: VesselOperationRecord;
  destination: VesselReceptionDestination;
  loadStatus: VesselReceptionLoadStatus;
}): Promise<{
  selectedCount: number;
  succeeded: ConfirmVesselTrailerReceptionResult[];
  failed: Array<{ trailerId: string; trailerNumber: string | null; message: string }>;
}> {
  const succeeded: ConfirmVesselTrailerReceptionResult[] = [];
  const failed: Array<{ trailerId: string; trailerNumber: string | null; message: string }> = [];

  for (const trailer of input.trailers) {
    if (isPlannedFullLoadForCustomer(trailer)) {
      failed.push({
        trailerId: trailer.id,
        trailerNumber: trailer.trailer_number ?? null,
        message: BULK_RECEPTION_FULL_LOAD_REASON,
      });
      continue;
    }

    try {
      const result = await confirmVesselTrailerReception({
        vesselOperationTrailerId: trailer.id,
        operation: input.operation,
        destination: input.destination,
        loadStatus: input.loadStatus,
        customer: trailer.customer ?? "",
        notes: "",
      });
      succeeded.push(result);
    } catch (error) {
      failed.push({
        trailerId: trailer.id,
        trailerNumber: trailer.trailer_number ?? null,
        message: error instanceof Error ? error.message : "Unable to confirm vessel reception.",
      });
    }
  }

  return {
    selectedCount: input.trailers.length,
    succeeded,
    failed,
  };
}

export function useVesselReception({ operation, onSuccess }: UseVesselReceptionOptions) {
  const [selectedTrailer, setSelectedTrailer] = useState<VesselOperationTrailerRecord | null>(null);
  const [existingActiveTrailer, setExistingActiveTrailer] = useState<ActiveTrailerRow | null>(null);
  const [formState, setFormState] = useState<ReceptionFormState>(initialFormState);
  const [nextAvailablePosition, setNextAvailablePosition] = useState<string | null>(null);
  const [isLoadingOptions, setIsLoadingOptions] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isOpen = Boolean(selectedTrailer);
  const closeReception = useCallback(() => {
    setSelectedTrailer(null);
    setExistingActiveTrailer(null);
    setFormState(initialFormState);
    setNextAvailablePosition(null);
    setError(null);
    setIsLoadingOptions(false);
  }, []);

  const updateField = useCallback(<K extends keyof ReceptionFormState>(field: K, value: ReceptionFormState[K]) => {
    setFormState((current) => reduceReceptionFormState(current, field, value));
  }, []);

  const openReception = useCallback(async (trailer: VesselOperationTrailerRecord) => {
    if (!canConfirmVesselTrailerReception(trailer, operation)) {
      setError("Trailer is not available for reception.");
      return;
    }

    const normalizedTrailerNumber = normalizeTrailerNumber(trailer.trailer_number);
    if (!normalizedTrailerNumber) {
      setError("Trailer Number is required before reception can be confirmed.");
      return;
    }

    setSelectedTrailer(trailer);
    setIsLoadingOptions(true);
    setError(null);

    try {
      const activeTrailer = await getExistingActiveTrailer(normalizedTrailerNumber);
      const currentAssignedPosition =
        activeTrailer && activeTrailer.is_local !== true
          ? normalizeCompoundPosition(activeTrailer.compound_position)
          : null;
      const { nextAvailablePosition: nextOpenPosition } = await getNextAvailableCompoundPosition(activeTrailer?.id);

      setExistingActiveTrailer(activeTrailer);
      setNextAvailablePosition(currentAssignedPosition ?? nextOpenPosition);
      setFormState(buildInitialReceptionFormState({ trailer, activeTrailer }));
    } catch (loadError) {
      console.error("Unable to load reception options:", loadError);
      setError(loadError instanceof Error ? loadError.message : "Unable to load reception options.");
    } finally {
      setIsLoadingOptions(false);
    }
  }, [operation]);

  const submitReception = useCallback(async (): Promise<SubmitResult | null> => {
    if (!selectedTrailer || !operation) {
      return null;
    }

    if (!formState.fullLoadForCustomer && !formState.loadStatus) {
      setError("Choose Loaded or Empty before completing reception.");
      return null;
    }

    const fullLoadBlock = getFullLoadReceptionBlock(formState);
    if (fullLoadBlock) {
      setError(fullLoadBlock);
      return null;
    }

    if (!canConfirmVesselTrailerReception(selectedTrailer, operation)) {
      setError("Trailer is not available for reception.");
      return null;
    }

    const normalizedTrailerNumber = normalizeTrailerNumber(selectedTrailer.trailer_number);
    if (!normalizedTrailerNumber) {
      setError("Trailer Number is required before reception can be confirmed.");
      return null;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      const receptionInput = {
        vesselOperationTrailerId: selectedTrailer.id,
        operation,
        destination: formState.destination,
        loadStatus: formState.fullLoadForCustomer ? "Loaded" as const : formState.loadStatus,
        customer: formState.customer,
        notes: formState.notes,
      };
      const result = formState.fullLoadForCustomer
        ? await confirmVesselTrailerFullLoadForCustomer(receptionInput)
        : await confirmVesselTrailerReception(receptionInput);

      closeReception();
      if (onSuccess) {
        await onSuccess(result.message);
      }

      return { message: result.message };
    } catch (submitError) {
      console.error("Unable to confirm reception:", submitError);
      setError(submitError instanceof Error ? submitError.message : "Unable to confirm reception.");
      return null;
    } finally {
      setIsSubmitting(false);
    }
  }, [closeReception, formState, onSuccess, operation, selectedTrailer]);

  return {
    closeReception,
    error,
    existingActiveTrailer,
    formState,
    isLoadingOptions,
    isOpen,
    isSubmitting,
    nextAvailablePosition,
    openReception,
    selectedTrailer,
    submitReception,
    updateField,
  };
}