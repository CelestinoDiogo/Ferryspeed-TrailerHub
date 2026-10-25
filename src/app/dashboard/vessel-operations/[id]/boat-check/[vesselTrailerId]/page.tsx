"use client";

import Image from "next/image";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SuccessToast } from "@/components/common/success-toast";
import { DamageEmailSendControls } from "@/components/vessel/damage-email-send-controls";
import { InsuranceDamageFormLoader } from "@/components/vessel/insurance-damage-form-loader";
import { supabase } from "@/lib/supabase";
import {
  buildVesselSupabaseErrorMessage,
  formatVesselDateTime,
  getVesselInspectionNavigationTrailers,
  getVesselInspectionProgressLabel,
  getVesselInspectionProgressState,
  getVesselPriorityClass,
  getVesselPriorityLabel,
  getVesselTrailerStatusClass,
  logVesselSupabaseError,
  normalizeTrailerNumber,
  normalizeExpectedTemperatureUnit,
  resolveExpectedFrontTemperature,
  resolveExpectedRearTemperature,
  type SupabaseErrorLike,
  type VesselInspectionDamageRecord,
  type VesselInspectionPhotoRecord,
  type VesselInspectionTemperatureRecord,
  type VesselOperationRecord,
  type VesselOperationTrailerRecord,
} from "@/lib/vessel-operations";
import {
  resolveInspectionPhotoPreviewUrl,
  saveVesselInspectionPhoto,
  VESSEL_INSPECTION_PHOTO_BUCKET,
  VESSEL_INSPECTION_PHOTO_INPUT_ACCEPT,
} from "@/lib/vessel-inspection-photos";
import {
  evaluateTemperatureStatus,
  getAcceptedTemperatureRange,
  getTemperatureStatusLabel,
  getTemperatureToleranceSettingsFromStorage,
  isTemperatureOutOfRange,
  TEMPERATURE_TOLERANCE_STORAGE_KEY,
  type TemperatureStatus,
  type TemperatureToleranceSettings,
} from "@/lib/temperature-tolerance";
import {
  damagedInspectionInsuranceGate,
  inspectionDamageClearance,
  INSURANCE_DAMAGE_CLEAR_BLOCKED_MESSAGE,
  insuranceDamageReportPath,
  readInsuranceDamageReportStatus,
  type InsuranceDamageReportStatus,
} from "@/lib/operations/insurance-damage-report";
import {
  LIVE_VESSEL_INSPECTION_DAMAGE_SEVERITIES,
  normalizeInspectionDamageSeverity,
  persistVesselInspectionDamage,
} from "@/lib/operations/persist-inspection-damage";
import { createTrailerActivity } from "@/lib/trailer-activity";
import { appendDamageEmailNotice, type DamageReportDeliveryState } from "@/lib/reports/damage-email-status";
import { requestAutomaticDamageReport } from "@/lib/reports/request-automatic-damage-report";

type PhotoView = VesselInspectionPhotoRecord & { previewUrl?: string | null };
type SelectedInspectionPhoto = {
  id: string;
  file: File;
  previewUrl: string;
  source: "camera" | "upload";
};

type TrailerNavigationItem = {
  id: string;
  trailer_number: string | null;
  created_at: string | null;
  arrival_status?: string | null;
  status?: string | null;
  discharged_at?: string | null;
  arrival_record_id?: string | null;
  inspection_started_at?: string | null;
  inspection_completed_at?: string | null;
};

type DamageChoice = "no" | "yes";

type OverallCondition = "good" | "attention_required";

const DAMAGE_TYPES = ["Dent", "Scratch", "Broken Light", "Door Damage", "Curtain Damage", "Tyre Damage", "Tail Lift Damage", "Other"];
const DAMAGE_LOCATIONS = ["Front", "Rear", "Left Side", "Right Side", "Roof", "Undercarriage", "Interior", "Other"];
const DAMAGE_SEVERITY_LABELS: Record<(typeof LIVE_VESSEL_INSPECTION_DAMAGE_SEVERITIES)[number], string> = {
  minor: "Minor",
  moderate: "Moderate",
  major: "Major",
  critical: "Critical",
};

const MAX_PHOTO_SIZE = 10 * 1024 * 1024;
const INSPECTION_PHOTO_BUCKET = VESSEL_INSPECTION_PHOTO_BUCKET;
const ACCEPTED_PHOTO_INPUT_ACCEPT = VESSEL_INSPECTION_PHOTO_INPUT_ACCEPT;
const ACCEPTED_PHOTO_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

const normalizeReadingPoint = (value?: string | null) => (value ?? "").trim().toLowerCase();

