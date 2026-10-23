"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { markVesselTrailerDischarged } from "@/lib/operations/mark-vessel-trailer-discharged";
import { persistVesselInspectionDamage } from "@/lib/operations/persist-inspection-damage";
import { createTrailerActivity } from "@/lib/trailer-activity";
import {
  deriveVesselWorkflowStep,
  getCompletionReadiness,
  getPlanningReadiness,
  buildVesselSupabaseErrorMessage,
  computeVesselOperationSummary,
  logVesselSupabaseError,
  normalizeExpectedTemperatureUnit,
  normalizeTemperatureReadingPoint,
  normalizeTrailerNumber,
  resolveExpectedFrontTemperature,
  resolveExpectedRearTemperature,
  sortVesselOperationTrailersForArrivals,
  type SupabaseErrorLike,
  type CompletionReadiness,
  type PlanningReadiness,
  type VesselInspectionTemperatureRecord,
  type VesselOperationRecord,
  type VesselOperationSummary,
  type VesselOperationTrailerRecord,
  type VesselPriorityLevel,
  type VesselTrailerStatus,
  type VesselWorkflowStep,
} from "@/lib/vessel-operations";
import type { TrailerOwnershipType } from "@/lib/trailer-ownership";
import {
  getTemperatureToleranceSettingsFromStorage,
  isTemperatureOutOfRange,
} from "@/lib/temperature-tolerance";
import { saveVesselInspectionPhoto } from "@/lib/vessel-inspection-photos";
import { saveVesselOperationNotes } from "@/lib/vessel-operational-notes";
import { inspectionEmailWarning } from "@/lib/reports/damage-email-status";
import { requestAutomaticDamageReport } from "@/lib/reports/request-automatic-damage-report";

export type TrailerFormState = {
  trailerNumber: string;
  ownershipType: TrailerOwnershipType;
  trailerSource: "company" | "outsourced" | "unknown";
  externalCompany: string;
  plannedDestination: string;
  priorityReason: string;
  manifestChangeReason: string;
  customer: string;
  bookingReference: string;
  fullLoadForCustomer: boolean;
  loadStatus: string;
  expectedFrontTemperature: string;
  expectedRearTemperature: string;
  expectedTemperatureUnit: string;
  priorityLevel: VesselPriorityLevel;
  notes: string;
};

export type TrailerInspectionState = {
  overallCondition: "good" | "attention_required";
  frontTemperature: string;
  rearTemperature: string;
  damage: "no" | "yes";
  damageType: string;
  damageLocation: string;
  damageDescription: string;
  notes: string;
  photos: File[];
};

type InsertTrailerRow = {
  trailer_number: string;
  ownership_type: TrailerOwnershipType;
  trailer_source?: string | null;
  external_company?: string | null;
  planned_destination?: string | null;
  priority_reason?: string | null;
  manifest_change_reason?: string | null;
  added_after_confirmation?: boolean;
  added_after_confirmation_at?: string | null;
  added_after_confirmation_by?: string | null;
  customer?: string | null;
  booking_reference?: string | null;
  full_load_for_customer?: boolean;
  load_status?: string | null;
  expected_front_temperature?: number | null;
  expected_rear_temperature?: number | null;
  expected_temperature_unit?: string | null;
  temperature_required?: string | null;
  priority_level: VesselPriorityLevel;
  notes?: string | null;
};

type NormalizedOperationStatus = "draft" | "confirmed" | "completed";

export type CompletionSummary = {
  totalTrailers: number;
  arrived: number;
  inspected: number;
  pendingInspection: number;
  notArrived: number;
  notDischarged: number;
  cancelled: number;
  noShow: number;
  damages: number;
  temperatureAlerts: number;
};

export type UseVesselOperationResult = {
  operation: VesselOperationRecord | null;
  operationStatus: NormalizedOperationStatus;
  workflowStep: VesselWorkflowStep;
  trailers: VesselOperationTrailerRecord[];
  sortedTrailers: VesselOperationTrailerRecord[];
  summary: VesselOperationSummary;
  completionSummary: CompletionSummary;
  planningReadiness: PlanningReadiness;
  completionReadiness: CompletionReadiness;
  editable: boolean;
  isReadOnly: boolean;
  isLoading: boolean;
  isSaving: boolean;
  isCompleting: boolean;
  actioningTrailerId: string | null;
  error: string | null;
  success: string | null;
  emailWarning: string | null;
  dismissSuccess: () => void;
  dismissEmailWarning: () => void;
  formState: TrailerFormState;
  inspectionByTrailer: Record<string, TrailerInspectionState>;
  bulkText: string;
  setBulkText: (value: string) => void;
  getInspectionState: (trailerId: string) => TrailerInspectionState;
  handleFieldChange: <K extends keyof TrailerFormState>(field: K, value: TrailerFormState[K]) => void;
  handleInspectionFieldChange: <K extends keyof TrailerInspectionState>(trailerId: string, field: K, value: TrailerInspectionState[K]) => void;
  handleAddSingleTrailer: () => Promise<void>;
  handleBulkAdd: () => Promise<void>;
  handleTogglePriority: (trailer: VesselOperationTrailerRecord) => Promise<void>;
  handleRemoveTrailer: (trailer: VesselOperationTrailerRecord) => Promise<void>;
  handleConfirmList: () => Promise<void>;
  handleMarkArrived: (trailer: VesselOperationTrailerRecord) => Promise<void>;
  handleMarkCancelled: (trailer: VesselOperationTrailerRecord, reason: string) => Promise<void>;
  handleMarkNoShow: (trailer: VesselOperationTrailerRecord) => Promise<void>;
  handleUndoCancelled: (trailer: VesselOperationTrailerRecord) => Promise<void>;
  handleUndoNoShow: (trailer: VesselOperationTrailerRecord) => Promise<void>;
  handleSaveInspection: (trailer: VesselOperationTrailerRecord) => Promise<void>;
  handleSaveOperationalNotes: (notes: string) => Promise<void>;
  handleCompleteOperation: () => Promise<void>;
  reloadOperation: () => Promise<void>;
  isSavingOperationalNotes: boolean;
};

const initialTrailerForm: TrailerFormState = {
  trailerNumber: "",
  ownershipType: "unknown",
  trailerSource: "unknown",
  externalCompany: "",
  plannedDestination: "Compound",
  priorityReason: "",
  manifestChangeReason: "",
  customer: "",
  bookingReference: "",
  fullLoadForCustomer: false,
  loadStatus: "",
  expectedFrontTemperature: "",
  expectedRearTemperature: "",
  expectedTemperatureUnit: "C",
  priorityLevel: "normal",
  notes: "",
};

export type AddTrailerWrite = {
  full_load_for_customer: boolean;
  customer: string | null;
  booking_reference: string | null;
  load_status: string | null;
};

export function resolveAddTrailerWrite(
  form: Pick<TrailerFormState, "fullLoadForCustomer" | "customer" | "bookingReference" | "loadStatus">,
): { ok: false; error: string } | { ok: true; write: AddTrailerWrite } {
  const bookingReference = form.bookingReference.trim() || null;

  if (!form.fullLoadForCustomer) {
    return {
      ok: true,
      write: {
        full_load_for_customer: false,
        customer: form.customer.trim() || null,
        booking_reference: bookingReference,
        load_status: form.loadStatus.trim() || null,
      },
    };
  }

  const customer = form.customer.trim();
  if (!customer) {
    return { ok: false, error: "Customer is required for Full Load for Customer." };
  }

  return {
    ok: true,
    write: {
      full_load_for_customer: true,
      customer,
      booking_reference: bookingReference,
      load_status: "Loaded",
    },
  };
}

export function vesselTrailerFullLoadColumn(row: { full_load_for_customer?: boolean }): boolean {
  return row.full_load_for_customer === true;
}

export function applyAddTrailerFieldChange<K extends keyof TrailerFormState>(
  current: TrailerFormState,
  field: K,
  value: TrailerFormState[K],
): TrailerFormState {
  const next = { ...current, [field]: value };
  if (next.fullLoadForCustomer) {
    next.loadStatus = "Loaded";
  }
  return next;
}

const initialInspectionState: TrailerInspectionState = {
  overallCondition: "good",
  frontTemperature: "",
  rearTemperature: "",
  damage: "no",
  damageType: "",
  damageLocation: "",
  damageDescription: "",
  notes: "",
  photos: [],
};

const getOperationStatus = (operation?: VesselOperationRecord | null): NormalizedOperationStatus => {
  if (!operation) {
    return "draft";
  }

  if (operation.status === "completed" || operation.status === "cancelled" || operation.final_locked_at) {
    return "completed";
  }

  if (
    operation.status === "confirmed" ||
    operation.list_status === "confirmed" ||
    operation.status === "arriving" ||
    operation.status === "discharging" ||
    operation.status === "inspection"
  ) {
    return "confirmed";
  }

  return "draft";
};

const normalizeTrailerStatus = (status?: string | null, arrivalStatus?: string | null): VesselTrailerStatus => {
  if (status === "inspected" || status === "positioned") return "inspected";
  if (status === "arrived" || status === "inspection_pending" || status === "inspection_in_progress") return "arrived";
  if (status === "no_show") return "no_show";
  if (status === "not_arrived" || status === "cancelled" || status === "not_discharged") return "not_arrived";
  if (arrivalStatus === "arrived") return "arrived";
  if (arrivalStatus === "no_show") return "no_show";
  if (arrivalStatus === "not_arrived" || arrivalStatus === "cancelled" || arrivalStatus === "not_discharged") return "not_arrived";
  return "expected";
};

const parseNumeric = (value: string) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const parseOptionalTemperatureInput = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) {
    return { value: null, error: null as string | null };
  }

  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    return { value: null, error: "Temperature values must be numeric." };
  }

  return { value: parsed, error: null as string | null };
};

const buildConfirmTrailerListOperatorError = (error: unknown) => {
  const baseMessage =
    "Unable to confirm trailer list. The database confirmation function is not available or could not complete the operation.";

  if (process.env.NODE_ENV === "production") {
    return baseMessage;
  }

  const supabaseError = (error ?? null) as SupabaseErrorLike | null;
  if (!supabaseError) {
    return baseMessage;
  }

  const details = [
    supabaseError.code ? `code: ${supabaseError.code}` : null,
    buildVesselSupabaseErrorMessage(supabaseError, ""),
  ]
    .filter(Boolean)
    .join(" | ");

  return details ? `${baseMessage} (${details})` : baseMessage;
};

const parseTemperatureRange = (value?: string | null) => {
  if (!value) return null;

  const matches = value.match(/-?\d+(?:\.\d+)?/g);
  if (!matches || matches.length === 0) {
    return null;
  }

  const numbers = matches.map((item) => Number(item)).filter((item) => Number.isFinite(item));
  if (numbers.length === 0) {
    return null;
  }

  if (numbers.length === 1) {
    return { min: numbers[0], max: numbers[0] };
  }

  const sorted = [...numbers].sort((a, b) => a - b);
  return { min: sorted[0], max: sorted[1] };
};

const getTemperatureOutOfRange = (reading: number | null, required?: string | null) => {
  if (reading === null) return false;

  const range = parseTemperatureRange(required);
  if (!range) {
    return false;
  }

  return reading < range.min || reading > range.max;
};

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