const parseNumber = (value: string) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const parseTemperatureRange = (value?: string | null) => {
  if (!value?.trim()) {
    return null;
  }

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

const isOutOfConfiguredRange = (value: number | null, configuredRange?: string | null) => {
  if (value === null) {
    return false;
  }

  const range = parseTemperatureRange(configuredRange);
  if (!range) {
    return false;
  }

  return value < range.min || value > range.max;
};

const sanitizeFileName = (name: string) => name.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
const buildSelectedPhotoId = (file: File) => `${file.name}:${file.size}:${file.lastModified}`;

const normalizePhotoMimeType = (value?: string | null) => {
  const normalized = (value ?? "").trim().toLowerCase();
  if (normalized === "image/jpg") {
    return "image/jpeg";
  }
  return normalized;
};

const isAcceptedPhotoMimeType = (file: File) => ACCEPTED_PHOTO_MIME_TYPES.has(normalizePhotoMimeType(file.type));

const isStorageConfigurationError = (errorMessage: string) => {
  const lower = errorMessage.toLowerCase();
  return lower.includes("bucket") || lower.includes("storage") || lower.includes("not found") || lower.includes("no such");
};

const asSupabaseErrorLike = (error: unknown) => error as SupabaseErrorLike;

const loadInspectionPhotoRows = async (targetVesselTrailerId: string) => {
  const baseSelect = "id, trailer_id, trailer_number, vessel_operation_id, category, storage_path, file_name, description, uploaded_at, uploaded_by";
  return supabase
    .from("vessel_inspection_photos")
    .select(baseSelect)
    .eq("vessel_trailer_id", targetVesselTrailerId)
    .order("uploaded_at", { ascending: false });
};

const resolveSafeReturnTo = (value: string | null, fallback: string) => {
  const candidate = value?.trim();
  if (candidate && candidate.startsWith("/") && !candidate.startsWith("//")) {
    return candidate;
  }

  return fallback;
};

function VesselInspectionPageContent() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const operationId = typeof params?.id === "string" ? params.id : "";
  const vesselTrailerId = typeof params?.vesselTrailerId === "string" ? params.vesselTrailerId : "";
  const returnTo = resolveSafeReturnTo(searchParams.get("returnTo"), `/dashboard/vessel-operations/${operationId}`);
  const isReviewMode = searchParams.get("mode") === "review";

  const [operation, setOperation] = useState<VesselOperationRecord | null>(null);
  const [trailer, setTrailer] = useState<VesselOperationTrailerRecord | null>(null);
  const [temperatures, setTemperatures] = useState<VesselInspectionTemperatureRecord[]>([]);
  const [damageRecord, setDamageRecord] = useState<VesselInspectionDamageRecord | null>(null);
  const [insuranceReportStatus, setInsuranceReportStatus] = useState<InsuranceDamageReportStatus | null>(null);
  const [photos, setPhotos] = useState<PhotoView[]>([]);
  const [trailerNavigation, setTrailerNavigation] = useState<TrailerNavigationItem[]>([]);
  const [receptionConfirmedAt, setReceptionConfirmedAt] = useState<string | null>(null);
  const [temperatureTolerance, setTemperatureTolerance] = useState<TemperatureToleranceSettings>(getTemperatureToleranceSettingsFromStorage);

  const [overallCondition, setOverallCondition] = useState<OverallCondition>("good");
  const [frontTemperature, setFrontTemperature] = useState("");
  const [rearTemperature, setRearTemperature] = useState("");
  const [frontAlertManual, setFrontAlertManual] = useState(false);
  const [rearAlertManual, setRearAlertManual] = useState(false);

  const [damageChoice, setDamageChoice] = useState<DamageChoice>("no");
  const [damageType, setDamageType] = useState("");
  const [damageLocation, setDamageLocation] = useState("");
  const [damageSeverity, setDamageSeverity] = useState("");
  const [damageDescription, setDamageDescription] = useState("");

  const [inspectionNotes, setInspectionNotes] = useState("");
  const [selectedPhotos, setSelectedPhotos] = useState<SelectedInspectionPhoto[]>([]);
  const [photoSelectionError, setPhotoSelectionError] = useState<string | null>(null);
  const [selectedPreview, setSelectedPreview] = useState<{ url: string; title: string } | null>(null);
  const selectedPhotosRef = useRef<SelectedInspectionPhoto[]>([]);

  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isUploadingPhotos, setIsUploadingPhotos] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [storageStatus, setStorageStatus] = useState<string | null>(null);
  const [damageEmailStatus, setDamageEmailStatus] = useState<string | null>(null);
  const [damageEmailStatusKind, setDamageEmailStatusKind] = useState<"success" | "error" | "info">("info");
  const [damageEmailWording, setDamageEmailWording] = useState("");
  const [isSendingDamageEmail, setIsSendingDamageEmail] = useState(false);
  const [isDraftingDamageEmail, setIsDraftingDamageEmail] = useState(false);
  const [damageEmailAlreadySent, setDamageEmailAlreadySent] = useState(false);
  const [damageDeliveryState, setDamageDeliveryState] = useState<DamageReportDeliveryState>("not_sent");
  const isReadOnly = isReviewMode || operation?.status === "completed" || operation?.status === "cancelled";

  useEffect(() => {
    selectedPhotosRef.current = selectedPhotos;
  }, [selectedPhotos]);

  useEffect(() => {
    return () => {
      selectedPhotosRef.current.forEach((photo) => {
        URL.revokeObjectURL(photo.previewUrl);
      });
    };
  }, []);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === TEMPERATURE_TOLERANCE_STORAGE_KEY) {
        setTemperatureTolerance(getTemperatureToleranceSettingsFromStorage());
      }
    };

    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    if (!success) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      setSuccess(null);
    }, 2600);

    return () => window.clearTimeout(timeoutId);
  }, [success]);

  const clearSelectedPhotos = useCallback(() => {
    setSelectedPhotos((current) => {
      current.forEach((photo) => {
        URL.revokeObjectURL(photo.previewUrl);
      });
      return [];
    });
  }, []);

  const removeSelectedPhoto = useCallback((photoId: string) => {
    setSelectedPhotos((current) => {
      const target = current.find((photo) => photo.id === photoId);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
      }

      return current.filter((photo) => photo.id !== photoId);
    });
  }, []);

  const addSelectedPhotos = useCallback((files: FileList | null, source: "camera" | "upload") => {
    if (isReviewMode || !files || files.length === 0) {
      return;
    }

    console.log("Photo selected:", {
      source,
      count: files.length,
      files: Array.from(files).map((file) => ({
        name: file.name,
        size: file.size,
        type: file.type,
      })),
    });

    const nextFiles = Array.from(files);
    const rejectionMessages: string[] = [];

    setSelectedPhotos((current) => {
      const existingIds = new Set(current.map((photo) => photo.id));
      const additions: SelectedInspectionPhoto[] = [];

      for (const file of nextFiles) {
        if (!isAcceptedPhotoMimeType(file)) {
          rejectionMessages.push(`Only JPEG, PNG, or WebP files can be uploaded. Rejected ${file.name}.`);
          continue;
        }

        if (file.size > MAX_PHOTO_SIZE) {
          rejectionMessages.push(`Photo size must be 10 MB or less. Rejected ${file.name}.`);
          continue;
        }

        const photoId = buildSelectedPhotoId(file);
        if (existingIds.has(photoId)) {
          continue;
        }

        existingIds.add(photoId);
        additions.push({
          id: photoId,
          file,
          previewUrl: URL.createObjectURL(file),
          source,
        });
      }

      return [...current, ...additions];
    });

    setPhotoSelectionError(rejectionMessages.length > 0 ? rejectionMessages.join(" ") : null);
  }, [isReviewMode]);

  const loadInspection = useCallback(async () => {
    if (!operationId || !vesselTrailerId) {
      setError("Invalid inspection reference.");
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);
    setStorageStatus(null);

    try {
      const [operationResult, trailerResult, temperaturesResult, damagesResult, photosResult, navigationResult] = await Promise.all([
        supabase
          .from("vessel_operations")
          .select("id, vessel_name, sailing_reference, origin_port, berth, expected_arrival_at, actual_arrival_at, status, list_status, notes, created_at, updated_at")
          .eq("id", operationId)
          .single(),
        supabase
          .from("vessel_operation_trailers")
          .select("id, vessel_operation_id, trailer_id, trailer_number, customer, booking_reference, load_status, load_description, temperature_required, expected_front_temperature, expected_rear_temperature, expected_temperature_unit, priority_level, priority_reason, planned_destination, planning_notes, status, arrived_at, arrival_status, arrival_confirmed_at, arrival_confirmed_by, inspection_started_at, inspection_completed_at, has_damage, has_temperature_alert, created_at, updated_at")
          .eq("id", vesselTrailerId)
          .single(),
        supabase
          .from("vessel_inspection_temperatures")
          .select("id, vessel_trailer_id, trailer_id, trailer_number, temperature_value, temperature_unit, reading_point, notes, is_out_of_range, recorded_at, recorded_by")
          .eq("vessel_trailer_id", vesselTrailerId)
          .order("recorded_at", { ascending: false }),
        supabase
          .from("vessel_inspection_damages")
          .select("id, vessel_trailer_id, damage_type, damage_location, severity, description, recorded_at, recorded_by")
          .eq("vessel_trailer_id", vesselTrailerId)
          .order("recorded_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
        loadInspectionPhotoRows(vesselTrailerId),
        supabase
          .from("vessel_operation_trailers")
          .select("id, trailer_number, created_at, arrival_status, status, discharged_at, arrival_record_id, inspection_started_at, inspection_completed_at")
          .eq("vessel_operation_id", operationId)
          .order("created_at", { ascending: true }),
      ]);

      if (operationResult.error || !operationResult.data) {
        logVesselSupabaseError("Load boat check operation failed", operationResult.error);
        throw operationResult.error ?? new Error("Operation not found.");
      }

      if (trailerResult.error || !trailerResult.data) {
        logVesselSupabaseError("Load boat check trailer failed", trailerResult.error);
        throw trailerResult.error ?? new Error("Trailer not found.");
      }

      if (temperaturesResult.error) {
        logVesselSupabaseError("Load boat check temperatures failed", temperaturesResult.error);
        throw temperaturesResult.error;
      }

      if (damagesResult.error) {
        logVesselSupabaseError("Load boat check damages failed", damagesResult.error);
        throw damagesResult.error;
      }

      if (photosResult.error) {
        logVesselSupabaseError("Load boat check photos failed", photosResult.error);
        throw photosResult.error;
      }

      if (navigationResult.error) {
        logVesselSupabaseError("Load boat check navigation failed", navigationResult.error);
      }

      const trailerRow = trailerResult.data as VesselOperationTrailerRecord;

      const isListConfirmed = (operationResult.data.list_status ?? "draft") === "confirmed";
      const canStartInspectionNow =
        isListConfirmed &&
        trailerRow.arrival_status === "arrived" &&
        trailerRow.status !== "inspected";

      if (canStartInspectionNow && !trailerRow.inspection_started_at && !isReviewMode) {
        const nowIso = new Date().toISOString();
        const { data: startRow, error: startError } = await supabase
          .from("vessel_operation_trailers")
          .update({
            updated_at: nowIso,
            inspection_started_at: nowIso,
          })
          .eq("id", trailerRow.id)
          .is("inspection_started_at", null)
          .select("inspection_started_at")
          .maybeSingle();

        if (startError) {
          logVesselSupabaseError("Mark inspection started failed", startError);
          throw startError;
        }

        trailerRow.inspection_started_at = startRow?.inspection_started_at ?? trailerRow.inspection_started_at ?? nowIso;
      }

      setOperation(operationResult.data as VesselOperationRecord);
      setTrailer(trailerRow);

      const tempRows = (temperaturesResult.data ?? []) as VesselInspectionTemperatureRecord[];
      setTemperatures(tempRows);

      const frontRow = tempRows.find((row) => normalizeReadingPoint(row.reading_point) === "front");
      const rearRow = tempRows.find((row) => normalizeReadingPoint(row.reading_point) === "rear");

      setFrontTemperature(frontRow?.temperature_value?.toString() ?? "");
      setRearTemperature(rearRow?.temperature_value?.toString() ?? "");
      setFrontAlertManual(Boolean(frontRow?.is_out_of_range));
      setRearAlertManual(Boolean(rearRow?.is_out_of_range));

      const loadedDamage = (damagesResult.data as VesselInspectionDamageRecord | null) ?? null;
      setDamageRecord(loadedDamage);
      if (loadedDamage) {
        setDamageChoice("yes");
        setDamageType(loadedDamage.damage_type ?? "");
        setDamageLocation(loadedDamage.damage_location ?? "");
        setDamageSeverity(normalizeInspectionDamageSeverity(loadedDamage.severity));
        setDamageDescription(loadedDamage.description ?? "");
      } else {
        setDamageChoice("no");
        setDamageType("");
        setDamageLocation("");
        setDamageSeverity("");
        setDamageDescription("");
      }

      setInspectionNotes(trailerRow.planning_notes ?? "");

      const photoRows = (photosResult.data ?? []) as VesselInspectionPhotoRecord[];
      const settledPhotoViews = await Promise.allSettled(
        photoRows.map(async (photo) => {
          const storagePath = photo.storage_path?.trim();
          if (!storagePath) {
            return {
              ...photo,
              previewUrl: null,
            } satisfies PhotoView;
          }

          return {
            ...photo,
            previewUrl: await resolveInspectionPhotoPreviewUrl(supabase.storage.from(INSPECTION_PHOTO_BUCKET), storagePath),
          } satisfies PhotoView;
        }),
      );

      const resolvedPhotos: PhotoView[] = [];
      for (const result of settledPhotoViews) {
        if (result.status === "fulfilled") {
          resolvedPhotos.push(result.value as PhotoView);
        }
      }

      setPhotos(resolvedPhotos);

      const navigationItems = getVesselInspectionNavigationTrailers(
        (navigationResult.data ?? []) as TrailerNavigationItem[],
        trailerRow.id,
      );

      setTrailerNavigation(navigationItems);

      const { data: receptionEvents } = await supabase
        .from("trailer_events")
        .select("created_at, trailer_number, event_type, new_value")
        .eq("event_type", "vessel_arrival_received")
        .eq("trailer_number", trailerRow.trailer_number ?? "")
        .order("created_at", { ascending: false })
        .limit(20);

      const matchedReception = (receptionEvents ?? []).find((event) => {
        const payload = (event as { new_value?: unknown }).new_value as Record<string, unknown> | null | undefined;
        return payload?.vessel_trailer_id === trailerRow.id;
      }) as { created_at?: string | null } | undefined;

      setReceptionConfirmedAt(matchedReception?.created_at ?? null);
    } catch (loadErr) {
      console.error("Unable to load inspection:", loadErr);
      logVesselSupabaseError("Unable to load inspection", asSupabaseErrorLike(loadErr));
      setError(buildVesselSupabaseErrorMessage(asSupabaseErrorLike(loadErr), "Unable to load inspection."));
    } finally {
      setIsLoading(false);
    }
  }, [isReviewMode, operationId, vesselTrailerId]);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      void loadInspection();
    }, 0);

    return () => window.clearTimeout(timeoutId);
  }, [loadInspection]);

  const expectedFrontTemperature = useMemo(() => (trailer ? resolveExpectedFrontTemperature(trailer) : null), [trailer]);
  const expectedRearTemperature = useMemo(() => (trailer ? resolveExpectedRearTemperature(trailer) : null), [trailer]);
  const expectedTemperatureUnit = useMemo(() => normalizeExpectedTemperatureUnit(trailer?.expected_temperature_unit), [trailer?.expected_temperature_unit]);
  const frontMeasuredTemperature = useMemo(() => parseNumber(frontTemperature), [frontTemperature]);
  const rearMeasuredTemperature = useMemo(() => parseNumber(rearTemperature), [rearTemperature]);
  const frontTemperatureStatus = useMemo<TemperatureStatus>(() => {
    return evaluateTemperatureStatus(frontMeasuredTemperature, expectedFrontTemperature, temperatureTolerance);
  }, [expectedFrontTemperature, frontMeasuredTemperature, temperatureTolerance]);
  const rearTemperatureStatus = useMemo<TemperatureStatus>(() => {
    return evaluateTemperatureStatus(rearMeasuredTemperature, expectedRearTemperature, temperatureTolerance);
  }, [expectedRearTemperature, rearMeasuredTemperature, temperatureTolerance]);
  const frontAcceptedRange = useMemo(() => {
    if (expectedFrontTemperature === null) {
      return null;
    }

    return getAcceptedTemperatureRange(expectedFrontTemperature, temperatureTolerance);
  }, [expectedFrontTemperature, temperatureTolerance]);
  const rearAcceptedRange = useMemo(() => {
    if (expectedRearTemperature === null) {
      return null;
    }

    return getAcceptedTemperatureRange(expectedRearTemperature, temperatureTolerance);
  }, [expectedRearTemperature, temperatureTolerance]);
  const isFrontTemperatureRequired = useMemo(() => {
    if (expectedFrontTemperature !== null) {
      return true;
    }

    return Boolean(trailer?.temperature_required?.trim());
  }, [expectedFrontTemperature, trailer?.temperature_required]);
  const isRearTemperatureRequired = useMemo(() => expectedRearTemperature !== null, [expectedRearTemperature]);

  const hasExistingInspection = useMemo(() => {
    return Boolean(
      trailer?.status === "inspected" ||
      temperatures.length > 0 ||
      damageRecord ||
      inspectionNotes.trim() ||
      photos.length > 0,
    );
  }, [damageRecord, inspectionNotes, photos.length, temperatures.length, trailer?.status]);

  const timelineEntries = useMemo(() => {
    if (!operation || !trailer) {
      return [] as Array<{ key: string; label: string; value?: string | null }>;
    }

    return [
      { key: "added", label: "Added to Vessel Operation", value: trailer.created_at },
      { key: "confirmed", label: "Expected List Confirmed", value: operation.list_confirmed_at },
      { key: "arrived", label: "Arrived", value: trailer.arrival_confirmed_at ?? trailer.arrived_at },
      { key: "inspection-start", label: "Inspection Started", value: trailer.inspection_started_at },
      { key: "inspection-complete", label: "Inspection Completed", value: trailer.inspection_completed_at },
      { key: "reception", label: "Reception Confirmed", value: receptionConfirmedAt },
      { key: "position", label: "Compound Position Assigned", value: trailer.position_assigned_at },
    ].filter((item) => Boolean(item.value));
  }, [operation, receptionConfirmedAt, trailer]);

  const activeNavigationIndex = useMemo(
    () => trailerNavigation.findIndex((item) => item.id === trailer?.id),
    [trailer?.id, trailerNavigation],
  );

  const previousTrailer = activeNavigationIndex > 0 ? trailerNavigation[activeNavigationIndex - 1] : null;
  const nextTrailer = activeNavigationIndex >= 0 && activeNavigationIndex < trailerNavigation.length - 1
    ? trailerNavigation[activeNavigationIndex + 1]
    : null;

  const uploadSelectedPhotos = useCallback(
    async (operationData: VesselOperationRecord, trailerData: VesselOperationTrailerRecord, nowIso: string, uploadedBy?: string | null) => {
      const normalizedTrailerNumber = normalizeTrailerNumber(trailerData.trailer_number);
      if (!trailerData.id || !normalizedTrailerNumber) {
        throw new Error("Photo upload blocked: trailer number is unavailable for this vessel trailer. Refresh and try again.");
      }

      if (selectedPhotos.length === 0) {
        return { uploadedCount: 0, failedFiles: [] as string[], uploadedIds: [] as string[] };
      }

      const nextPhotos: PhotoView[] = [];
      const failedFiles: string[] = [];
      const uploadedIds: string[] = [];

      for (const selectedPhoto of selectedPhotos) {
        const { file } = selectedPhoto;

        if (!isAcceptedPhotoMimeType(file)) {
          failedFiles.push(`${file.name} (Only JPEG, PNG, or WebP files can be uploaded.)`);
          continue;
        }

        if (file.size > MAX_PHOTO_SIZE) {
          failedFiles.push(`${file.name} (Photo size must be 10 MB or less.)`);
          continue;
        }

        try {
          const { row, storagePath } = await saveVesselInspectionPhoto({
            vesselTrailerId: trailerData.id,
            vesselOperationId: operationData.id,
            trailerId: trailerData.trailer_id ?? null,
            trailerNumber: normalizedTrailerNumber,
            file,
            category: "Boat Check",
            description: inspectionNotes.trim() || null,
            uploadedBy: uploadedBy ?? "TrailerHub User",
          });

          nextPhotos.push({
            ...(row as VesselInspectionPhotoRecord),
            previewUrl: await resolveInspectionPhotoPreviewUrl(supabase.storage.from(INSPECTION_PHOTO_BUCKET), storagePath),
          });
          uploadedIds.push(selectedPhoto.id);
        } catch (photoError) {
          const message = photoError instanceof Error ? photoError.message : "Unable to save photo metadata.";
          if (isStorageConfigurationError(message)) {
            console.error("Photo upload skipped due to storage configuration:", photoError);
            failedFiles.push(`${file.name} (${message || "Photo storage is not configured in this environment."})`);
          } else {
            failedFiles.push(`${file.name} (${message || "Unable to save photo metadata."})`);
          }
        }
      }

      if (nextPhotos.length > 0) {
        setPhotos((current) => [...nextPhotos, ...current]);
      }

      return {
        uploadedCount: nextPhotos.length,
        failedFiles,
        uploadedIds,
      };
    },
    [inspectionNotes, selectedPhotos],
  );

  const handleUploadSelectedPhotos = useCallback(async () => {
    if (isReviewMode) {
      return;
    }
    if (!operation || !trailer) {
      setError("Unable to load the current trailer for photo upload.");
      return;
    }

    const normalizedTrailerNumber = normalizeTrailerNumber(trailer.trailer_number);
    if (!trailer.id || !normalizedTrailerNumber) {
      setError("Photo upload is blocked because this trailer has no valid trailer number. Refresh and try again.");
      return;
    }

    console.log("Photo upload trigger action: upload photo button clicked", {
      operationId: operation.id,
      vesselTrailerId: trailer.id,
      selectedPhotoCount: selectedPhotos.length,
    });

    if (selectedPhotos.length === 0) {
      setError("Select at least one photo before uploading.");
      return;
    }

    if (isUploadingPhotos) {
      return;
    }

    setIsUploadingPhotos(true);
    setError(null);
    setSuccess(null);
    setStorageStatus(`Uploading ${selectedPhotos.length} photo${selectedPhotos.length === 1 ? "" : "s"}...`);
    setPhotoSelectionError(null);

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session) {
        const message = "No authenticated Supabase session. Upload policy requires authenticated access.";
        console.error(message);
        setError(message);
        return;
      }

      const uploadedBy = session.user?.email?.trim() || session.user?.id || null;

      const nowIso = new Date().toISOString();
      const photoResult = await uploadSelectedPhotos(operation, trailer, nowIso, uploadedBy);

      await loadInspection();

      if (photoResult.failedFiles.length > 0) {
        const message = `Some photos could not be saved: ${photoResult.failedFiles.join(", ")}`;
        console.error(message);
        setError(message);
      }

      if (photoResult.uploadedCount > 0) {
        clearSelectedPhotos();
        setStorageStatus(`${photoResult.uploadedCount} new photo${photoResult.uploadedCount === 1 ? "" : "s"} saved successfully.`);
        setSuccess(`Photo upload complete. ${photoResult.uploadedCount} photo${photoResult.uploadedCount === 1 ? "" : "s"} uploaded.`);
      } else if (photoResult.failedFiles.length === 0) {
        setStorageStatus("No photos were uploaded.");
      }
    } catch (uploadErr) {
      console.error("Unable to upload inspection photos:", uploadErr);
      const message = asSupabaseErrorLike(uploadErr)?.message || "Unable to upload inspection photos.";
      setError(message);
    } finally {
      setIsUploadingPhotos(false);
    }
  }, [clearSelectedPhotos, isReviewMode, isUploadingPhotos, loadInspection, operation, selectedPhotos.length, trailer, uploadSelectedPhotos]);

  const handleSaveInspection = useCallback(async () => {
    if (isReviewMode) {
      return;
    }

    if (!operation || !trailer) {
      return;
    }

    console.log("Photo upload trigger action: save inspection clicked", {
      operationId: operation.id,
      vesselTrailerId: trailer.id,
      selectedPhotoCount: selectedPhotos.length,
    });

    if (!vesselTrailerId || trailer.id !== vesselTrailerId) {
      setError("Unable to validate the selected trailer inspection. Refresh and try again.");
      return;
    }

    if (operation.status === "completed" || operation.status === "cancelled") {
      setError("Completed operations are read-only.");
      return;
    }

    if (isSaving) {
      return;
    }

    const frontValue = frontMeasuredTemperature;
    const rearValue = rearMeasuredTemperature;

    if (isFrontTemperatureRequired && frontValue === null) {
      setError("Actual front temperature is required for this trailer.");
      return;
    }

    if (isRearTemperatureRequired && rearValue === null) {
      setError("Actual rear temperature is required for this trailer.");
      return;
    }

    if (damageChoice === "yes" && !damageDescription.trim()) {
      setError("Damage description is required when damage is set to Yes.");
      return;
    }

    const insuranceStatus = await readInsuranceDamageReportStatus(supabase, trailer.id);
    if (insuranceStatus.error) {
      setError(insuranceStatus.error);
      return;
    }

    const insuranceDecision = damageChoice === "yes"
      ? damagedInspectionInsuranceGate(insuranceStatus.status)
      : inspectionDamageClearance(insuranceStatus.status);
    if (!insuranceDecision.allowed) {
      setError(insuranceDecision.message);
      return;
    }

    setIsSaving(true);
    setIsUploadingPhotos(false);
    setError(null);
    setSuccess(null);
    setStorageStatus(null);
    setPhotoSelectionError(null);

    try {
      const nowIso = new Date().toISOString();
      const wasInspectionCompleted = Boolean(trailer.inspection_completed_at) || trailer.status === "inspected";

      if (damageChoice === "yes" && selectedPhotos.length > 0) {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (!session) {
          setError("No authenticated Supabase session. Selected photos were not uploaded, so the inspection was not completed and the damage report was not sent.");
          return;
        }

        setIsUploadingPhotos(true);
        let photoResult: { uploadedCount: number; failedFiles: string[]; uploadedIds: string[] };
        try {
          const uploadedBy = session.user.email?.trim() || session.user.id || null;
          photoResult = await uploadSelectedPhotos(operation, trailer, nowIso, uploadedBy);
        } finally {
          setIsUploadingPhotos(false);
        }

        if (photoResult.failedFiles.length > 0 || photoResult.uploadedCount !== selectedPhotos.length) {
          if (photoResult.uploadedIds.length > 0) {
            const uploaded = new Set(photoResult.uploadedIds);
            setSelectedPhotos((current) => {
              current.forEach((photo) => {
                if (uploaded.has(photo.id)) {
                  URL.revokeObjectURL(photo.previewUrl);
                }
              });
              return current.filter((photo) => !uploaded.has(photo.id));
            });
          }

          const detail = photoResult.failedFiles.length > 0 ? ` ${photoResult.failedFiles.join(", ")}.` : "";
          setError(`Selected photos were not all uploaded.${detail} The inspection was not completed and the damage report was not sent.`);
          return;
        }

        clearSelectedPhotos();
      }

      const frontOutOfRange = frontAlertManual || (expectedFrontTemperature !== null
        ? isTemperatureOutOfRange(frontValue, expectedFrontTemperature, temperatureTolerance)
        : isOutOfConfiguredRange(frontValue, trailer.temperature_required));
      const rearOutOfRange = rearAlertManual || isTemperatureOutOfRange(rearValue, expectedRearTemperature, temperatureTolerance);

      const { error: deleteTemperatureError } = await supabase
        .from("vessel_inspection_temperatures")
        .delete()
        .eq("vessel_trailer_id", trailer.id)
        .in("reading_point", ["front", "rear", "Front", "Rear"]);

      if (deleteTemperatureError) {
        logVesselSupabaseError("Delete existing boat check temperatures failed", deleteTemperatureError);
        throw deleteTemperatureError;
      }

      const temperaturePayload = [
        {
          vessel_trailer_id: trailer.id,
          trailer_id: trailer.trailer_id ?? null,
          trailer_number: trailer.trailer_number ?? null,
          temperature_value: frontValue,
            temperature_unit: expectedTemperatureUnit,
          reading_point: "front",
          notes: inspectionNotes.trim() || null,
          is_out_of_range: frontOutOfRange,
          recorded_at: nowIso,
          recorded_by: "TrailerHub User",
        },
        {
          vessel_trailer_id: trailer.id,
          trailer_id: trailer.trailer_id ?? null,
          trailer_number: trailer.trailer_number ?? null,
          temperature_value: rearValue,
            temperature_unit: expectedTemperatureUnit,
          reading_point: "rear",
          notes: inspectionNotes.trim() || null,
          is_out_of_range: rearOutOfRange,
          recorded_at: nowIso,
          recorded_by: "TrailerHub User",
        },
      ];

      const { error: tempInsertError } = await supabase.from("vessel_inspection_temperatures").insert(temperaturePayload as never);

      if (tempInsertError) {
        logVesselSupabaseError("Insert boat check temperatures failed", tempInsertError);
        throw tempInsertError;
      }

      const { error: damagePersistError } = await persistVesselInspectionDamage(supabase, {
        vesselTrailerId: trailer.id,
        vesselOperationId: trailer.vessel_operation_id ?? operation.id,
        trailerId: trailer.trailer_id ?? null,
        trailerNumber: trailer.trailer_number ?? null,
        hasDamage: damageChoice === "yes",
        damageType,
        damageLocation,
        severity: damageSeverity,
        description: damageDescription,
        recordedAt: nowIso,
        recordedBy: "TrailerHub User",
      });

      if (damagePersistError) {
        logVesselSupabaseError("Persist boat check damage failed", damagePersistError);
        throw damagePersistError;
      }

      const hasTemperatureAlert = frontOutOfRange || rearOutOfRange;
      const hasDamage = damageChoice === "yes";

      const trailerUpdatePayload = {
        status: "inspected",
        inspection_completed_at: nowIso,
        has_damage: hasDamage,
        has_temperature_alert: hasTemperatureAlert,
        planning_notes: inspectionNotes.trim() || null,
        updated_at: nowIso,
        inspection_started_at: trailer.inspection_started_at ?? nowIso,
      };

      const { error: trailerUpdateError } = await supabase
        .from("vessel_operation_trailers")
        .update(trailerUpdatePayload)
        .eq("id", trailer.id);

      if (trailerUpdateError) {
        logVesselSupabaseError("Finalize boat check trailer update failed", trailerUpdateError);
        throw trailerUpdateError;
      }

      if (!wasInspectionCompleted && trailer.trailer_number?.trim()) {
        try {
          await createTrailerActivity({
            trailerId: trailer.trailer_id ?? null,
            trailerNumber: trailer.trailer_number,
            eventType: "inspection_completed",
            eventTitle: "Inspection completed",
            eventDescription: "Boat check inspection completed successfully.",
            sourceModule: "inspection",
            sourceRecordId: trailer.id,
            previousStatus: trailer.status,
            newStatus: "inspected",
            metadata: {
              vessel_trailer_id: trailer.id,
              vessel_operation_id: operation.id,
              has_damage: hasDamage,
              has_temperature_alert: hasTemperatureAlert,
            },
            createdAt: nowIso,
          });
        } catch (activityError) {
          console.error("Unable to log trailer activity for inspection completion:", activityError);
        }
      }

      const emailStatus = hasDamage
        ? await requestAutomaticDamageReport({
            operationId: operation.id,
            vesselTrailerId: trailer.id,
          })
        : "not_attempted";

      await loadInspection();

      setSuccess("Inspection saved successfully.");
      router.replace(appendDamageEmailNotice(returnTo, emailStatus));
    } catch (saveErr) {
      console.error("Unable to save inspection:", saveErr);
      logVesselSupabaseError("Unable to save inspection", asSupabaseErrorLike(saveErr));
      setError(asSupabaseErrorLike(saveErr)?.message || buildVesselSupabaseErrorMessage(asSupabaseErrorLike(saveErr), "Unable to save inspection."));
    } finally {
      setIsSaving(false);
    }
  }, [
    damageChoice,
    damageDescription,
    damageLocation,
    damageSeverity,
    damageType,
    frontAlertManual,
    frontTemperature,
    inspectionNotes,
    isSaving,
    operation,
    rearAlertManual,
    rearTemperature,
    expectedFrontTemperature,
    expectedRearTemperature,
    expectedTemperatureUnit,
    frontMeasuredTemperature,
    isFrontTemperatureRequired,
    isRearTemperatureRequired,
    router,
    trailer,
    temperatureTolerance,
    isReviewMode,
    returnTo,
    vesselTrailerId,
    loadInspection,
    selectedPhotos.length,
    uploadSelectedPhotos,
    clearSelectedPhotos,
  ]);

  const requestDamageEmailApi = useCallback(
    async (method: "GET" | "POST" | "PUT", body?: Record<string, unknown>) => {
      const { data } = await supabase.auth.getSession();
      const accessToken = data.session?.access_token;
      if (!accessToken || !operationId || !vesselTrailerId) {
        throw new Error("You must be signed in to send a damage email.");
      }

      const url =
        method === "GET"
          ? `/api/vessel-operations/${operationId}/damage-email?vesselTrailerId=${encodeURIComponent(vesselTrailerId)}`
          : `/api/vessel-operations/${operationId}/damage-email`;

      const response = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });

      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        wording?: string;
        alreadySent?: boolean;
        uncertain?: boolean;
        deliveryState?: DamageReportDeliveryState;
        photoCount?: number;
        message?: string;
        lastSend?: { delivery_status?: string } | null;
      };
      if (!response.ok) {
        const error = new Error(payload.error || "Damage email request failed.") as Error & { alreadySent?: boolean; uncertain?: boolean };
        error.alreadySent = payload.alreadySent;
        error.uncertain = payload.uncertain;
        throw error;
      }

      return payload;
    },
    [operationId, vesselTrailerId],
  );

  useEffect(() => {
    if (!operationId || !vesselTrailerId) {
      return;
    }

    void requestDamageEmailApi("GET")
      .then((payload) => {
        const nextState = payload.deliveryState
          ?? (payload.lastSend?.delivery_status === "sent" ? "sent" : payload.lastSend?.delivery_status === "failed" ? "failed" : "not_sent");
        setDamageDeliveryState(nextState);
        setDamageEmailAlreadySent(nextState === "sent" || payload.alreadySent === true || payload.lastSend?.delivery_status === "sent");
      })
      .catch(() => undefined);
  }, [operationId, requestDamageEmailApi, vesselTrailerId]);

  const handleDraftDamageEmail = useCallback(async () => {
    setIsDraftingDamageEmail(true);
    setDamageEmailStatus(null);
    try {
      const payload = await requestDamageEmailApi("PUT", { vesselTrailerId });
      setDamageEmailWording(payload.wording ?? "");
      setDamageEmailStatusKind("info");
      setDamageEmailStatus("Review the suggested wording before sending. Factual inspection fields were not changed.");
    } catch (draftError) {
      setDamageEmailStatusKind("error");
      setDamageEmailStatus(draftError instanceof Error ? draftError.message : "AI wording is unavailable. Use the recorded notes.");
    } finally {
      setIsDraftingDamageEmail(false);
    }
  }, [requestDamageEmailApi, vesselTrailerId]);

  const handleSendDamageEmail = useCallback(async () => {
    setIsSendingDamageEmail(true);
    setDamageEmailStatus(null);
    try {
      const payload = await requestDamageEmailApi("POST", {
        vesselTrailerId,
        wording: damageEmailWording.trim() || undefined,
        resend: damageDeliveryState === "sent",
        acknowledgeUncertain: damageDeliveryState === "unknown",
      });
      const photoCount = typeof payload.photoCount === "number" ? payload.photoCount : 0;
      setDamageDeliveryState("sent");
      setDamageEmailAlreadySent(true);
      setDamageEmailStatusKind("success");
      setDamageEmailStatus(
        photoCount > 0
          ? `Damage report email sent with ${photoCount} damage photo${photoCount === 1 ? "" : "s"}.`
          : "Damage report email sent.",
      );
    } catch (sendError) {
      const sendFailure = sendError as Error & { alreadySent?: boolean; uncertain?: boolean };
      if (sendFailure.uncertain) {
        setDamageDeliveryState("unknown");
        setDamageEmailStatusKind("info");
        setDamageEmailStatus(sendFailure.message);
      } else if (sendFailure.alreadySent) {
        setDamageDeliveryState("sent");
        setDamageEmailAlreadySent(true);
        setDamageEmailStatusKind("info");
        setDamageEmailStatus("A damage email was already sent. Confirm resend before sending again.");
      } else {
        setDamageEmailStatusKind("error");
        setDamageEmailStatus(sendError instanceof Error ? sendError.message : "The damage email could not be sent. Inspection data was not changed.");
      }
    } finally {
      setIsSendingDamageEmail(false);
    }
  }, [damageDeliveryState, damageEmailWording, requestDamageEmailApi, vesselTrailerId]);

  if (isLoading) {
    return (
      <main className="min-h-screen bg-[radial-gradient(circle_at_top_left,_rgba(34,211,238,0.16),_transparent_32%),linear-gradient(135deg,_#020617_0%,_#0f172a_55%,_#111827_100%)] px-4 py-6 text-slate-100 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-4xl rounded-3xl border border-white/10 bg-slate-900/70 p-6 text-sm text-slate-400">Loading inspection...</div>
      </main>
    );
  }

  if (!operation || !trailer) {
    return (
      <main className="min-h-screen bg-[radial-gradient(circle_at_top_left,_rgba(34,211,238,0.16),_transparent_32%),linear-gradient(135deg,_#020617_0%,_#0f172a_55%,_#111827_100%)] px-4 py-6 text-slate-100 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-4xl rounded-3xl border border-rose-500/30 bg-rose-500/10 p-6 text-sm text-rose-200">{error ?? "Inspection not found."}</div>
      </main>
    );
  }

  const isListConfirmed = (operation.list_status ?? "draft") === "confirmed";
  const isTrailerEligibleForInspection =
    trailer.arrival_status === "arrived" ||
    trailer.status === "inspected" ||
    trailer.status === "inspection_pending" ||
    trailer.status === "inspection_in_progress";

  if (!isListConfirmed || !isTrailerEligibleForInspection) {
    return (
      <main className="min-h-screen bg-[radial-gradient(circle_at_top_left,_rgba(34,211,238,0.16),_transparent_32%),linear-gradient(135deg,_#020617_0%,_#0f172a_55%,_#111827_100%)] px-4 py-6 text-slate-100 sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-4xl flex-col gap-4">
          <div className="rounded-3xl border border-amber-500/30 bg-amber-500/10 p-6 text-amber-100">
            <p className="text-sm font-semibold uppercase tracking-[0.25em]">Workflow Gate</p>
            <p className="mt-2 text-sm">
              {!isListConfirmed
                ? "Inspection is locked until the vessel list is confirmed and discharge has started."
                : "This trailer is not eligible for inspection until it is marked Arrived during discharge."}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href={`/dashboard/vessel-operations/${operation.id}/arrivals`} className="rounded-2xl bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-400">Go to Discharge</Link>
            <Link href={`/dashboard/vessel-operations/${operation.id}/boat-check`} className="rounded-2xl border border-white/10 bg-slate-800 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700">Back to Boat Check</Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_top_left,_rgba(34,211,238,0.16),_transparent_32%),linear-gradient(135deg,_#020617_0%,_#0f172a_55%,_#111827_100%)] px-4 py-6 text-slate-100 sm:px-6 lg:px-8">
      <div className="mx-auto flex max-w-4xl flex-col gap-6">
        <header className="rounded-3xl border border-white/10 bg-slate-900/70 p-5 shadow-2xl shadow-black/20 backdrop-blur sm:p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.3em] text-cyan-400">Ferryspeed TrailerHub</p>
              <h1 className="mt-2 text-2xl font-semibold sm:text-3xl">{isReviewMode ? "Inspection Review" : hasExistingInspection ? "Update Inspection" : "Start Inspection"}</h1>
              <p className="mt-2 text-sm text-slate-300">{operation.vessel_name ?? "Unnamed vessel"} - {trailer.trailer_number ?? "Trailer"}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link href={returnTo} className="rounded-2xl border border-white/10 bg-slate-800 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700">
                Back
              </Link>
              {previousTrailer ? (
                <Link
                  href={`/dashboard/vessel-operations/${operation.id}/boat-check/${previousTrailer.id}?${isReviewMode ? "mode=review&" : ""}returnTo=${encodeURIComponent(returnTo)}`}
                  className="rounded-2xl border border-white/10 bg-slate-800 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700"
                >
                  Previous Trailer
                </Link>
              ) : null}
              {nextTrailer ? (
                <Link
                  href={`/dashboard/vessel-operations/${operation.id}/boat-check/${nextTrailer.id}?${isReviewMode ? "mode=review&" : ""}returnTo=${encodeURIComponent(returnTo)}`}
                  className="rounded-2xl border border-white/10 bg-slate-800 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700"
                >
                  Next Trailer
                </Link>
              ) : null}
            </div>
          </div>
        </header>

        {error ? <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</div> : null}
        {success ? <SuccessToast message={success} onClose={() => setSuccess(null)} /> : null}
        {storageStatus ? <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">{storageStatus}</div> : null}

        <fieldset disabled={isReadOnly} className="contents">
        <section className="rounded-3xl border border-white/10 bg-slate-900/70 p-5 shadow-lg shadow-black/20 backdrop-blur sm:p-6">
          <div className="grid gap-3 sm:grid-cols-2">
            <p className="text-sm text-slate-200">Trailer: <span className="font-semibold text-white">{trailer.trailer_number ?? "-"}</span></p>
            <p className="text-sm text-slate-200">Priority: <span className={`rounded-full border px-2 py-0.5 text-xs ${getVesselPriorityClass(trailer.priority_level)}`}>{getVesselPriorityLabel(trailer.priority_level)}</span></p>
            <p className="text-sm text-slate-200">Arrived At: <span className="font-semibold text-white">{formatVesselDateTime(trailer.arrival_confirmed_at ?? trailer.arrived_at)}</span></p>
            <p className="text-sm text-slate-200">Inspection Status: <span className={`rounded-full border px-2 py-0.5 text-xs ${getVesselTrailerStatusClass(trailer.status)}`}>{getVesselInspectionProgressLabel(getVesselInspectionProgressState(trailer))}</span></p>
          </div>
        </section>

        <section className="rounded-3xl border border-white/10 bg-slate-900/70 p-5 shadow-lg shadow-black/20 backdrop-blur sm:p-6">
          <p className="text-sm font-semibold uppercase tracking-[0.3em] text-cyan-400">Operational Timeline</p>
          <div className="mt-4 space-y-2">
            {timelineEntries.length === 0 ? (
              <p className="text-sm text-slate-400">No timeline events recorded yet.</p>
            ) : (
              timelineEntries.map((entry) => (
                <div key={entry.key} className="rounded-2xl border border-white/10 bg-slate-950/70 px-4 py-3 text-sm text-slate-200">
                  <span className="font-semibold text-white">{entry.label}:</span> {formatVesselDateTime(entry.value)}
                </div>
              ))
            )}
          </div>
        </section>

        <section className="rounded-3xl border border-white/10 bg-slate-900/70 p-5 shadow-lg shadow-black/20 backdrop-blur sm:p-6">
          <p className="text-sm font-semibold uppercase tracking-[0.3em] text-cyan-400">Overall Condition</p>
          <select value={overallCondition} onChange={(event) => setOverallCondition(event.target.value as OverallCondition)} className="mt-3 w-full rounded-2xl border border-white/10 bg-slate-950/80 px-4 py-3 text-sm outline-none">
            <option value="good">Good</option>
            <option value="attention_required">Attention Required</option>
          </select>
        </section>

        <section className="rounded-3xl border border-white/10 bg-slate-900/70 p-5 shadow-lg shadow-black/20 backdrop-blur sm:p-6">
          <p className="text-sm font-semibold uppercase tracking-[0.3em] text-cyan-400">Temperatures</p>
          <p className="mt-2 text-xs text-slate-400">Unit: {expectedTemperatureUnit}. Tolerance: -{temperatureTolerance.lowerTolerance}{expectedTemperatureUnit} / +{temperatureTolerance.upperTolerance}{expectedTemperatureUnit}.</p>
          <p className="mt-1 text-xs text-slate-400">{isFrontTemperatureRequired ? "Actual front temperature is required." : "Actual front temperature is optional."} {isRearTemperatureRequired ? "Actual rear temperature is required." : "Actual rear temperature is optional."}</p>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="text-sm text-slate-200">
              Actual Front Temperature ({expectedTemperatureUnit})
              <input type="number" value={frontTemperature} onChange={(event) => setFrontTemperature(event.target.value)} className="mt-1 w-full rounded-2xl border border-white/10 bg-slate-950/80 px-4 py-3 text-sm outline-none" />
            </label>
            <label className="text-sm text-slate-200">
              Actual Rear Temperature ({expectedTemperatureUnit})
              <input type="number" value={rearTemperature} onChange={(event) => setRearTemperature(event.target.value)} className="mt-1 w-full rounded-2xl border border-white/10 bg-slate-950/80 px-4 py-3 text-sm outline-none" />
            </label>
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="flex items-center gap-2 text-sm text-slate-200">
              <input type="checkbox" checked={frontAlertManual} onChange={(event) => setFrontAlertManual(event.target.checked)} /> Mark front as alert
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-200">
              <input type="checkbox" checked={rearAlertManual} onChange={(event) => setRearAlertManual(event.target.checked)} /> Mark rear as alert
            </label>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded-2xl border border-white/10 bg-slate-950/70 p-3 text-sm text-slate-200">
              <p><span className="font-semibold text-white">Front Expected:</span> {expectedFrontTemperature === null ? "-" : `${expectedFrontTemperature}${expectedTemperatureUnit}`}</p>
              <p className="mt-1"><span className="font-semibold text-white">Accepted Range:</span> {frontAcceptedRange ? `${frontAcceptedRange.minimumAcceptedTemperature}${expectedTemperatureUnit} -> ${frontAcceptedRange.maximumAcceptedTemperature}${expectedTemperatureUnit}` : "-"}</p>
              <p className="mt-1"><span className="font-semibold text-white">Measured:</span> {frontMeasuredTemperature === null ? "-" : `${frontMeasuredTemperature}${expectedTemperatureUnit}`}</p>
              <p className="mt-1"><span className="font-semibold text-white">Status:</span> {frontAlertManual ? "Manual Temperature Alert" : getTemperatureStatusLabel(frontTemperatureStatus)}</p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-slate-950/70 p-3 text-sm text-slate-200">
              <p><span className="font-semibold text-white">Rear Expected:</span> {expectedRearTemperature === null ? "-" : `${expectedRearTemperature}${expectedTemperatureUnit}`}</p>
              <p className="mt-1"><span className="font-semibold text-white">Accepted Range:</span> {rearAcceptedRange ? `${rearAcceptedRange.minimumAcceptedTemperature}${expectedTemperatureUnit} -> ${rearAcceptedRange.maximumAcceptedTemperature}${expectedTemperatureUnit}` : "-"}</p>
              <p className="mt-1"><span className="font-semibold text-white">Measured:</span> {rearMeasuredTemperature === null ? "-" : `${rearMeasuredTemperature}${expectedTemperatureUnit}`}</p>
              <p className="mt-1"><span className="font-semibold text-white">Status:</span> {rearAlertManual ? "Manual Temperature Alert" : getTemperatureStatusLabel(rearTemperatureStatus)}</p>
            </div>
          </div>
        </section>

        <section className="rounded-3xl border border-white/10 bg-slate-900/70 p-5 shadow-lg shadow-black/20 backdrop-blur sm:p-6">
          <p className="text-sm font-semibold uppercase tracking-[0.3em] text-cyan-400">Damage</p>

          <div className="mt-3 flex gap-2">
            <button type="button" onClick={() => setDamageChoice("no")} className={`rounded-2xl px-4 py-2 text-sm font-semibold ${damageChoice === "no" ? "bg-cyan-500 text-slate-950" : "border border-white/10 bg-slate-950/80 text-white"}`}>No</button>
            <button type="button" onClick={() => setDamageChoice("yes")} className={`rounded-2xl px-4 py-2 text-sm font-semibold ${damageChoice === "yes" ? "bg-cyan-500 text-slate-950" : "border border-white/10 bg-slate-950/80 text-white"}`}>Yes</button>
          </div>

          {damageChoice === "yes" ? (
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="text-sm text-slate-200">
                Damage Type
                <select value={damageType} onChange={(event) => setDamageType(event.target.value)} className="mt-1 w-full rounded-2xl border border-white/10 bg-slate-950/80 px-4 py-3 text-sm outline-none">
                  <option value="">Select type</option>
                  {DAMAGE_TYPES.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </label>

              <label className="text-sm text-slate-200">
                Damage Location
                <select value={damageLocation} onChange={(event) => setDamageLocation(event.target.value)} className="mt-1 w-full rounded-2xl border border-white/10 bg-slate-950/80 px-4 py-3 text-sm outline-none">
                  <option value="">Select location</option>
                  {DAMAGE_LOCATIONS.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </label>

              <label className="text-sm text-slate-200 sm:col-span-2">
                Severity
                <select value={damageSeverity} onChange={(event) => setDamageSeverity(event.target.value)} className="mt-1 w-full rounded-2xl border border-white/10 bg-slate-950/80 px-4 py-3 text-sm outline-none">
                  <option value="">Select severity</option>
                  {LIVE_VESSEL_INSPECTION_DAMAGE_SEVERITIES.map((item) => (
                    <option key={item} value={item}>{DAMAGE_SEVERITY_LABELS[item]}</option>
                  ))}
                </select>
              </label>

              <label className="text-sm text-slate-200 sm:col-span-2">
                Description
                <textarea rows={3} value={damageDescription} onChange={(event) => setDamageDescription(event.target.value)} className="mt-1 w-full rounded-2xl border border-white/10 bg-slate-950/80 px-4 py-3 text-sm outline-none" />
              </label>
            </div>
          ) : null}
          {damageChoice === "no" && insuranceReportStatus ? (
            <p className="mt-3 text-sm text-amber-100">{INSURANCE_DAMAGE_CLEAR_BLOCKED_MESSAGE}</p>
          ) : null}
        </section>

        <section className="rounded-3xl border border-white/10 bg-slate-900/70 p-5 shadow-lg shadow-black/20 backdrop-blur sm:p-6">
          <p className="text-sm font-semibold uppercase tracking-[0.3em] text-cyan-400">Inspection Notes</p>
          <textarea rows={4} value={inspectionNotes} onChange={(event) => setInspectionNotes(event.target.value)} className="mt-3 w-full rounded-2xl border border-white/10 bg-slate-950/80 px-4 py-3 text-sm outline-none" placeholder="General inspection notes" />
        </section>

        <section className="rounded-3xl border border-white/10 bg-slate-900/70 p-5 shadow-lg shadow-black/20 backdrop-blur sm:p-6">
          <p className="text-sm font-semibold uppercase tracking-[0.3em] text-cyan-400">Photos</p>
          {isReviewMode ? null : (
          <div className="mt-4 flex flex-col gap-3 sm:flex-row">
            <label className="inline-flex cursor-pointer items-center justify-center rounded-2xl bg-cyan-500 px-5 py-3 text-sm font-semibold text-slate-950 hover:bg-cyan-400">
              Take Photo
              <input
                type="file"
                accept={ACCEPTED_PHOTO_INPUT_ACCEPT}
                capture="environment"
                disabled={isUploadingPhotos || isReadOnly}
                className="hidden"
                onChange={(event) => {
                  console.log("Photo selected from camera input.");
                  addSelectedPhotos(event.target.files, "camera");
                  event.currentTarget.value = "";
                }}
              />
            </label>

            <label className="inline-flex cursor-pointer items-center justify-center rounded-2xl border border-white/10 bg-slate-800 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-700">
              Upload Photo
              <input
                type="file"
                accept={ACCEPTED_PHOTO_INPUT_ACCEPT}
                multiple
                disabled={isUploadingPhotos || isReadOnly}
                className="hidden"
                onChange={(event) => {
                  console.log("Photo selected from upload input.");
                  addSelectedPhotos(event.target.files, "upload");
                  event.currentTarget.value = "";
                }}
              />
            </label>
          </div>
          )}

          {isReviewMode || !photoSelectionError ? null : <div className="mt-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">{photoSelectionError}</div>}
          {isReviewMode || selectedPhotos.length === 0 ? null : <div className="mt-3 rounded-2xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-3 text-sm text-cyan-100">{selectedPhotos.length} new photo{selectedPhotos.length === 1 ? " is" : "s are"} selected. {damageChoice === "yes" ? "Saving uploads them before the inspection is completed." : "Use Upload Photo to start the upload."}</div>}
          {isUploadingPhotos ? <div className="mt-3 rounded-2xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-3 text-sm text-cyan-100">Uploading selected photos to Supabase Storage...</div> : null}

          {!isReviewMode && selectedPhotos.length > 0 ? (
            <div className="mt-3 flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                onClick={() => void handleUploadSelectedPhotos()}
                disabled={isUploadingPhotos || isReadOnly}
                className="inline-flex items-center justify-center rounded-2xl bg-emerald-500 px-5 py-3 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-60"
              >
                {isUploadingPhotos ? "Uploading photo..." : "Upload Photo"}
              </button>
              <button
                type="button"
                onClick={clearSelectedPhotos}
                disabled={isUploadingPhotos}
                className="inline-flex items-center justify-center rounded-2xl border border-white/10 bg-slate-800 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-700 disabled:opacity-60"
              >
                Clear Selected Photos
              </button>
            </div>
          ) : null}

          <div className="mt-5">
            <p className="text-xs font-semibold uppercase tracking-[0.25em] text-slate-400">Saved Photos</p>
            <div className="mt-3 grid gap-3 grid-cols-2 lg:grid-cols-4">
              {photos.length === 0 ? <div className="col-span-full rounded-2xl border border-white/10 bg-slate-950/50 px-4 py-3 text-sm text-slate-400">No saved photos yet.</div> : null}
              {photos.map((photo) => (
                <div
                  key={photo.id}
                  role="button"
                  tabIndex={photo.previewUrl ? 0 : -1}
                  data-saved-inspection-photo=""
                  onClick={() => {
                    if (!photo.previewUrl) {
                      return;
                    }
                    setSelectedPreview({ url: photo.previewUrl, title: photo.file_name ?? "Photo" });
                  }}
                  onKeyDown={(event) => {
                    if (!photo.previewUrl || (event.key !== "Enter" && event.key !== " ")) {
                      return;
                    }
                    event.preventDefault();
                    setSelectedPreview({ url: photo.previewUrl, title: photo.file_name ?? "Photo" });
                  }}
                  className="overflow-hidden rounded-2xl border border-white/10 bg-slate-950/70 text-left"
                >
                  <div className="relative aspect-video w-full bg-slate-950">
                    {photo.previewUrl ? (
                      <img src={photo.previewUrl} alt={photo.file_name ?? "Inspection photo"} className="absolute inset-0 h-full w-full object-cover" />
                    ) : (
                      <div className="absolute inset-0 flex items-center justify-center px-3 text-center text-xs text-slate-400">Photo unavailable</div>
                    )}
                  </div>
                  <div className="p-3 text-xs text-slate-300">
                    <p className="font-semibold text-white">{photo.file_name ?? photo.category ?? "Photo"}</p>
                    <p>{photo.category ?? "Saved"}</p>
                    <p>{formatVesselDateTime(photo.uploaded_at)}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {isReviewMode ? null : (
          <div className="mt-5">
            <p className="text-xs font-semibold uppercase tracking-[0.25em] text-slate-400">New Photos</p>
            <div className="mt-3 grid gap-3 grid-cols-2 lg:grid-cols-4">
              {selectedPhotos.length === 0 ? <div className="col-span-full rounded-2xl border border-white/10 bg-slate-950/50 px-4 py-3 text-sm text-slate-400">No new photos selected.</div> : null}
              {selectedPhotos.map((photo) => (
                <div key={photo.id} className="overflow-hidden rounded-2xl border border-white/10 bg-slate-950/70">
                  <button type="button" onClick={() => setSelectedPreview({ url: photo.previewUrl, title: photo.file.name })} className="block w-full text-left">
                    <div className="relative aspect-video w-full bg-slate-950">
                      <Image src={photo.previewUrl} alt={photo.file.name} fill className="object-cover" />
                    </div>
                  </button>
                  <div className="space-y-2 p-3 text-xs text-slate-300">
                    <p className="truncate font-semibold text-white">{photo.file.name}</p>
                    <p>Source: {photo.source === "camera" ? "Camera" : "Upload"}</p>
                    <button
                      type="button"
                      onClick={() => removeSelectedPhoto(photo.id)}
                      className="inline-flex rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-100 hover:bg-rose-500/20"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
          )}

        </section>

        {isReviewMode ? null : (
        <section className="rounded-3xl border border-white/10 bg-slate-900/70 p-5 shadow-lg shadow-black/20 backdrop-blur sm:p-6">
          <button type="button" onClick={() => void handleSaveInspection()} disabled={isSaving || isUploadingPhotos || isReadOnly} className="w-full rounded-2xl bg-emerald-500 px-4 py-3 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-60">
            {isSaving ? "Saving..." : isUploadingPhotos ? "Upload in Progress" : isReadOnly ? "Read Only" : hasExistingInspection ? "Update Inspection" : "Save Inspection"}
          </button>
        </section>
        )}

        </fieldset>

        {damageChoice === "yes" && trailer ? (
          <section className="rounded-3xl border border-cyan-400/30 bg-slate-900/70 p-5 shadow-lg shadow-black/20 backdrop-blur sm:p-6">
            <InsuranceDamageFormLoader
              vesselTrailerId={trailer.id}
              vesselOperationId={operation.id}
              trailerNumber={trailer.trailer_number ?? "Trailer"}
              photos={photos.map((photo) => {
                return { id: photo.id, fileName: photo.file_name ?? null, category: photo.category ?? null };
              })}
              disabled={isReadOnly}
              onStatusChange={setInsuranceReportStatus}
            />
            <Link href={insuranceDamageReportPath(operation.id, trailer.id)} className="mt-3 inline-flex text-sm font-semibold text-cyan-200 underline">
              Open the insurance form without changing this inspection
            </Link>
          </section>
        ) : null}

        {damageChoice === "yes" || damageRecord ? (
          <section className="rounded-3xl border border-amber-500/30 bg-amber-500/10 p-5 shadow-lg shadow-black/20">
            <p className="text-sm font-semibold uppercase tracking-[0.3em] text-amber-200">Damage Report</p>
            <p className="mt-2 text-sm text-amber-100">Uses the saved damage record and stored photos. Sending does not change the inspection.</p>
            <DamageEmailSendControls
              wording={damageEmailWording}
              onWordingChange={setDamageEmailWording}
              status={damageEmailStatus}
              statusKind={damageEmailStatusKind}
              isSending={isSendingDamageEmail}
              isDrafting={isDraftingDamageEmail}
              alreadySent={damageEmailAlreadySent}
              deliveryState={damageDeliveryState}
              onDraft={() => void handleDraftDamageEmail()}
              onSend={handleSendDamageEmail}
            />
          </section>
        ) : null}

        {selectedPreview ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" role="dialog" aria-modal="true" onClick={() => setSelectedPreview(null)}>
            <div className="max-h-[90vh] max-w-4xl overflow-hidden rounded-3xl bg-slate-950 shadow-2xl" onClick={(event) => event.stopPropagation()}>
              <div className="flex items-center justify-between border-b border-white/10 p-4">
                <p className="text-sm font-semibold text-white">{selectedPreview.title}</p>
                <button type="button" onClick={() => setSelectedPreview(null)} className="rounded-2xl border border-white/10 bg-slate-800 px-3 py-2 text-sm text-white">Close</button>
              </div>
              <div className="relative h-[70vh] w-[85vw] max-w-4xl">
                <img src={selectedPreview.url} alt={selectedPreview.title} className="absolute inset-0 h-full w-full object-contain" />
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </main>
  );
}

export default function VesselInspectionPage() {
  return <VesselInspectionPageContent />;
}