export function useVesselOperation(operationId: string): UseVesselOperationResult {
  const [operation, setOperation] = useState<VesselOperationRecord | null>(null);
  const [trailers, setTrailers] = useState<VesselOperationTrailerRecord[]>([]);
  const [formState, setFormState] = useState<TrailerFormState>(initialTrailerForm);
  const [inspectionByTrailer, setInspectionByTrailer] = useState<Record<string, TrailerInspectionState>>({});
  const [bulkText, setBulkTextState] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [actioningTrailerId, setActioningTrailerId] = useState<string | null>(null);
  const [isCompleting, setIsCompleting] = useState(false);
  const [isSavingOperationalNotes, setIsSavingOperationalNotes] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [emailWarning, setEmailWarning] = useState<string | null>(null);

  useEffect(() => {
    if (!success) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      setSuccess(null);
    }, 2600);

    return () => window.clearTimeout(timeoutId);
  }, [success]);

  const loadOperation = useCallback(async () => {
    if (!operationId) {
      setError("Invalid vessel operation id.");
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const [operationResult, trailersResult] = await Promise.all([
        supabase
          .from("vessel_operations")
          .select("id, vessel_name, sailing_reference, origin_port, berth, expected_arrival_at, actual_arrival_at, status, list_status, list_confirmed_at, list_confirmed_by, notes, completed_at, completed_by, final_locked_at, created_at, updated_at")
          .eq("id", operationId)
          .single(),
        supabase
          .from("vessel_operation_trailers")
          .select("id, vessel_operation_id, trailer_id, trailer_number, customer, booking_reference, full_load_for_customer, load_status, load_description, temperature_required, expected_front_temperature, expected_rear_temperature, expected_temperature_unit, priority_level, priority_reason, planned_destination, planning_notes, ownership_type, trailer_source, external_company, added_after_confirmation, added_after_confirmation_at, added_after_confirmation_by, manifest_change_reason, status, arrived_at, discharged_at, arrival_status, arrival_confirmed_at, arrival_record_id, arrival_confirmed_by, inspection_started_at, inspection_completed_at, position_assigned_at, assigned_position, has_damage, has_temperature_alert, created_at, updated_at")
          .eq("vessel_operation_id", operationId)
          .order("created_at", { ascending: true }),
      ]);

      if (operationResult.error || !operationResult.data) {
        logVesselSupabaseError("Load vessel operation failed", operationResult.error);
        throw operationResult.error ?? new Error("Unable to load vessel operation.");
      }

      if (trailersResult.error) {
        logVesselSupabaseError("Load vessel operation trailers failed", trailersResult.error);
        throw trailersResult.error;
      }

      const trailerRows = (trailersResult.data ?? []) as VesselOperationTrailerRecord[];
      const vesselTrailerIds = trailerRows.map((item) => item.id);
      const temperaturesResult = vesselTrailerIds.length
        ? await supabase
            .from("vessel_inspection_temperatures")
            .select("id, vessel_trailer_id, trailer_id, trailer_number, temperature_value, temperature_unit, reading_point, notes, is_out_of_range, recorded_at, recorded_by")
            .in("vessel_trailer_id", vesselTrailerIds)
            .order("recorded_at", { ascending: false })
        : { data: [], error: null };

      if (temperaturesResult.error) {
        logVesselSupabaseError("Load vessel inspection temperatures failed", temperaturesResult.error);
        throw temperaturesResult.error;
      }

      const temperaturesByTrailer = new Map<string, VesselInspectionTemperatureRecord[]>();
      ((temperaturesResult.data ?? []) as VesselInspectionTemperatureRecord[]).forEach((row) => {
        const trailerId = row.vessel_trailer_id;
        if (!trailerId) {
          return;
        }

        const collection = temperaturesByTrailer.get(trailerId) ?? [];
        collection.push(row);
        temperaturesByTrailer.set(trailerId, collection);
      });

      const confirmedAtMs = operationResult.data.list_confirmed_at ? Date.parse(operationResult.data.list_confirmed_at) : Number.NaN;

      const normalizedTrailers = trailerRows.map((item) => {
        const normalizedStatus = normalizeTrailerStatus(item.status, item.arrival_status);
        const createdAtMs = item.created_at ? Date.parse(item.created_at) : Number.NaN;
        const derivedAddedAfterConfirmation =
          Boolean(item.added_after_confirmation) ||
          (Number.isFinite(confirmedAtMs) && Number.isFinite(createdAtMs) && createdAtMs > confirmedAtMs);

        return {
          ...item,
          added_after_confirmation: derivedAddedAfterConfirmation,
          added_after_confirmation_at: item.added_after_confirmation_at ?? (derivedAddedAfterConfirmation ? item.created_at ?? null : null),
          status: normalizedStatus,
          arrival_status: (item.arrival_status ?? "expected") as VesselOperationTrailerRecord["arrival_status"],
        };
      });

      const nextInspectionState: Record<string, TrailerInspectionState> = {};
      normalizedTrailers.forEach((item) => {
        const trailerTemperatures = temperaturesByTrailer.get(item.id) ?? [];
        const front = trailerTemperatures.find((row) => normalizeTemperatureReadingPoint(row.reading_point) === "front") ?? null;
        const rear = trailerTemperatures.find((row) => normalizeTemperatureReadingPoint(row.reading_point) === "rear") ?? null;

        if (!front && !rear) {
          return;
        }

        nextInspectionState[item.id] = {
          ...initialInspectionState,
          frontTemperature: front?.temperature_value?.toString() ?? "",
          rearTemperature: rear?.temperature_value?.toString() ?? "",
          notes: front?.notes ?? rear?.notes ?? "",
        };
      });

      setOperation(operationResult.data as VesselOperationRecord);
      setTrailers(sortVesselOperationTrailersForArrivals(normalizedTrailers));
      setInspectionByTrailer((current) => ({ ...current, ...nextInspectionState }));
    } catch (loadErr) {
      console.error("Unable to load vessel operation:", loadErr);
      setError("Unable to load vessel operation.");
    } finally {
      setIsLoading(false);
    }
  }, [operationId]);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      void loadOperation();
    }, 0);

    return () => window.clearTimeout(timeoutId);
  }, [loadOperation]);

  const operationStatus = getOperationStatus(operation);
  const isReadOnly = operationStatus === "completed";
  const editable = !isReadOnly;

  const summary = useMemo(() => computeVesselOperationSummary(trailers), [trailers]);
  const completionSummary = useMemo<CompletionSummary>(() => {
    const activeTrailers = trailers.filter(
      (item) =>
        item.arrival_status !== "cancelled" &&
        item.status !== "cancelled" &&
        item.arrival_status !== "no_show" &&
        item.status !== "no_show",
    );

    const totalTrailers = activeTrailers.length;
    const arrived = activeTrailers.filter((item) => item.arrival_status === "arrived").length;
    const inspected = activeTrailers.filter((item) => item.status === "inspected").length;
    const pendingInspection = activeTrailers.filter((item) => item.arrival_status === "arrived" && item.status !== "inspected").length;
    const notArrived = activeTrailers.filter((item) => item.arrival_status === "expected" || item.arrival_status === "available_for_arrival").length;
    const notDischarged = activeTrailers.filter((item) => item.arrival_status === "not_discharged" || item.status === "not_discharged").length;
    const cancelled = trailers.filter((item) => item.arrival_status === "cancelled" || item.status === "cancelled").length;
    const noShow = trailers.filter((item) => item.arrival_status === "no_show" || item.status === "no_show").length;
    const damages = activeTrailers.filter((item) => Boolean(item.has_damage)).length;
    const temperatureAlerts = activeTrailers.filter((item) => Boolean(item.has_temperature_alert)).length;

    return {
      totalTrailers,
      arrived,
      inspected,
      pendingInspection,
      notArrived,
      notDischarged,
      cancelled,
      noShow,
      damages,
      temperatureAlerts,
    };
  }, [trailers]);

  const planningReadiness = useMemo(() => getPlanningReadiness(trailers), [trailers]);
  const completionReadiness = useMemo(() => getCompletionReadiness(trailers), [trailers]);
  const workflowStep = useMemo(() => deriveVesselWorkflowStep(operation, trailers), [operation, trailers]);
  const sortedTrailers = useMemo(() => sortVesselOperationTrailersForArrivals(trailers), [trailers]);

  const existingTrailerNumbers = useMemo(
    () => new Set(trailers.map((item) => normalizeTrailerNumber(item.trailer_number))),
    [trailers],
  );

  const handleFieldChange = useCallback(<K extends keyof TrailerFormState>(field: K, value: TrailerFormState[K]) => {
    setFormState((current) => applyAddTrailerFieldChange(current, field, value));
  }, []);

  const getInspectionState = useCallback(
    (trailerId: string): TrailerInspectionState => inspectionByTrailer[trailerId] ?? initialInspectionState,
    [inspectionByTrailer],
  );

  const handleInspectionFieldChange = useCallback(
    <K extends keyof TrailerInspectionState>(trailerId: string, field: K, value: TrailerInspectionState[K]) => {
      setInspectionByTrailer((current) => ({
        ...current,
        [trailerId]: {
          ...(current[trailerId] ?? initialInspectionState),
          [field]: value,
        },
      }));
    },
    [],
  );

  const insertTrailers = useCallback(
    async (rows: InsertTrailerRow[], operatorName: string) => {
      if (!operation) return;

      const nowIso = new Date().toISOString();
      const isPostConfirmation = (operation.list_status ?? "draft") === "confirmed";
      const payload = rows.map((row) => ({
        vessel_operation_id: operation.id,
        trailer_number: row.trailer_number,
        ownership_type: row.ownership_type,
        trailer_source: row.trailer_source ?? null,
        external_company: row.external_company ?? null,
        planned_destination: row.planned_destination ?? "Compound",
        priority_reason: row.priority_reason ?? null,
        manifest_change_reason: row.manifest_change_reason ?? null,
        added_after_confirmation: row.added_after_confirmation ?? isPostConfirmation,
        added_after_confirmation_at: row.added_after_confirmation_at ?? (isPostConfirmation ? nowIso : null),
        added_after_confirmation_by: row.added_after_confirmation_by ?? (isPostConfirmation ? operatorName : null),
        customer: row.customer ?? null,
        booking_reference: row.booking_reference ?? null,
        full_load_for_customer: vesselTrailerFullLoadColumn(row),
        load_status: row.load_status ?? null,
        expected_front_temperature: row.expected_front_temperature ?? null,
        expected_rear_temperature: row.expected_rear_temperature ?? null,
        expected_temperature_unit: row.expected_temperature_unit ?? "C",
        temperature_required: row.temperature_required ?? null,
        priority_level: row.priority_level,
        status: "expected" as VesselTrailerStatus,
        arrival_status: isPostConfirmation ? "available_for_arrival" : "expected",
        planning_notes: row.notes ?? null,
        created_at: nowIso,
        updated_at: nowIso,
      }));

      const { error: insertError } = await supabase.from("vessel_operation_trailers").insert(payload);
      if (insertError) {
        logVesselSupabaseError("Insert vessel trailers failed", insertError);
        throw insertError;
      }

      for (const row of payload) {
        const { error: eventError } = await supabase.from("trailer_events").insert({
          trailer_id: null,
          trailer_number: row.trailer_number,
          event_type: "vessel_trailer_planned",
          event_description: `Trailer planned for vessel ${operation.vessel_name ?? "operation"}.`,
          old_value: null,
          new_value: row,
        });

        if (eventError) {
          logVesselSupabaseError("Insert vessel trailer event failed", eventError);
        }
      }
    },
    [operation],
  );

  const handleAddSingleTrailer = useCallback(async () => {
    if (isReadOnly) {
      setError("Trailer list is locked after completion.");
      return;
    }

    const trailerNumber = normalizeTrailerNumber(formState.trailerNumber);
    if (!trailerNumber) {
      setError("Trailer number is required.");
      return;
    }

    if (existingTrailerNumbers.has(trailerNumber)) {
      setError(`Trailer ${trailerNumber} already exists in this vessel operation.`);
      return;
    }

    const parsedFrontExpected = parseOptionalTemperatureInput(formState.expectedFrontTemperature);
    if (parsedFrontExpected.error) {
      setError(parsedFrontExpected.error);
      return;
    }

    const parsedRearExpected = parseOptionalTemperatureInput(formState.expectedRearTemperature);
    if (parsedRearExpected.error) {
      setError(parsedRearExpected.error);
      return;
    }

    const expectedTemperatureUnit = normalizeExpectedTemperatureUnit(formState.expectedTemperatureUnit);
    const ownershipType = formState.ownershipType;

    if (ownershipType === "unknown") {
      setError("Ownership is required before adding a trailer.");
      return;
    }

    if (!formState.plannedDestination.trim()) {
      setError("Planned destination is required.");
      return;
    }

    const resolvedWrite = resolveAddTrailerWrite(formState);
    if (!resolvedWrite.ok) {
      setError(resolvedWrite.error);
      return;
    }

    if (ownershipType === "outsourcing" && !resolvedWrite.write.customer && !formState.externalCompany.trim()) {
      setError("Outsourcing trailers require customer or external company.");
      return;
    }

    setIsSaving(true);
    setError(null);
    setSuccess(null);

    try {
      const operatorName = await resolveOperatorName();

      await insertTrailers([
        {
          trailer_number: trailerNumber,
          ownership_type: ownershipType,
          trailer_source: formState.trailerSource,
          external_company: formState.externalCompany.trim() || null,
          planned_destination: formState.plannedDestination.trim() || "Compound",
          priority_reason: formState.priorityReason.trim() || null,
          manifest_change_reason: formState.manifestChangeReason.trim() || null,
          customer: resolvedWrite.write.customer,
          booking_reference: resolvedWrite.write.booking_reference,
          full_load_for_customer: resolvedWrite.write.full_load_for_customer,
          load_status: resolvedWrite.write.load_status,
          expected_front_temperature: parsedFrontExpected.value,
          expected_rear_temperature: parsedRearExpected.value,
          expected_temperature_unit: expectedTemperatureUnit,
          temperature_required: parsedFrontExpected.value !== null ? String(parsedFrontExpected.value) : null,
          priority_level: formState.priorityLevel,
          notes: formState.notes.trim() || null,
        },
      ], operatorName);

      setFormState(initialTrailerForm);
      setSuccess((operation?.list_status ?? "draft") === "confirmed" ? "Trailer added after confirmation and queued for arrivals." : "Trailer added to vessel operation.");
      await loadOperation();
    } catch (saveErr) {
      console.error("Unable to add trailer:", saveErr);
      setError("Unable to add trailer.");
    } finally {
      setIsSaving(false);
    }
  }, [existingTrailerNumbers, formState, insertTrailers, isReadOnly, loadOperation, operation]);

  const handleBulkAdd = useCallback(async () => {
    if (isReadOnly) {
      setError("Trailer list is locked after completion.");
      return;
    }

    const trailerNumbers = bulkText
      .split(/\r?\n/)
      .map((line) => normalizeTrailerNumber(line))
      .filter(Boolean)
      .filter((value, index, all) => all.indexOf(value) === index);

    const newTrailerNumbers = trailerNumbers.filter((value) => !existingTrailerNumbers.has(value));

    if (newTrailerNumbers.length === 0) {
      setError("No new trailer numbers found in the bulk list.");
      return;
    }

    setIsSaving(true);
    setError(null);
    setSuccess(null);

    try {
      const operatorName = await resolveOperatorName();

      await insertTrailers(
        newTrailerNumbers.map((trailerNumber) => ({
          trailer_number: trailerNumber,
          ownership_type: "unknown",
          trailer_source: "unknown",
          planned_destination: "Compound",
          manifest_change_reason: (operation?.list_status ?? "draft") === "confirmed" ? "Bulk add after confirmation" : null,
          priority_level: "normal" as VesselPriorityLevel,
        })),
        operatorName,
      );
      setBulkTextState("");
      setSuccess((operation?.list_status ?? "draft") === "confirmed"
        ? `${newTrailerNumbers.length} trailer${newTrailerNumbers.length === 1 ? "" : "s"} added after confirmation.`
        : `${newTrailerNumbers.length} trailer${newTrailerNumbers.length === 1 ? "" : "s"} added.`);
      await loadOperation();
    } catch (saveErr) {
      console.error("Unable to add bulk trailer list:", saveErr);
      setError("Unable to add bulk trailer list.");
    } finally {
      setIsSaving(false);
    }
  }, [bulkText, existingTrailerNumbers, insertTrailers, isReadOnly, loadOperation, operation]);

  const handleTogglePriority = useCallback(
    async (trailer: VesselOperationTrailerRecord) => {
      if (isReadOnly) {
        setError("This operation is read-only.");
        return;
      }

      setActioningTrailerId(trailer.id);
      setError(null);
      setSuccess(null);

      try {
        const nextPriorityLevel: VesselPriorityLevel = trailer.priority_level === "priority" ? "normal" : "priority";
        const nowIso = new Date().toISOString();
        const { error: updateError } = await supabase
          .from("vessel_operation_trailers")
          .update({
            priority_level: nextPriorityLevel,
            updated_at: nowIso,
          })
          .eq("id", trailer.id);

        if (updateError) {
          logVesselSupabaseError("Update vessel trailer priority failed", updateError);
          throw updateError;
        }

        const operatorName = await resolveOperatorName();

        const { error: eventError } = await supabase.from("trailer_events").insert({
          trailer_id: trailer.trailer_id ?? null,
          trailer_number: trailer.trailer_number ?? null,
          event_type: "vessel_priority_updated",
          event_description: nextPriorityLevel === "priority" ? "Trailer marked as priority." : "Trailer marked as no priority.",
          old_value: {
            vessel_trailer_id: trailer.id,
            priority_level: trailer.priority_level ?? "normal",
          },
          new_value: {
            vessel_trailer_id: trailer.id,
            priority_level: nextPriorityLevel,
          },
        });

        if (eventError) {
          logVesselSupabaseError("Insert vessel priority event failed", eventError);
        }

        await createTrailerActivity({
          trailerId: trailer.trailer_id ?? null,
          trailerNumber: trailer.trailer_number ?? trailer.id,
          eventType: "operational_status_changed",
          eventTitle: nextPriorityLevel === "priority" ? "Priority set" : "Priority removed",
          eventDescription: nextPriorityLevel === "priority" ? "Trailer marked as priority." : "Trailer marked as no priority.",
          sourceModule: "vessel",
          sourceRecordId: trailer.id,
          previousStatus: trailer.priority_level ?? "normal",
          newStatus: nextPriorityLevel,
          metadata: {
            vessel_operation_id: trailer.vessel_operation_id,
            vessel_trailer_id: trailer.id,
          },
          performedBy: operatorName,
          createdAt: nowIso,
        });

        await loadOperation();
        setSuccess(`Priority updated for ${trailer.trailer_number ?? "trailer"}.`);
      } catch (priorityErr) {
        console.error("Unable to update trailer priority:", priorityErr);
        setError("Unable to update trailer priority.");
      } finally {
        setActioningTrailerId(null);
      }
    },
    [isReadOnly, loadOperation],
  );

  const handleRemoveTrailer = useCallback(
    async (trailer: VesselOperationTrailerRecord) => {
      if (isReadOnly) {
        setError("Trailer list is locked after completion.");
        return;
      }

      const isConfirmed = (operation?.list_status ?? "draft") === "confirmed";
      const hasOperationalHistory =
        Boolean(trailer.arrival_record_id) ||
        Boolean(trailer.inspection_started_at) ||
        Boolean(trailer.inspection_completed_at) ||
        trailer.status === "inspected";

      if (hasOperationalHistory) {
        setError("Cannot remove a trailer after arrival/inspection history exists.");
        return;
      }

      const confirmed = window.confirm(
        isConfirmed
          ? `Mark trailer ${trailer.trailer_number ?? ""} as Not Discharged and keep audit history?`
          : `Remove trailer ${trailer.trailer_number ?? ""} from this vessel operation?`,
      );
      if (!confirmed) return;

      setActioningTrailerId(trailer.id);
      setError(null);

      try {
        if (isConfirmed) {
          const reason = window.prompt("Reason for removing from manifest:", trailer.manifest_change_reason ?? "") ?? "";
          const nowIso = new Date().toISOString();
          const { error: updateError } = await supabase
            .from("vessel_operation_trailers")
            .update({
              status: "not_arrived",
              arrival_status: "not_discharged",
              manifest_change_reason: reason.trim() || "Removed from manifest",
              updated_at: nowIso,
            })
            .eq("id", trailer.id)
            .in("arrival_status", ["expected", "available_for_arrival"]);

          if (updateError) {
            logVesselSupabaseError("Mark vessel trailer not discharged failed", updateError);
            throw updateError;
          }
        } else {
          const { error: deleteError } = await supabase.from("vessel_operation_trailers").delete().eq("id", trailer.id);
          if (deleteError) {
            logVesselSupabaseError("Delete vessel trailer failed", deleteError);
            throw deleteError;
          }
        }

        await loadOperation();
        setSuccess(isConfirmed
          ? `Trailer ${trailer.trailer_number ?? ""} marked as Not Discharged.`
          : `Trailer ${trailer.trailer_number ?? ""} removed.`);
      } catch (deleteErr) {
        console.error("Unable to remove trailer:", deleteErr);
        setError("Unable to remove trailer.");
      } finally {
        setActioningTrailerId(null);
      }
    },
    [isReadOnly, loadOperation, operation],
  );

  const handleConfirmList = useCallback(async () => {
    if (!operation) return;

    if ((operation.list_status ?? "draft") === "confirmed") {
      setSuccess("Expected arrival list is already confirmed.");
      return;
    }

    if (!planningReadiness.canConfirmList) {
      setError("Planning is incomplete. Complete required fields before confirming the list.");
      return;
    }

    const confirmed = window.confirm("Confirm trailer list? You can still add extra trailers later with Added After Confirmation tracking.");
    if (!confirmed) return;

    setIsSaving(true);
    setError(null);
    setSuccess(null);

    try {
      const operatorName = await resolveOperatorName();

      const { error: confirmError } = await supabase.rpc("confirm_vessel_operation_list", {
        p_vessel_operation_id: operation.id,
        p_confirmed_by: operatorName,
      });

      if (confirmError) {
        logVesselSupabaseError("Confirm trailer list via RPC failed", confirmError);
        throw confirmError;
      }

      const { error: eventError } = await supabase.from("trailer_events").insert({
        trailer_id: null,
        trailer_number: operation.vessel_name ?? operation.sailing_reference ?? "Vessel Operation",
        event_type: "vessel_expected_list_confirmed",
        event_description: "Expected arrival list confirmed.",
        new_value: {
          vessel_operation_id: operation.id,
          confirmed_by: operatorName,
        },
      });

      if (eventError) {
        logVesselSupabaseError("Insert expected list confirmation event failed", eventError);
      }

      setSuccess("Trailer list confirmed.");
      await loadOperation();
    } catch (listErr) {
      console.error("Unable to confirm trailer list:", listErr);
      setError(buildConfirmTrailerListOperatorError(listErr));
    } finally {
      setIsSaving(false);
    }
  }, [loadOperation, operation, planningReadiness.canConfirmList]);

  const handleMarkArrived = useCallback(
    async (trailer: VesselOperationTrailerRecord) => {
      if (operationStatus !== "confirmed") {
        setError("Only confirmed operations can register arrivals.");
        return;
      }

      if (trailer.arrival_status === "arrived" || trailer.status === "arrived" || trailer.status === "inspected") {
        setError("Arrival already confirmed for this trailer.");
        return;
      }

      setActioningTrailerId(trailer.id);
      setError(null);
      setSuccess(null);

      try {
        const nowIso = new Date().toISOString();
        const operatorName = await resolveOperatorName();
        const discharged = await markVesselTrailerDischarged({
          supabase,
          vesselTrailerId: trailer.id,
          operatorName,
          dischargedAt: nowIso,
          sourceModule: "vessel",
        });

        if (discharged.alreadyDischarged) {
          setError("Arrival is no longer available for this trailer.");
          return;
        }

        const dischargedAt = discharged.dischargedAt ?? nowIso;
        setSuccess(`Arrival confirmed for ${trailer.trailer_number ?? "trailer"}.`);
        setTrailers((current) =>
          sortVesselOperationTrailersForArrivals(
            current.map((item) =>
              item.id === trailer.id
                ? {
                    ...item,
                    status: "arrived",
                    arrival_status: "arrived",
                    discharged_at: dischargedAt,
                    arrived_at: item.arrived_at ?? dischargedAt,
                    arrival_confirmed_at: item.arrival_confirmed_at ?? dischargedAt,
                    arrival_confirmed_by: operatorName,
                    updated_at: nowIso,
                  }
                : item,
            ),
          ),
        );
        await loadOperation();
      } catch (arrivalErr) {
        console.error("Unable to confirm arrival:", arrivalErr);
        setError("Unable to confirm arrival.");
      } finally {
        setActioningTrailerId(null);
      }
    },
    [loadOperation, operationStatus],
  );

  const handleSetTrailerOutcome = useCallback(
    async (trailer: VesselOperationTrailerRecord, outcome: "cancelled" | "no_show") => {
      if (isReadOnly) {
        setError("Trailer list is locked after completion.");
        return;
      }

      const alreadySet = trailer.arrival_status === outcome;
      if (alreadySet) {
        setSuccess(`${trailer.trailer_number ?? "Trailer"} is already marked ${outcome === "cancelled" ? "Cancelled" : "No Show"}.`);
        return;
      }

      const hasOperationalHistory =
        Boolean(trailer.arrival_record_id) ||
        Boolean(trailer.inspection_started_at) ||
        Boolean(trailer.inspection_completed_at) ||
        trailer.status === "inspected";

      if (hasOperationalHistory) {
        setError("Cannot apply this outcome after arrival/inspection history exists.");
        return;
      }

      const reason = window.prompt(`Reason for ${outcome === "cancelled" ? "cancellation" : "no show"}:`, trailer.manifest_change_reason ?? "") ?? "";

      setActioningTrailerId(trailer.id);
      setError(null);
      setSuccess(null);

      try {
        const nowIso = new Date().toISOString();
        const operatorName = await resolveOperatorName();

        const updatePayload = outcome === "cancelled"
          ? {
              status: "not_arrived" as VesselTrailerStatus,
              arrival_status: "cancelled" as VesselOperationTrailerRecord["arrival_status"],
              cancelled_at: nowIso,
              cancelled_by: operatorName,
              cancellation_reason: reason.trim() || null,
              no_show_at: null,
              no_show_by: null,
              no_show_reason: null,
              manifest_change_reason: reason.trim() || trailer.manifest_change_reason || "Cancelled",
              updated_at: nowIso,
            }
          : {
              status: "not_arrived" as VesselTrailerStatus,
              arrival_status: "no_show" as VesselOperationTrailerRecord["arrival_status"],
              no_show_at: nowIso,
              no_show_by: operatorName,
              no_show_reason: reason.trim() || null,
              cancelled_at: null,
              cancelled_by: null,
              cancellation_reason: null,
              manifest_change_reason: reason.trim() || trailer.manifest_change_reason || "No Show",
              updated_at: nowIso,
            };

        const { error: updateError } = await supabase
          .from("vessel_operation_trailers")
          .update(updatePayload as never)
          .eq("id", trailer.id)
          .in("arrival_status", ["expected", "available_for_arrival", "cancelled", "no_show"]);

        if (updateError) {
          logVesselSupabaseError("Set trailer outcome failed", updateError);
          throw updateError;
        }

        const eventType = outcome === "cancelled" ? "vessel_trailer_cancelled" : "vessel_trailer_no_show";
        const eventTitle = outcome === "cancelled" ? "Trailer marked cancelled" : "Trailer marked no show";
        await supabase.from("trailer_events").insert({
          trailer_id: trailer.trailer_id ?? null,
          trailer_number: trailer.trailer_number ?? null,
          event_type: eventType,
          event_description: reason.trim()
            ? `${eventTitle}. Reason: ${reason.trim()}`
            : `${eventTitle}.`,
          old_value: {
            vessel_trailer_id: trailer.id,
            arrival_status: trailer.arrival_status,
            status: trailer.status,
          },
          new_value: {
            vessel_trailer_id: trailer.id,
            arrival_status: outcome,
            status: "not_arrived",
            reason: reason.trim() || null,
          },
        });

        await createTrailerActivity({
          trailerId: trailer.trailer_id ?? null,
          trailerNumber: trailer.trailer_number ?? trailer.id,
          eventType: "operational_status_changed",
          eventTitle,
          eventDescription: reason.trim() ? `${eventTitle}. Reason: ${reason.trim()}` : eventTitle,
          sourceModule: "vessel",
          sourceRecordId: trailer.id,
          previousStatus: trailer.arrival_status ?? trailer.status,
          newStatus: outcome,
          metadata: {
            vessel_operation_id: trailer.vessel_operation_id,
            vessel_trailer_id: trailer.id,
            reason: reason.trim() || null,
          },
          performedBy: operatorName,
          createdAt: nowIso,
        });

        await loadOperation();
        setSuccess(`${trailer.trailer_number ?? "Trailer"} marked ${outcome === "cancelled" ? "Cancelled" : "No Show"}.`);
      } catch (outcomeErr) {
        console.error("Unable to set trailer outcome:", outcomeErr);
        setError("Unable to update trailer outcome.");
      } finally {
        setActioningTrailerId(null);
      }
    },
    [isReadOnly, loadOperation],
  );

  const handleUndoTrailerOutcome = useCallback(
    async (trailer: VesselOperationTrailerRecord, outcome: "cancelled" | "no_show") => {
      if (isReadOnly) {
        setError("Trailer list is locked after completion.");
        return;
      }

      if (trailer.arrival_status !== outcome) {
        setSuccess(`${trailer.trailer_number ?? "Trailer"} is already pending arrival.`);
        return;
      }

      const hasOperationalHistory =
        Boolean(trailer.arrival_record_id) ||
        Boolean(trailer.inspection_started_at) ||
        Boolean(trailer.inspection_completed_at) ||
        trailer.status === "inspected";

      if (hasOperationalHistory) {
        setError("Cannot undo this outcome after arrival/inspection history exists.");
        return;
      }

      setActioningTrailerId(trailer.id);
      setError(null);
      setSuccess(null);

      try {
        const nowIso = new Date().toISOString();
        const operatorName = await resolveOperatorName();
        const nextArrivalStatus = (operation?.list_status ?? "draft") === "confirmed" ? "available_for_arrival" : "expected";

        const { error: updateError } = await supabase
          .from("vessel_operation_trailers")
          .update({
            status: "expected",
            arrival_status: nextArrivalStatus,
            cancelled_at: null,
            cancelled_by: null,
            cancellation_reason: null,
            no_show_at: null,
            no_show_by: null,
            no_show_reason: null,
            updated_at: nowIso,
          } as never)
          .eq("id", trailer.id)
          .eq("arrival_status", outcome);

        if (updateError) {
          logVesselSupabaseError("Undo trailer outcome failed", updateError);
          throw updateError;
        }

        const eventType = outcome === "cancelled" ? "vessel_trailer_cancelled_undo" : "vessel_trailer_no_show_undo";
        const eventTitle = outcome === "cancelled" ? "Cancelled undone" : "No Show undone";

        await supabase.from("trailer_events").insert({
          trailer_id: trailer.trailer_id ?? null,
          trailer_number: trailer.trailer_number ?? null,
          event_type: eventType,
          event_description: `${eventTitle} from vessel operation list.`,
          old_value: {
            vessel_trailer_id: trailer.id,
            arrival_status: trailer.arrival_status,
            status: trailer.status,
          },
          new_value: {
            vessel_trailer_id: trailer.id,
            arrival_status: nextArrivalStatus,
            status: "expected",
          },
        });

        await createTrailerActivity({
          trailerId: trailer.trailer_id ?? null,
          trailerNumber: trailer.trailer_number ?? trailer.id,
          eventType: "operational_status_changed",
          eventTitle,
          eventDescription: "Trailer restored to pending arrival.",
          sourceModule: "vessel",
          sourceRecordId: trailer.id,
          previousStatus: trailer.arrival_status ?? trailer.status,
          newStatus: nextArrivalStatus,
          metadata: {
            vessel_operation_id: trailer.vessel_operation_id,
            vessel_trailer_id: trailer.id,
          },
          performedBy: operatorName,
          createdAt: nowIso,
        });

        await loadOperation();
        setSuccess(`${trailer.trailer_number ?? "Trailer"} restored to pending arrival.`);
      } catch (undoErr) {
        console.error("Unable to undo trailer outcome:", undoErr);
        setError("Unable to undo trailer outcome.");
      } finally {
        setActioningTrailerId(null);
      }
    },
    [isReadOnly, loadOperation, operation],
  );

  const executeCancellationAction = useCallback(async (
    trailer: VesselOperationTrailerRecord,
    actionType: "MARK_CANCELLED" | "UNDO_CANCELLED",
    reason?: string,
  ) => {
    if (isReadOnly) {
      setError("Trailer list is locked after completion.");
      return;
    }

    setActioningTrailerId(trailer.id);
    setError(null);
    setSuccess(null);

    try {
      const sessionResult = await supabase.auth.getSession();
      const accessToken = sessionResult.data.session?.access_token;
      if (!accessToken) {
        throw new Error("Authentication session not available.");
      }

      const response = await fetch("/api/mobile-actions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          action: {
            actionType,
            payload: {
              vesselTrailerId: trailer.id,
              trailerNumber: trailer.trailer_number ?? undefined,
              ...(actionType === "MARK_CANCELLED" ? { reason: reason?.trim() || null } : {}),
            },
          },
        }),
      });

      const result = (await response.json()) as { error?: string; message?: string; status?: string; conflict?: { message?: string } | null };
      if (!response.ok || result.status === "failed" || result.status === "conflict") {
        throw new Error(result.conflict?.message ?? result.error ?? result.message ?? "Unable to update trailer cancellation.");
      }

      await loadOperation();
      setSuccess(result.message ?? (actionType === "MARK_CANCELLED" ? "Trailer marked Cancelled." : "Trailer restored to pending arrival."));
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "Unable to update trailer cancellation.");
      await loadOperation();
    } finally {
      setActioningTrailerId(null);
    }
  }, [isReadOnly, loadOperation]);

  const handleMarkCancelled = useCallback(async (trailer: VesselOperationTrailerRecord, reason: string) => {
    await executeCancellationAction(trailer, "MARK_CANCELLED", reason);
  }, [executeCancellationAction]);

  const handleMarkNoShow = useCallback(async (trailer: VesselOperationTrailerRecord) => {
    await handleSetTrailerOutcome(trailer, "no_show");
  }, [handleSetTrailerOutcome]);

  const handleUndoCancelled = useCallback(async (trailer: VesselOperationTrailerRecord) => {
    await executeCancellationAction(trailer, "UNDO_CANCELLED");
  }, [executeCancellationAction]);

  const handleUndoNoShow = useCallback(async (trailer: VesselOperationTrailerRecord) => {
    await handleUndoTrailerOutcome(trailer, "no_show");
  }, [handleUndoTrailerOutcome]);

  const handleSaveInspection = useCallback(
    async (trailer: VesselOperationTrailerRecord) => {
      if (!operation || operationStatus !== "confirmed") {
        setError("Boat check is available only while operation is confirmed.");
        return;
      }

      if (!(trailer.status === "arrived" || trailer.status === "inspected")) {
        setError("Only arrived trailers can be inspected.");
        return;
      }

      const inspection = inspectionByTrailer[trailer.id] ?? initialInspectionState;
      const frontTemperature = parseNumeric(inspection.frontTemperature);
      const rearTemperature = parseNumeric(inspection.rearTemperature);
      const expectedFrontTemperature = resolveExpectedFrontTemperature(trailer);
      const expectedRearTemperature = resolveExpectedRearTemperature(trailer);
      const expectedTemperatureUnit = normalizeExpectedTemperatureUnit(trailer.expected_temperature_unit);
      const hasLegacyExpectedRange = Boolean(trailer.temperature_required?.trim()) && expectedFrontTemperature === null;

      if (expectedFrontTemperature !== null && frontTemperature === null) {
        setError("Front temperature is required for this trailer.");
        return;
      }

      if (expectedRearTemperature !== null && rearTemperature === null) {
        setError("Rear temperature is required for this trailer.");
        return;
      }

      if (hasLegacyExpectedRange && frontTemperature === null) {
        setError("Front temperature is required for this trailer.");
        return;
      }

      if (inspection.damage === "yes" && !inspection.damageDescription.trim()) {
        setError("Damage description is required when damage is marked as yes.");
        return;
      }

      const normalizedTrailerNumber = normalizeTrailerNumber(trailer.trailer_number);
      if (inspection.photos.length > 0 && (!trailer.id || !normalizedTrailerNumber)) {
        setError("Photo upload is blocked because this trailer has no valid trailer number.");
        return;
      }

      setActioningTrailerId(trailer.id);
      setError(null);
      setSuccess(null);
      setEmailWarning(null);

      try {
        const nowIso = new Date().toISOString();
        const temperatureTolerance = getTemperatureToleranceSettingsFromStorage();

        const frontOut = hasLegacyExpectedRange
          ? getTemperatureOutOfRange(frontTemperature, trailer.temperature_required)
          : isTemperatureOutOfRange(frontTemperature, expectedFrontTemperature, temperatureTolerance);
        const rearOut = isTemperatureOutOfRange(rearTemperature, expectedRearTemperature, temperatureTolerance);

        const { error: deleteTemperatureError } = await supabase
          .from("vessel_inspection_temperatures")
          .delete()
          .eq("vessel_trailer_id", trailer.id)
          .in("reading_point", ["front", "rear", "Front", "Rear"]);

        if (deleteTemperatureError) {
          throw deleteTemperatureError;
        }

        const temperaturePayload = [
          {
            vessel_trailer_id: trailer.id,
            trailer_id: trailer.trailer_id ?? null,
            trailer_number: trailer.trailer_number ?? null,
            temperature_value: frontTemperature,
            temperature_unit: expectedTemperatureUnit,
            reading_point: "front",
            notes: inspection.notes.trim() || null,
            is_out_of_range: frontOut,
            recorded_at: nowIso,
            recorded_by: "TrailerHub User",
          },
          {
            vessel_trailer_id: trailer.id,
            trailer_id: trailer.trailer_id ?? null,
            trailer_number: trailer.trailer_number ?? null,
            temperature_value: rearTemperature,
            temperature_unit: expectedTemperatureUnit,
            reading_point: "rear",
            notes: inspection.notes.trim() || null,
            is_out_of_range: rearOut,
            recorded_at: nowIso,
            recorded_by: "TrailerHub User",
          },
        ];

        const { error: temperatureError } = await supabase.from("vessel_inspection_temperatures").insert(temperaturePayload as never);
        if (temperatureError) {
          throw temperatureError;
        }

        const { error: damagePersistError } = await persistVesselInspectionDamage(supabase, {
          vesselTrailerId: trailer.id,
          vesselOperationId: trailer.vessel_operation_id ?? operation.id,
          trailerId: trailer.trailer_id ?? null,
          trailerNumber: trailer.trailer_number ?? null,
          hasDamage: inspection.damage === "yes",
          damageType: inspection.damageType,
          damageLocation: inspection.damageLocation,
          severity: inspection.overallCondition === "attention_required" ? "moderate" : "minor",
          description: inspection.damageDescription,
          recordedAt: nowIso,
          recordedBy: "TrailerHub User",
        });

        if (damagePersistError) {
          console.error("Boat check damage persist Supabase error", {
            error: damagePersistError,
            message: damagePersistError.message,
          });
          throw damagePersistError;
        }

        if (inspection.photos.length > 0) {
          const {
            data: { session },
          } = await supabase.auth.getSession();
          const uploadedBy = session?.user?.email?.trim() || session?.user?.id || null;

          for (const photo of inspection.photos) {
            await saveVesselInspectionPhoto({
              vesselTrailerId: trailer.id,
              vesselOperationId: operation.id,
              trailerId: trailer.trailer_id ?? null,
              trailerNumber: normalizedTrailerNumber,
              file: photo,
              category: "Boat Check",
              description: inspection.notes.trim() || null,
              uploadedBy: uploadedBy ?? "TrailerHub User",
            });
          }
        }

        const hasTemperatureAlert = frontOut || rearOut;
        const { error: trailerUpdateError } = await supabase
          .from("vessel_operation_trailers")
          .update({
            status: "inspected",
            inspection_completed_at: nowIso,
            planning_notes: inspection.notes.trim() || trailer.planning_notes || null,
            has_damage: inspection.damage === "yes",
            has_temperature_alert: hasTemperatureAlert,
            updated_at: nowIso,
          })
          .eq("id", trailer.id);

        if (trailerUpdateError) {
          throw trailerUpdateError;
        }

        const emailStatus = inspection.damage === "yes"
          ? await requestAutomaticDamageReport({
              operationId: operation.id,
              vesselTrailerId: trailer.id,
            })
          : "not_attempted";
        setEmailWarning(inspectionEmailWarning(emailStatus));

        setInspectionByTrailer((current) => ({
          ...current,
          [trailer.id]: initialInspectionState,
        }));

        setSuccess(`Boat check saved for ${trailer.trailer_number ?? "trailer"}.`);
        await loadOperation();
      } catch (inspectionErr) {
        console.error("Unable to save inspection:", inspectionErr);
        setError("Unable to save boat check.");
      } finally {
        setActioningTrailerId(null);
      }
    },
    [inspectionByTrailer, loadOperation, operation, operationStatus],
  );

  const handleCompleteOperation = useCallback(async () => {
    if (!operation || operationStatus !== "confirmed") {
      setError("Only confirmed operations can be completed.");
      return;
    }

    if (completionSummary.totalTrailers === 0) {
      setError("Cannot complete operation with no trailers.");
      return;
    }

    if (!completionReadiness.canComplete) {
      setError("Complete Discharge and Checks is blocked. Review incomplete trailers and mandatory checks.");
      return;
    }

    const confirmation = window.confirm(
      `Complete boat operation?\n\nTotal Trailers: ${completionSummary.totalTrailers}\nArrived: ${completionSummary.arrived}\nInspected: ${completionSummary.inspected}\nPending inspection: ${completionSummary.pendingInspection}\nNot arrived: ${completionSummary.notArrived}\nCancelled: ${completionSummary.cancelled}\nNo show: ${completionSummary.noShow}\nDamages: ${completionSummary.damages}\nTemperature alerts: ${completionSummary.temperatureAlerts}`,
    );

    if (!confirmation) {
      return;
    }

    setIsCompleting(true);
    setError(null);
    setSuccess(null);

    try {
      const nowIso = new Date().toISOString();
      const operatorName = await resolveOperatorName();

      const { error: markNotArrivedError } = await supabase
        .from("vessel_operation_trailers")
        .update({
          arrival_status: "not_discharged",
          updated_at: nowIso,
        })
        .eq("vessel_operation_id", operation.id)
        .in("arrival_status", ["expected", "available_for_arrival"]);

      if (markNotArrivedError) {
        console.error("Complete operation trailer update Supabase error", {
          message: markNotArrivedError.message,
          details: markNotArrivedError.details,
          hint: markNotArrivedError.hint,
          code: markNotArrivedError.code,
        });
        logVesselSupabaseError("Complete operation trailer update failed", markNotArrivedError);
        throw markNotArrivedError;
      }

      const completePayload = {
        status: "completed",
        completed_at: nowIso,
        completed_by: operatorName,
        final_locked_at: nowIso,
        updated_at: nowIso,
      };

      const { error: completeError } = await supabase
        .from("vessel_operations")
        .update(completePayload)
        .eq("id", operation.id);

      if (completeError) {
        console.error("Complete operation update Supabase error", {
          message: completeError.message,
          details: completeError.details,
          hint: completeError.hint,
          code: completeError.code,
        });
        logVesselSupabaseError("Complete operation update failed", completeError);
        throw completeError;
      }

      setSuccess("Boat operation completed. This operation is now read-only.");
      await loadOperation();
    } catch (completeErr) {
      console.error("Unable to complete operation:", completeErr);
      setError("Unable to complete operation.");
    } finally {
      setIsCompleting(false);
    }
  }, [completionReadiness.canComplete, completionSummary, loadOperation, operation, operationStatus]);

  const setBulkText = useCallback((value: string) => {
    setBulkTextState(value);
  }, []);

  const handleSaveOperationalNotes = useCallback(async (notes: string) => {
    if (!operation || isSavingOperationalNotes) {
      return;
    }

    setIsSavingOperationalNotes(true);
    setError(null);
    setSuccess(null);

    try {
      await saveVesselOperationNotes(supabase, operation.id, notes);

      setSuccess("Operational notes saved.");
      await loadOperation();
    } catch (saveErr) {
      console.error("Unable to save operational notes:", saveErr);
      setError("Unable to save operational notes.");
    } finally {
      setIsSavingOperationalNotes(false);
    }
  }, [isSavingOperationalNotes, loadOperation, operation]);

  const dismissEmailWarning = useCallback(() => {
    setEmailWarning(null);
  }, []);

  const dismissSuccess = useCallback(() => {
    setSuccess(null);
  }, []);

  return {
    operation,
    operationStatus,
    workflowStep,
    trailers,
    sortedTrailers,
    summary,
    completionSummary,
    planningReadiness,
    completionReadiness,
    editable,
    isReadOnly,
    isLoading,
    isSaving,
    isCompleting,
    actioningTrailerId,
    error,
    success,
    emailWarning,
    dismissSuccess,
    dismissEmailWarning,
    formState,
    inspectionByTrailer,
    bulkText,
    setBulkText,
    getInspectionState,
    handleFieldChange,
    handleInspectionFieldChange,
    handleAddSingleTrailer,
    handleBulkAdd,
    handleTogglePriority,
    handleRemoveTrailer,
    handleConfirmList,
    handleMarkArrived,
    handleMarkCancelled,
    handleMarkNoShow,
    handleUndoCancelled,
    handleUndoNoShow,
    handleSaveInspection,
    handleSaveOperationalNotes,
    handleCompleteOperation,
    reloadOperation: loadOperation,
    isSavingOperationalNotes,
  };
}
