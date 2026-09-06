"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Home, Ship, Layers3, Truck, SquareStack, AlertTriangle, ThermometerSnowflake, Search, Mic, MicOff, Languages, Volume2, RotateCcw } from "lucide-react";
import { PermissionGuard } from "@/components/auth/permission-guard";
import { StockCheckMobileCard } from "@/components/stock-check/stock-check-mobile-card";
import { MobileInspectionPanel, type MobileInspectionProgress, type MobileInspectionTrailer } from "@/components/mobile/mobile-inspection-panel";
import { canAccessModule, canPerformAction } from "@/lib/auth/permissions";
import { canRoleAccessMasterMobile } from "@/lib/auth/app-entry-path";
import { oppositePhysicalLoadStatus } from "@/lib/operations/trailer-operational-corrections";
import { toRoleLabel, type RoleKey } from "@/lib/auth/roles";
import { useCurrentUser } from "@/lib/auth/use-current-user";
import type { Database } from "@/lib/database.types";
import {
  ASSIGN_TRAILER_BEFORE_OPERATION_MESSAGE,
  buildActiveDeliveryStatusByTrailerId,
  buildActiveExportStatusByTrailerId,
  getAdvanceStatusActionLabel,
  getExportAllocationStatusLabel,
  getExportAllocationTrailerLabel,
  hasAssignedTrailer,
  isTrailerPresentInCompoundInventory,
  normalizeExportAllocationRecord,
  type ExportAllocationRecord,
  type ExportAllocationStatus,
} from "@/lib/export-allocation";
import { DRIVER_INSTRUCTION_PRESETS } from "@/lib/driver-instruction-presets";
import {
  DELIVERY_BOOKING_RELEASE_STATUS_QUERY,
  getTrailerIdsReservedByActiveDeliveryBookings,
} from "@/lib/delivery-booking-availability";
import { isEligibleForDeparture } from "@/lib/imports/departure-import";
import { advanceExportAllocationStatus } from "@/lib/operations/export-lifecycle";
import { useOperationalRealtime } from "@/lib/realtime/operational-realtime";
import { supabase } from "@/lib/supabase";
import { getTrailerActivity, type TrailerActivityRow } from "@/lib/trailer-activity";
import {
  describeLinkedExportForDeparture,
  getActiveExportCustomerByTrailerId,
  getActiveExportStatusByTrailerId,
  getTrailerJobReservationLabel,
  isTrailerReservedByActiveJob,
  withTrailerJobCommitments,
  type TrailerJobCommitmentFields,
} from "@/lib/trailer-job-eligibility";
import { saveVesselInspectionPhoto } from "@/lib/vessel-inspection-photos";
import {
  COMPOUND_LOADED_BADGE_LABEL,
  compoundCriticalBadgeClassNames,
  compoundCriticalCardClassNames,
  compoundLoadedBadgeClassNames,
  compoundLoadedCardClassNames,
  getCompoundSafetyCriticalLabel,
  isTrailerLoadStatusLoaded,
  shouldApplyCompoundLoadedHighlight,
} from "@/lib/compound-loaded-visual";
import {
  compareTrailerNumber,
  isArrivedVesselArrivalStatus,
  isPendingVesselArrivalStatus,
  isVesselListConfirmed,
  isVesselQueueInspectionPending,
  isVesselQueuePendingDischarge,
  VESSEL_LIST_MUST_BE_CONFIRMED_BEFORE_ARRIVALS_MESSAGE,
} from "@/lib/vessel-operations";
import {
  buildQuayTrailerVoiceSummary,
  executeQuayVoiceCommand,
  type QuayVoiceTrailerMeta,
  type QuayVoiceTrailerRecord,
} from "@/lib/mobile/quay-voice";
import { useSpeechRecognition } from "@/lib/voice/speech-recognition";
import {
  getVoiceResponsesEnabled,
  isSpeechSynthesisSupported,
  buildVoiceTestPhrase,
  cancelVoiceResponseSpeech,
  setVoiceResponsesEnabled,
  speakVoiceResponse,
} from "@/lib/voice/speech-synthesis";
import { normalizeTrailerNumber } from "@/lib/voice/normalizer";

type InstructionStatus = {
  sentAt: string;
  readAt: string | null;
  latestResponse: {
    responseType: "ok" | "completed" | "arrived" | "delayed" | "problem" | "call_me";
    message: string | null;
    createdAt: string;
    isException: boolean;
  } | null;
  timeline: Array<{
    id: string;
    kind: "manager_instruction" | "driver_response";
    createdAt: string;
    actorLabel: string;
    text: string;
    isException: boolean;
  }>;
};

type MobileTabKey = "home" | "vessel" | "compound" | "departures" | "exports";
type VesselQuickFilter = "all" | "pending_arrival" | "inspection_pending" | "priority" | "temperature_required" | "alerts";

type TrailerRow = Pick<
  Database["public"]["Tables"]["trailers"]["Row"],
  "id" | "trailer_number" | "customer" | "compound_position" | "load_status" | "operational_status" | "departure_date" | "is_local"
>;

type VesselOperationRow = Pick<
  Database["public"]["Tables"]["vessel_operations"]["Row"],
  "id" | "vessel_name" | "sailing_reference" | "expected_arrival_at" | "actual_arrival_at" | "status" | "list_status" | "final_locked_at" | "updated_at"
>;

type VesselTrailerRow = Pick<
  Database["public"]["Tables"]["vessel_operation_trailers"]["Row"],
  | "id"
  | "vessel_operation_id"
  | "trailer_id"
  | "trailer_number"
  | "customer"
  | "arrival_status"
  | "priority_level"
  | "temperature_required"
  | "expected_front_temperature"
  | "expected_rear_temperature"
  | "expected_temperature_unit"
  | "inspection_started_at"
  | "inspection_completed_at"
  | "has_temperature_alert"
  | "has_damage"
  | "discharged_at"
  | "arrival_record_id"
>;

type OperationalAlertRow = Pick<
  Database["public"]["Tables"]["operational_alerts"]["Row"],
  "id" | "title" | "severity" | "status" | "trailer_number" | "source_module" | "created_at"
>;

type DriverAssignmentRow = {
  id: string;
  trailer_id: string;
  driver_id: string | null;
  driver_display_name?: string | null;
  delivery_date: string;
  status: string;
};

type ExportRow = ExportAllocationRecord & {
  id: string;
  trailer_id: string | null;
  trailer_number: string | null;
  customer: string | null;
  priority: "low" | "normal" | "high" | "urgent";
  status: ExportAllocationStatus;
};

type MobileSummary = {
  inCompound: number;
  pendingArrivals: number;
  arrivedCount: number;
  priorityTrailers: number;
  temperatureAlerts: number;
  operationalAlerts: number;
};

type VesselQuickCounts = {
  total: number;
  arrived: number;
  remaining: number;
  inspectionPending: number;
  priority: number;
};

type VoiceAssistantStatus = "idle" | "listening" | "processing" | "error";
type VoiceOutputStatus = "idle" | "speaking" | "completed" | "error" | "unavailable";
type VoiceLanguage = "en-GB" | "pt-PT";

type VoiceAssistantResult = {
  recognizedPhrase: string;
  resolvedTrailer: string | null;
  response: string;
  details: string | null;
  status: "success" | "error";
};

const EMPTY_SUMMARY: MobileSummary = {
  inCompound: 0,
  pendingArrivals: 0,
  arrivedCount: 0,
  priorityTrailers: 0,
  temperatureAlerts: 0,
  operationalAlerts: 0,
};

const INITIAL_INSPECTION_PROGRESS: MobileInspectionProgress = {
  frontTemperature: "",
  rearTemperature: "",
  damage: "no",
  damageType: "",
  damageLocation: "",
  damageDescription: "",
  notes: "",
};

const MASTER_MOBILE_VESSEL_STORAGE_KEY = "trailerhub.masterMobile.selectedVesselId";

const readStoredVesselId = () => {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    return window.sessionStorage.getItem(MASTER_MOBILE_VESSEL_STORAGE_KEY);
  } catch {
    return null;
  }
};

const persistStoredVesselId = (vesselId: string | null) => {
  if (typeof window === "undefined") {
    return;
  }

  try {
    if (vesselId) {
      window.sessionStorage.setItem(MASTER_MOBILE_VESSEL_STORAGE_KEY, vesselId);
      return;
    }

    window.sessionStorage.removeItem(MASTER_MOBILE_VESSEL_STORAGE_KEY);
  } catch {
    // Ignore storage failures on private/unsupported browsers.
  }
};

const normalizeText = (value?: string | null) => value?.trim().toLowerCase() ?? "";

const formatDateTime = (value?: string | null) => {
  if (!value) return "-";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "-";
  return parsed.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
};

const toDriverResponseLabel = (value: "ok" | "completed" | "arrived" | "delayed" | "problem" | "call_me") => {
  if (value === "call_me") {
    return "CALL ME";
  }

  return value.toUpperCase();
};

const parseNumericInput = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
};

const isArrivedState = (arrivalStatus?: string | null) => isArrivedVesselArrivalStatus(arrivalStatus);

const isPendingArrivalState = (arrivalStatus?: string | null) => isPendingVesselArrivalStatus(arrivalStatus);

const isTemperatureRequired = (row: VesselTrailerRow) => {
  if (row.expected_front_temperature !== null || row.expected_rear_temperature !== null) {
    return true;
  }

  return normalizeText(row.temperature_required).length > 0;
};

const tabConfig: Array<{ key: MobileTabKey; label: string; icon: ReactNode }> = [
  { key: "home", label: "Home", icon: <Home className="h-4 w-4" /> },
  { key: "vessel", label: "Vessel", icon: <Ship className="h-4 w-4" /> },
  { key: "compound", label: "Compound", icon: <Layers3 className="h-4 w-4" /> },
  { key: "departures", label: "Departures", icon: <Truck className="h-4 w-4" /> },
  { key: "exports", label: "Exports", icon: <SquareStack className="h-4 w-4" /> },
];

export function SupervisorMobileDashboard() {
  const { roleKey, fullName, email, isLoading } = useCurrentUser();
  const mobileRoleKey = roleKey as RoleKey | null;
  const roleLabel = toRoleLabel(mobileRoleKey);
  const userLabel = fullName ?? email ?? "Authenticated User";
  const isSupervisorMobileRole = canRoleAccessMasterMobile(mobileRoleKey);

  const canArrive = mobileRoleKey ? canPerformAction(mobileRoleKey, "arrivals", "create") : false;
  const canInspect = mobileRoleKey ? canPerformAction(mobileRoleKey, "vessel_operations", "edit") : false;
  const canCompleteInspection = mobileRoleKey ? canPerformAction(mobileRoleKey, "vessel_operations", "complete") : false;
  const canViewDepartures = mobileRoleKey ? canAccessModule(mobileRoleKey, "departures") : false;
  const canConfirmDepartures = mobileRoleKey ? canPerformAction(mobileRoleKey, "departures", "create") : false;
  const canViewExports = mobileRoleKey ? canAccessModule(mobileRoleKey, "export_operations") : false;
  const canCorrectLoadStatus = mobileRoleKey ? canPerformAction(mobileRoleKey, "compound", "edit") : false;

  const [activeTab, setActiveTab] = useState<MobileTabKey>("home");
  const [isLoadingData, setIsLoadingData] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [summary, setSummary] = useState<MobileSummary>(EMPTY_SUMMARY);
  const [trailers, setTrailers] = useState<TrailerRow[]>([]);
  const [vesselOperations, setVesselOperations] = useState<VesselOperationRow[]>([]);
  const [vesselTrailers, setVesselTrailers] = useState<VesselTrailerRow[]>([]);
  const [alerts, setAlerts] = useState<OperationalAlertRow[]>([]);
  const [exports, setExports] = useState<ExportRow[]>([]);
  const [driverAssignments, setDriverAssignments] = useState<DriverAssignmentRow[]>([]);

  const [vesselFilter, setVesselFilter] = useState("");
  const [vesselQuickFilter, setVesselQuickFilter] = useState<VesselQuickFilter>("all");
  const [compoundFilter, setCompoundFilter] = useState("");
  const [departuresFilter, setDeparturesFilter] = useState("");
  const [exportsFilter, setExportsFilter] = useState("");

  const [selectedVesselId, setSelectedVesselId] = useState<string | null>(readStoredVesselId);
  const selectedVesselIdRef = useRef<string | null>(selectedVesselId);
  const [actioningKeys, setActioningKeys] = useState<string[]>([]);
  const [reservedDeliveryTrailerIds, setReservedDeliveryTrailerIds] = useState<string[]>([]);
  const [deliveryStatusByTrailerId, setDeliveryStatusByTrailerId] = useState<Record<string, string>>({});

  const [inspectionPanelOpen, setInspectionPanelOpen] = useState(false);
  const [inspectionTrailerId, setInspectionTrailerId] = useState<string | null>(null);
  const [inspectionProgressByTrailerId, setInspectionProgressByTrailerId] = useState<Record<string, MobileInspectionProgress>>({});
  const [inspectionActivityRows, setInspectionActivityRows] = useState<TrailerActivityRow[]>([]);
  const [inspectionActivityLoading, setInspectionActivityLoading] = useState(false);

  const [voiceStatus, setVoiceStatus] = useState<VoiceAssistantStatus>("idle");
  const [voiceResult, setVoiceResult] = useState<VoiceAssistantResult | null>(null);
  const [voiceLanguage, setVoiceLanguage] = useState<VoiceLanguage>(() => {
    if (typeof window === "undefined") {
      return "en-GB";
    }

    const browserLanguage = window.navigator.language.toLowerCase();
    return browserLanguage.startsWith("pt") ? "pt-PT" : "en-GB";
  });
  const [voiceResponsesEnabled, setVoiceResponsesEnabledState] = useState(() => getVoiceResponsesEnabled());
  const [voiceErrorMessage, setVoiceErrorMessage] = useState<string | null>(null);
  const [voiceOutputStatus, setVoiceOutputStatus] = useState<VoiceOutputStatus>("idle");
  const [voiceOutputMessage, setVoiceOutputMessage] = useState<string | null>(null);
  const [instructionByBookingId, setInstructionByBookingId] = useState<Record<string, string>>({});
  const [sendingInstructionBookingId, setSendingInstructionBookingId] = useState<string | null>(null);
  const [instructionStatusByBookingId, setInstructionStatusByBookingId] = useState<Record<string, InstructionStatus>>({});

  const applyInstructionPreset = useCallback((bookingId: string, preset: string) => {
    setInstructionByBookingId((current) => {
      const existing = current[bookingId]?.trim() ?? "";
      return {
        ...current,
        [bookingId]: existing ? `${existing} ${preset}` : preset,
      };
    });
  }, []);

  const scrollByTabRef = useRef<Partial<Record<MobileTabKey, number>>>({});
  const wasListeningRef = useRef(false);

  const {
    isSupported: isSpeechRecognitionSupported,
    isListening,
    transcript,
    interimTranscript,
    error: speechRecognitionError,
    startListening,
    stopListening,
    resetTranscript,
  } = useSpeechRecognition({ language: voiceLanguage, continuous: false });

  const loadData = useCallback(async (options?: { showLoading?: boolean }) => {
    const showLoading = options?.showLoading ?? true;
    if (showLoading) {
      setIsLoadingData(true);
    }

    setError(null);

    try {
      const [trailerResult, vesselResult, vesselTrailerResult, alertsResult, exportResult, assignmentResult] = await Promise.all([
        supabase
          .from("trailers")
          .select("id, trailer_number, customer, compound_position, load_status, operational_status, departure_date, is_local")
          .is("departure_date", null)
          .order("arrival_date", { ascending: false })
          .limit(400),
        supabase
          .from("vessel_operations")
          .select("id, vessel_name, sailing_reference, expected_arrival_at, actual_arrival_at, status, list_status, final_locked_at, updated_at")
          .order("updated_at", { ascending: false })
          .limit(30),
        supabase
          .from("vessel_operation_trailers")
          .select("id, vessel_operation_id, trailer_id, trailer_number, customer, arrival_status, priority_level, temperature_required, expected_front_temperature, expected_rear_temperature, expected_temperature_unit, inspection_started_at, inspection_completed_at, has_temperature_alert, has_damage, discharged_at, arrival_record_id")
          .limit(800),
        supabase
          .from("operational_alerts")
          .select("id, title, severity, status, trailer_number, source_module, created_at")
          .in("status", ["active", "open"])
          .order("created_at", { ascending: false })
          .limit(30),
        supabase
          .from("export_allocations")
          .select("id, trailer_id, trailer_number, customer, priority, status, updated_at")
          .in("status", ["allocated", "delivered_empty", "waiting_loading", "collected_loaded", "completed"])
          .order("updated_at", { ascending: false })
          .limit(260),
        supabase
          .from("delivery_bookings")
          .select("id, trailer_id, driver_id, delivery_date, status, drivers(display_name)")
          .not("status", "in", DELIVERY_BOOKING_RELEASE_STATUS_QUERY)
          .order("delivery_date", { ascending: false })
          .limit(400),
      ]);

      if (trailerResult.error) throw trailerResult.error;
      if (vesselResult.error) throw vesselResult.error;
      if (vesselTrailerResult.error) throw vesselTrailerResult.error;
      if (alertsResult.error) throw alertsResult.error;
      if (exportResult.error) throw exportResult.error;
      if (assignmentResult.error) throw assignmentResult.error;

      const nextTrailers = (trailerResult.data ?? []) as TrailerRow[];
      const nextVessels = (vesselResult.data ?? []) as VesselOperationRow[];
      const nextVesselTrailers = (vesselTrailerResult.data ?? []) as VesselTrailerRow[];
      const nextAlerts = (alertsResult.data ?? []) as OperationalAlertRow[];
      const nextExports = ((exportResult.data ?? []) as ExportRow[]).map((row) => normalizeExportAllocationRecord(row));
      const activeExportStatusByTrailerId = buildActiveExportStatusByTrailerId(nextExports);
      const nextBookings = ((assignmentResult.data ?? []) as Array<Record<string, unknown>>).map((row) => {
        const driver = row["drivers"] as Record<string, unknown> | null;
        return {
          id: row["id"] as string,
          trailer_id: row["trailer_id"] as string,
          driver_id: (row["driver_id"] as string | null) ?? null,
          driver_display_name: (driver?.["display_name"] as string | null) ?? null,
          delivery_date: row["delivery_date"] as string,
          status: row["status"] as string,
        } as DriverAssignmentRow;
      });
      const activeDeliveryStatusByTrailerId = buildActiveDeliveryStatusByTrailerId(nextBookings);
      const nextAssignments = nextBookings.filter((row) => Boolean(row.driver_id));
      const reservedByDelivery = [...getTrailerIdsReservedByActiveDeliveryBookings(nextBookings)];

      const pendingArrivals = nextVesselTrailers.filter((row) => isPendingArrivalState(row.arrival_status)).length;
      const arrivedCount = nextVesselTrailers.filter((row) => isArrivedState(row.arrival_status)).length;
      const priorityTrailers = nextVesselTrailers.filter((row) => normalizeText(row.priority_level) === "priority").length;
      const temperatureAlerts = nextVesselTrailers.filter((row) => row.has_temperature_alert === true).length;
      const inCompound = nextTrailers.filter((row) =>
        isTrailerPresentInCompoundInventory(
          row,
          activeExportStatusByTrailerId.get(row.id),
          activeDeliveryStatusByTrailerId.get(row.id),
        ),
      ).length;

      setTrailers(nextTrailers);
      setVesselOperations(nextVessels);
      setVesselTrailers(nextVesselTrailers);
      setAlerts(nextAlerts);
      setExports(nextExports);
      setDriverAssignments(nextAssignments);
      setReservedDeliveryTrailerIds(reservedByDelivery);
      setDeliveryStatusByTrailerId(Object.fromEntries(activeDeliveryStatusByTrailerId));
      setSummary({
        inCompound,
        pendingArrivals,
        arrivedCount,
        priorityTrailers,
        temperatureAlerts,
        operationalAlerts: nextAlerts.length,
      });

      const currentSelected = selectedVesselIdRef.current;
      const selectedStillActive = Boolean(
        currentSelected
        && nextVessels.some((row) => row.id === currentSelected && row.status !== "completed" && !row.final_locked_at),
      );

      if (!selectedStillActive && nextVessels.length > 0) {
        const firstActive = nextVessels.find((row) => row.status !== "completed" && !row.final_locked_at) ?? nextVessels[0];
        selectedVesselIdRef.current = firstActive.id;
        setSelectedVesselId(firstActive.id);
        persistStoredVesselId(firstActive.id);
      }
    } catch (loadErr) {
      setError(loadErr instanceof Error ? loadErr.message : "Unable to load Master Mobile data.");
    } finally {
      if (showLoading) {
        setIsLoadingData(false);
      }
    }
  }, []);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      void loadData({ showLoading: true });
    }, 0);

    return () => window.clearTimeout(timeoutId);
  }, [loadData]);

  useOperationalRealtime(["dashboard"], () => {
    void loadData({ showLoading: false });
  }, { debounceMs: 800 });

  useEffect(() => {
    selectedVesselIdRef.current = selectedVesselId;
    persistStoredVesselId(selectedVesselId);
  }, [selectedVesselId]);

  useEffect(() => {
    if (!success) {
      return;
    }

    const timeout = window.setTimeout(() => {
      setSuccess(null);
    }, 2400);

    return () => window.clearTimeout(timeout);
  }, [success]);

  useEffect(() => {
    const restore = window.requestAnimationFrame(() => {
      window.scrollTo({ top: scrollByTabRef.current[activeTab] ?? 0, behavior: "auto" });
    });

    const onScroll = () => {
      scrollByTabRef.current[activeTab] = window.scrollY;
    };

    window.addEventListener("scroll", onScroll, { passive: true });

    return () => {
      window.cancelAnimationFrame(restore);
      window.removeEventListener("scroll", onScroll);
    };
  }, [activeTab]);

  const handleTabChange = useCallback((nextTab: MobileTabKey) => {
    scrollByTabRef.current[activeTab] = window.scrollY;
    setActiveTab(nextTab);
  }, [activeTab]);

  const activeVessels = useMemo(
    () => vesselOperations.filter((row) => row.status !== "completed" && !row.final_locked_at),
    [vesselOperations],
  );

  const selectedVessel = activeVessels.find((row) => row.id === selectedVesselId) ?? activeVessels[0] ?? null;
  const isSelectedVesselListConfirmed = isVesselListConfirmed(selectedVessel?.list_status);

  const listStatusByOperationId = useMemo(() => {
    return new Map(vesselOperations.map((operation) => [operation.id, operation.list_status ?? "draft"]));
  }, [vesselOperations]);

  const selectedVesselRows = useMemo(() => {
    if (!selectedVessel) {
      return [];
    }

    return vesselTrailers.filter((row) => row.vessel_operation_id === selectedVessel.id);
  }, [selectedVessel, vesselTrailers]);

  const vesselQuickCounts = useMemo<VesselQuickCounts>(() => {
    const total = selectedVesselRows.length;
    const arrived = selectedVesselRows.filter((row) => isArrivedState(row.arrival_status)).length;
    const inspectionPending = selectedVesselRows.filter((row) => isVesselQueueInspectionPending(row)).length;
    const priority = selectedVesselRows.filter((row) => normalizeText(row.priority_level) === "priority").length;

    return {
      total,
      arrived,
      remaining: total - arrived,
      inspectionPending,
      priority,
    };
  }, [selectedVesselRows]);

  const filteredVesselRows = useMemo(() => {
    const normalized = vesselFilter.trim().toLowerCase();

    const quickFiltered = selectedVesselRows.filter((row) => {
      if (vesselQuickFilter === "pending_arrival") {
        return isVesselQueuePendingDischarge(row);
      }

      if (vesselQuickFilter === "inspection_pending") {
        return isVesselQueueInspectionPending(row);
      }

      if (vesselQuickFilter === "priority") {
        return normalizeText(row.priority_level) === "priority";
      }

      if (vesselQuickFilter === "temperature_required") {
        return isTemperatureRequired(row);
      }

      if (vesselQuickFilter === "alerts") {
        return row.has_temperature_alert === true || row.has_damage === true;
      }

      return true;
    });

    if (!normalized) {
      return [...quickFiltered].sort((left, right) => compareTrailerNumber(left.trailer_number, right.trailer_number));
    }

    return quickFiltered
      .filter((row) => {
        return (
          (row.trailer_number ?? "").toLowerCase().includes(normalized) ||
          (row.customer ?? "").toLowerCase().includes(normalized)
        );
      })
      .sort((left, right) => compareTrailerNumber(left.trailer_number, right.trailer_number));
  }, [selectedVesselRows, vesselQuickFilter, vesselFilter]);

  const trailersWithCommitments = useMemo(() => {
    return withTrailerJobCommitments(trailers, {
      reservedByDelivery: reservedDeliveryTrailerIds,
      exportStatusByTrailerId: getActiveExportStatusByTrailerId(exports),
      exportCustomerByTrailerId: getActiveExportCustomerByTrailerId(exports),
      deliveryStatusByTrailerId: new Map(Object.entries(deliveryStatusByTrailerId)),
    });
  }, [deliveryStatusByTrailerId, exports, reservedDeliveryTrailerIds, trailers]);

  const compoundRows = useMemo(() => {
    const normalized = compoundFilter.trim().toLowerCase();
    const onlyCompound = trailersWithCommitments.filter((row) =>
      isTrailerPresentInCompoundInventory(row, row.activeExportStatus, row.activeDeliveryStatus),
    );

    if (!normalized) {
      return onlyCompound.slice(0, 120);
    }

    return onlyCompound.filter((row) => {
      return (
        (row.trailer_number ?? "").toLowerCase().includes(normalized) ||
        (row.compound_position ?? "").toLowerCase().includes(normalized) ||
        (row.customer ?? "").toLowerCase().includes(normalized)
      );
    }).slice(0, 120);
  }, [compoundFilter, trailersWithCommitments]);

  const departureRows = useMemo(() => {
    const normalized = departuresFilter.trim().toLowerCase();
    const candidates = trailersWithCommitments.filter((row) => {
      const status = normalizeText(row.operational_status);
      return status !== "departed" && row.is_local !== true;
    });

    if (!normalized) {
      return candidates.slice(0, 80);
    }

    return candidates.filter((row) => {
      return (
        (row.trailer_number ?? "").toLowerCase().includes(normalized) ||
        (row.customer ?? "").toLowerCase().includes(normalized) ||
        (row.compound_position ?? "").toLowerCase().includes(normalized)
      );
    }).slice(0, 80);
  }, [departuresFilter, trailersWithCommitments]);

  const assignmentByTrailerId = useMemo(() => {
    const map = new Map<string, DriverAssignmentRow>();

    for (const assignment of driverAssignments) {
      if (!assignment.trailer_id || map.has(assignment.trailer_id)) {
        continue;
      }

      map.set(assignment.trailer_id, assignment);
    }

    return map;
  }, [driverAssignments]);

  const exportRows = useMemo(() => {
    const normalized = exportsFilter.trim().toLowerCase();

    if (!normalized) {
      return exports.slice(0, 100);
    }

    return exports.filter((row) => {
      return (
        (row.trailer_number ?? "").toLowerCase().includes(normalized) ||
        (row.customer ?? "").toLowerCase().includes(normalized) ||
        getExportAllocationStatusLabel(row.status).toLowerCase().includes(normalized)
      );
    }).slice(0, 100);
  }, [exports, exportsFilter]);

  const trailerMetaByNumber = useMemo<Record<string, QuayVoiceTrailerMeta>>(() => {
    return trailers.reduce<Record<string, QuayVoiceTrailerMeta>>((accumulator, row) => {
      const normalized = normalizeTrailerNumber(row.trailer_number)?.replace(/[^A-Z0-9]/g, "");
      if (!normalized) {
        return accumulator;
      }

      accumulator[normalized] = {
        trailerNumber: row.trailer_number ?? normalized,
        customer: row.customer ?? null,
        compoundPosition: row.compound_position ?? null,
        operationalStatus: row.operational_status ?? null,
      };

      return accumulator;
    }, {});
  }, [trailers]);

  const toQuayVoiceTrailerRecord = useCallback((row: VesselTrailerRow): QuayVoiceTrailerRecord => ({
    id: row.id,
    vesselOperationId: row.vessel_operation_id,
    trailerNumber: row.trailer_number ?? "",
    customer: row.customer ?? null,
    arrivalStatus: row.arrival_status ?? null,
    listStatus: listStatusByOperationId.get(row.vessel_operation_id) ?? "draft",
    priorityLevel: row.priority_level ?? null,
    temperatureRequired: row.temperature_required ?? null,
    expectedFrontTemperature: row.expected_front_temperature,
    expectedRearTemperature: row.expected_rear_temperature,
    expectedTemperatureUnit: row.expected_temperature_unit,
    inspectionCompletedAt: row.inspection_completed_at,
    hasTemperatureAlert: row.has_temperature_alert,
    hasDamage: row.has_damage,
  }), [listStatusByOperationId]);

  const allVesselRowsForVoice = useMemo<QuayVoiceTrailerRecord[]>(() => {
    return vesselTrailers.map((row) => toQuayVoiceTrailerRecord(row));
  }, [toQuayVoiceTrailerRecord, vesselTrailers]);

  const selectedVesselRowsForVoice = useMemo<QuayVoiceTrailerRecord[]>(() => {
    return selectedVesselRows.map((row) => toQuayVoiceTrailerRecord(row));
  }, [selectedVesselRows, toQuayVoiceTrailerRecord]);

  const startAction = useCallback((actionType: string, trailerRowId: string) => {
    const key = `${actionType}:${trailerRowId}`;
    setActioningKeys((current) => (current.includes(key) ? current : [...current, key]));
    return key;
  }, []);

  const finishAction = useCallback((actionKey: string) => {
    setActioningKeys((current) => current.filter((key) => key !== actionKey));
  }, []);

  const hasAction = useCallback((actionType: string, trailerRowId: string) => {
    return actioningKeys.includes(`${actionType}:${trailerRowId}`);
  }, [actioningKeys]);

  const hasAnyActionForTrailer = useCallback((trailerRowId: string) => {
    return actioningKeys.some((key) => key.endsWith(`:${trailerRowId}`));
  }, [actioningKeys]);

  const executeMobileAction = useCallback(async (input: {
    actionType: "MARK_ARRIVED" | "START_INSPECTION" | "SAVE_INSPECTION_PROGRESS" | "COMPLETE_INSPECTION" | "CONFIRM_DEPARTURE" | "CHANGE_LOAD_STATUS";
    trailerRowId: string;
    payload: Record<string, unknown>;
    fallbackError: string;
    successMessage?: string;
  }) => {
    const actionKey = startAction(input.actionType, input.trailerRowId);
    setError(null);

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
            actionType: input.actionType,
            payload: input.payload,
          },
        }),
      });

      const payload = (await response.json()) as {
        error?: string;
        message?: string;
        status?: string;
        updatedVesselTrailer?: {
          vesselTrailerId?: string;
          arrivalStatus?: string | null;
          status?: string | null;
          inspectionStartedAt?: string | null;
          inspectionCompletedAt?: string | null;
          hasDamage?: boolean | null;
          hasTemperatureAlert?: boolean | null;
          dischargedAt?: string | null;
        } | null;
      };
      if (!response.ok || payload.status === "failed" || payload.status === "conflict") {
        throw new Error(payload.error ?? payload.message ?? input.fallbackError);
      }

      setSuccess(input.successMessage ?? payload.message ?? "Action completed.");
      await loadData({ showLoading: false });

      const nowIso = new Date().toISOString();
      setVesselTrailers((current) =>
        current.map((row) => {
          if (row.id !== input.trailerRowId) {
            return row;
          }

          const updated = payload.updatedVesselTrailer;
          if (updated) {
            return {
              ...row,
              arrival_status: updated.arrivalStatus ?? row.arrival_status,
              inspection_started_at: updated.inspectionStartedAt ?? row.inspection_started_at,
              inspection_completed_at: updated.inspectionCompletedAt ?? row.inspection_completed_at,
              has_damage: updated.hasDamage ?? row.has_damage,
              has_temperature_alert: updated.hasTemperatureAlert ?? row.has_temperature_alert,
              discharged_at: updated.dischargedAt ?? row.discharged_at,
            };
          }

          if (input.actionType === "MARK_ARRIVED") {
            return {
              ...row,
              arrival_status: "arrived",
              discharged_at: row.discharged_at ?? nowIso,
            };
          }

          if (input.actionType === "START_INSPECTION") {
            return {
              ...row,
              inspection_started_at: row.inspection_started_at ?? nowIso,
            };
          }

          if (input.actionType === "COMPLETE_INSPECTION") {
            return {
              ...row,
              arrival_status: "arrived",
              inspection_completed_at: row.inspection_completed_at ?? nowIso,
            };
          }

          return row;
        }),
      );
      return true;
    } catch (actionErr) {
      setError(actionErr instanceof Error ? actionErr.message : input.fallbackError);
      return false;
    } finally {
      finishAction(actionKey);
    }
  }, [finishAction, loadData, startAction]);

  const markArrived = useCallback(async (row: VesselTrailerRow) => {
    if (hasAction("MARK_ARRIVED", row.id)) {
      return false;
    }

    if (!isVesselListConfirmed(listStatusByOperationId.get(row.vessel_operation_id))) {
      setError(VESSEL_LIST_MUST_BE_CONFIRMED_BEFORE_ARRIVALS_MESSAGE);
      return false;
    }

    return executeMobileAction({
      actionType: "MARK_ARRIVED",
      trailerRowId: row.id,
      payload: {
        vesselTrailerId: row.id,
        trailerNumber: row.trailer_number ?? undefined,
        operationId: row.vessel_operation_id,
      },
      fallbackError: "Unable to record discharge.",
      successMessage: "Trailer discharged. Confirm reception on desktop to place it.",
    });
  }, [executeMobileAction, hasAction, listStatusByOperationId]);

  const changeLoadStatus = useCallback(async (row: TrailerRow & TrailerJobCommitmentFields) => {
    const nextLoadStatus = oppositePhysicalLoadStatus(row.load_status);
    if (!nextLoadStatus || hasAction("CHANGE_LOAD_STATUS", row.id) || isTrailerReservedByActiveJob(row)) {
      return false;
    }

    const trailerNumber = row.trailer_number ?? "this trailer";
    const confirmed = window.confirm(`Change ${trailerNumber} from ${row.load_status ?? "Unknown"} to ${nextLoadStatus}?`);
    if (!confirmed) {
      return false;
    }

    return executeMobileAction({
      actionType: "CHANGE_LOAD_STATUS",
      trailerRowId: row.id,
      payload: {
        trailerId: row.id,
        trailerNumber: row.trailer_number ?? undefined,
        nextLoadStatus,
        expectedCurrentLoadStatus: row.load_status,
      },
      fallbackError: "Unable to correct load status.",
      successMessage: `${trailerNumber} set to ${nextLoadStatus}.`,
    });
  }, [executeMobileAction, hasAction]);

  const confirmDeparture = useCallback(async (row: (typeof departureRows)[number]) => {
    if (!isEligibleForDeparture(row) || hasAction("CONFIRM_DEPARTURE", row.id)) {
      return false;
    }

    return executeMobileAction({
      actionType: "CONFIRM_DEPARTURE",
      trailerRowId: row.id,
      payload: {
        trailerId: row.id,
        trailerNumber: row.trailer_number ?? undefined,
      },
      fallbackError: "Unable to confirm departure.",
      successMessage: `${row.trailer_number ?? "Trailer"} departed.`,
    });
  }, [executeMobileAction, hasAction]);

  const refreshInstructionStatus = useCallback(async (assignment: DriverAssignmentRow, trailer: TrailerRow) => {
    if (!assignment.driver_id) {
      return;
    }

    const sessionResult = await supabase.auth.getSession();
    const accessToken = sessionResult.data.session?.access_token;
    if (!accessToken) {
      throw new Error("Authentication session not available.");
    }

    const params = new URLSearchParams({
      driverId: assignment.driver_id,
      deliveryBookingId: assignment.id,
      trailerId: trailer.id,
      limit: "1",
    });

    const response = await fetch(`/api/operations/driver-instructions?${params.toString()}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });

    const payload = (await response.json().catch(() => ({}))) as {
      error?: string;
      instructions?: Array<{ createdAt: string; readAt: string | null }>;
      latestResponse?: {
        responseType: "ok" | "completed" | "arrived" | "delayed" | "problem" | "call_me";
        message: string | null;
        createdAt: string;
        isException: boolean;
      } | null;
      timeline?: Array<{
        id: string;
        kind: "manager_instruction" | "driver_response";
        createdAt: string;
        actorLabel: string;
        text: string;
        isException: boolean;
      }>;
    };

    if (!response.ok) {
      throw new Error(payload.error || "Unable to refresh instruction status.");
    }

    const latest = payload.instructions?.[0];
    if (!latest) {
      return;
    }

    setInstructionStatusByBookingId((current) => ({
      ...current,
      [assignment.id]: {
        sentAt: latest.createdAt,
        readAt: latest.readAt,
        latestResponse: payload.latestResponse ?? null,
        timeline: Array.isArray(payload.timeline) ? payload.timeline : [],
      },
    }));
  }, []);

  const sendInstruction = useCallback(async (assignment: DriverAssignmentRow, trailer: TrailerRow) => {
    if (sendingInstructionBookingId) {
      return;
    }

    if (!assignment.driver_id) {
      setError("Selected booking has no driver assignment.");
      return;
    }

    const instruction = instructionByBookingId[assignment.id]?.trim() ?? "";
    if (!instruction) {
      setError("Instruction cannot be empty.");
      return;
    }

    setSendingInstructionBookingId(assignment.id);
    setError(null);

    try {
      const sessionResult = await supabase.auth.getSession();
      const accessToken = sessionResult.data.session?.access_token;
      if (!accessToken) {
        throw new Error("Authentication session not available.");
      }

      const response = await fetch("/api/operations/driver-instructions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          driverId: assignment.driver_id,
          deliveryBookingId: assignment.id,
          trailerId: trailer.id,
          trailerNumber: trailer.trailer_number,
          instruction,
        }),
      });

      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        instruction?: { createdAt: string; readAt: string | null };
      };

      if (!response.ok) {
        throw new Error(payload.error || "Unable to send instruction.");
      }

      setInstructionByBookingId((current) => ({
        ...current,
        [assignment.id]: "",
      }));

      if (payload.instruction) {
        const sentAt = payload.instruction.createdAt;
        const readAt = payload.instruction.readAt;
        setInstructionStatusByBookingId((current) => ({
          ...current,
          [assignment.id]: {
            sentAt,
            readAt,
            latestResponse: current[assignment.id]?.latestResponse ?? null,
            timeline: current[assignment.id]?.timeline ?? [],
          },
        }));
      }

      setSuccess("Instruction sent to driver.");
      await refreshInstructionStatus(assignment, trailer);
    } catch (actionErr) {
      setError(actionErr instanceof Error ? actionErr.message : "Unable to send instruction.");
    } finally {
      setSendingInstructionBookingId(null);
    }
  }, [instructionByBookingId, refreshInstructionStatus, sendingInstructionBookingId]);

  const refreshVisibleInstructionStatuses = useCallback(async () => {
    const refreshTargets = departureRows
      .map((row) => ({ row, assignment: assignmentByTrailerId.get(row.id) }))
      .filter((item) => {
        return Boolean(item.assignment?.driver_id) && Boolean(item.assignment && instructionStatusByBookingId[item.assignment.id]);
      });

    if (refreshTargets.length === 0) {
      return;
    }

    await Promise.allSettled(
      refreshTargets.map(async (item) => {
        if (!item.assignment) {
          return;
        }

        await refreshInstructionStatus(item.assignment, item.row);
      }),
    );
  }, [assignmentByTrailerId, departureRows, instructionStatusByBookingId, refreshInstructionStatus]);

  useOperationalRealtime(["dashboard"], () => {
    void refreshVisibleInstructionStatuses();
  }, { debounceMs: 750 });

  const advanceExport = useCallback(async (row: ExportRow) => {
    if (hasAction("EXPORT_ADVANCE", row.id)) {
      return;
    }

    const actionKey = startAction("EXPORT_ADVANCE", row.id);
    setError(null);

    try {
      const result = await advanceExportAllocationStatus(supabase, {
        allocation: row,
        sourceModule: "export",
      });

      setSuccess(`Export updated to ${getExportAllocationStatusLabel(result.nextStatus)}.`);
      await loadData({ showLoading: false });
    } catch (actionErr) {
      setError(actionErr instanceof Error ? actionErr.message : "Unable to update export status.");
    } finally {
      finishAction(actionKey);
    }
  }, [finishAction, hasAction, loadData, startAction]);

  const selectedInspectionTrailer = useMemo<MobileInspectionTrailer | null>(() => {
    if (!inspectionTrailerId) {
      return null;
    }

    const row = vesselTrailers.find((item) => item.id === inspectionTrailerId);
    if (!row) {
      return null;
    }

    return {
      vesselTrailerId: row.id,
      trailerId: row.trailer_id ?? null,
      trailerNumber: row.trailer_number ?? "Unknown",
      operationId: row.vessel_operation_id,
      status: row.arrival_status,
      arrivalStatus: row.arrival_status,
      inspectionStartedAt: row.inspection_started_at,
      inspectionCompletedAt: row.inspection_completed_at,
      expectedFrontTemperature: row.expected_front_temperature,
      expectedRearTemperature: row.expected_rear_temperature,
      expectedTemperatureUnit: row.expected_temperature_unit,
      hasDamage: row.has_damage,
      hasTemperatureAlert: row.has_temperature_alert,
    };
  }, [inspectionTrailerId, vesselTrailers]);

  const selectedInspectionProgress = useMemo(() => {
    if (!selectedInspectionTrailer) {
      return INITIAL_INSPECTION_PROGRESS;
    }

    return inspectionProgressByTrailerId[selectedInspectionTrailer.vesselTrailerId] ?? INITIAL_INSPECTION_PROGRESS;
  }, [inspectionProgressByTrailerId, selectedInspectionTrailer]);

  const loadInspectionActivity = useCallback(async (target: MobileInspectionTrailer) => {
    setInspectionActivityLoading(true);

    try {
      const rows = await getTrailerActivity({
        trailerId: target.trailerId,
        trailerNumber: target.trailerNumber,
        limit: 40,
      });

      setInspectionActivityRows(rows);
    } catch (activityErr) {
      setInspectionActivityRows([]);
      setError(activityErr instanceof Error ? activityErr.message : "Unable to load inspection activity.");
    } finally {
      setInspectionActivityLoading(false);
    }
  }, []);

  const openInspectionPanel = useCallback(async (row: VesselTrailerRow) => {
    setInspectionTrailerId(row.id);
    setInspectionPanelOpen(true);

    if (!inspectionProgressByTrailerId[row.id]) {
      setInspectionProgressByTrailerId((current) => ({
        ...current,
        [row.id]: INITIAL_INSPECTION_PROGRESS,
      }));
    }

    const trailerForPanel: MobileInspectionTrailer = {
      vesselTrailerId: row.id,
      trailerId: row.trailer_id ?? null,
      trailerNumber: row.trailer_number ?? "Unknown",
      operationId: row.vessel_operation_id,
      status: row.arrival_status,
      arrivalStatus: row.arrival_status,
      inspectionStartedAt: row.inspection_started_at,
      inspectionCompletedAt: row.inspection_completed_at,
      expectedFrontTemperature: row.expected_front_temperature,
      expectedRearTemperature: row.expected_rear_temperature,
      expectedTemperatureUnit: row.expected_temperature_unit,
      hasDamage: row.has_damage,
      hasTemperatureAlert: row.has_temperature_alert,
    };

    await loadInspectionActivity(trailerForPanel);
  }, [inspectionProgressByTrailerId, loadInspectionActivity]);

  const updateInspectionProgress = useCallback((patch: Partial<MobileInspectionProgress>) => {
    if (!inspectionTrailerId) {
      return;
    }

    setInspectionProgressByTrailerId((current) => ({
      ...current,
      [inspectionTrailerId]: {
        ...(current[inspectionTrailerId] ?? INITIAL_INSPECTION_PROGRESS),
        ...patch,
      },
    }));
  }, [inspectionTrailerId]);

  const buildInspectionPayload = useCallback((trailer: MobileInspectionTrailer, progress: MobileInspectionProgress) => {
    return {
      vesselTrailerId: trailer.vesselTrailerId,
      trailerNumber: trailer.trailerNumber,
      frontTemperature: parseNumericInput(progress.frontTemperature),
      rearTemperature: parseNumericInput(progress.rearTemperature),
      unit: trailer.expectedTemperatureUnit ?? "C",
      notes: progress.notes,
      damage: {
        hasDamage: progress.damage === "yes",
        damageType: progress.damage === "yes" ? progress.damageType || null : null,
        damageLocation: progress.damage === "yes" ? progress.damageLocation || null : null,
        damageDescription: progress.damage === "yes" ? progress.damageDescription || null : null,
      },
    };
  }, []);

  const handleStartInspection = useCallback(async () => {
    if (!selectedInspectionTrailer || !canInspect) {
      return;
    }

    await executeMobileAction({
      actionType: "START_INSPECTION",
      trailerRowId: selectedInspectionTrailer.vesselTrailerId,
      payload: {
        vesselTrailerId: selectedInspectionTrailer.vesselTrailerId,
        trailerNumber: selectedInspectionTrailer.trailerNumber,
      },
      fallbackError: "Unable to start inspection.",
      successMessage: "Inspection started.",
    });
  }, [canInspect, executeMobileAction, selectedInspectionTrailer]);

  const handleSaveInspectionProgress = useCallback(async () => {
    if (!selectedInspectionTrailer || !canInspect) {
      return;
    }

    await executeMobileAction({
      actionType: "SAVE_INSPECTION_PROGRESS",
      trailerRowId: selectedInspectionTrailer.vesselTrailerId,
      payload: buildInspectionPayload(selectedInspectionTrailer, selectedInspectionProgress),
      fallbackError: "Unable to save inspection progress.",
      successMessage: "Inspection progress saved.",
    });
  }, [buildInspectionPayload, canInspect, executeMobileAction, selectedInspectionProgress, selectedInspectionTrailer]);

  const handleCompleteInspection = useCallback(async () => {
    if (!selectedInspectionTrailer || !canCompleteInspection) {
      return;
    }

    const succeeded = await executeMobileAction({
      actionType: "COMPLETE_INSPECTION",
      trailerRowId: selectedInspectionTrailer.vesselTrailerId,
      payload: buildInspectionPayload(selectedInspectionTrailer, selectedInspectionProgress),
      fallbackError: "Unable to complete inspection.",
      successMessage: "Inspection completed.",
    });

    if (succeeded) {
      setInspectionPanelOpen(false);
    }
  }, [buildInspectionPayload, canCompleteInspection, executeMobileAction, selectedInspectionProgress, selectedInspectionTrailer]);

  const handleUploadInspectionPhoto = useCallback(async (input: { file: File; category: string; description: string | null }) => {
    if (!selectedInspectionTrailer) {
      throw new Error("Select a trailer before uploading photos.");
    }

    const {
      data: { session },
    } = await supabase.auth.getSession();

    const uploadedBy = session?.user?.email?.trim() || session?.user?.id || "TrailerHub User";

    await saveVesselInspectionPhoto({
      vesselTrailerId: selectedInspectionTrailer.vesselTrailerId,
      vesselOperationId: selectedInspectionTrailer.operationId,
      trailerId: selectedInspectionTrailer.trailerId,
      trailerNumber: selectedInspectionTrailer.trailerNumber,
      file: input.file,
      category: input.category,
      description: input.description,
      uploadedBy,
    });

    await loadInspectionActivity(selectedInspectionTrailer);
  }, [loadInspectionActivity, selectedInspectionTrailer]);

  const updateVoiceOutput = useCallback((status: VoiceOutputStatus, message: string | null = null) => {
    setVoiceOutputStatus(status);
    setVoiceOutputMessage(message);
  }, []);

  const speakVoiceOutput = useCallback((text: string, options?: { force?: boolean }) => {
    if (!isSpeechSynthesisSupported()) {
      updateVoiceOutput("unavailable", "Speech synthesis is unavailable in this browser.");
      return false;
    }

    if (!voiceResponsesEnabled && !options?.force) {
      cancelVoiceResponseSpeech();
      return false;
    }

    updateVoiceOutput("speaking", null);

    const spoken = speakVoiceResponse(text, {
      lang: voiceLanguage,
      callbacks: {
        onStart: () => updateVoiceOutput("speaking", null),
        onEnd: () => updateVoiceOutput("completed", null),
        onError: (reason) => updateVoiceOutput("error", reason),
      },
    });

    if (!spoken) {
      updateVoiceOutput("unavailable", "Speech synthesis is unavailable in this browser.");
    }

    return spoken;
  }, [updateVoiceOutput, voiceLanguage, voiceResponsesEnabled]);

  const handleVoiceTest = useCallback(() => {
    const phrase = buildVoiceTestPhrase(voiceLanguage);
    void speakVoiceOutput(phrase, { force: true });
  }, [speakVoiceOutput, voiceLanguage]);

  const inspectionPanelSubmitting = selectedInspectionTrailer
    ? hasAction("START_INSPECTION", selectedInspectionTrailer.vesselTrailerId)
      || hasAction("SAVE_INSPECTION_PROGRESS", selectedInspectionTrailer.vesselTrailerId)
      || hasAction("COMPLETE_INSPECTION", selectedInspectionTrailer.vesselTrailerId)
    : false;

  const runVoiceCommand = useCallback(async (recognizedPhrase: string) => {
    const trimmedPhrase = recognizedPhrase.trim();
    if (!trimmedPhrase) {
      setVoiceStatus("error");
      setVoiceErrorMessage("No speech detected. Tap retry and speak again.");
      setVoiceResult({
        recognizedPhrase,
        resolvedTrailer: null,
        response: "No speech detected. Tap retry and speak again.",
        details: null,
        status: "error",
      });
      return;
    }

    setVoiceStatus("processing");
    setVoiceErrorMessage(null);

    const result = await executeQuayVoiceCommand({
      recognizedText: trimmedPhrase,
      selectedVesselId: selectedVessel?.id ?? null,
      selectedVesselRows: selectedVesselRowsForVoice,
      allRows: allVesselRowsForVoice,
      trailerMetaByNumber,
      canMarkArrived: canArrive,
      isTrailerBusy: (trailerRowId) => hasAnyActionForTrailer(trailerRowId),
      language: voiceLanguage,
      onMarkArrived: async (trailer) => {
        const target = vesselTrailers.find((row) => row.id === trailer.id);
        if (!target) {
          return false;
        }

        return markArrived(target);
      },
    });

    const normalizedTrailer = result.trailerNumber ? result.trailerNumber.replace(/[^A-Z0-9]/g, "") : null;
    const voiceTrailer = normalizedTrailer
      ? allVesselRowsForVoice.find((row) => normalizeTrailerNumber(row.trailerNumber)?.replace(/[^A-Z0-9]/g, "") === normalizedTrailer)
      : null;
    const trailerMeta = normalizedTrailer ? trailerMetaByNumber[normalizedTrailer] ?? null : null;
    const notOnSelectedVessel = Boolean(
      voiceTrailer
      && selectedVessel
      && voiceTrailer.vesselOperationId !== selectedVessel.id,
    );
    const summary = voiceTrailer
      ? buildQuayTrailerVoiceSummary({
          trailer: voiceTrailer,
          trailerMeta,
          notOnSelectedVessel,
        })
      : null;

    setVoiceResult({
      recognizedPhrase: result.recognizedText,
      resolvedTrailer: result.trailerNumber,
      response: result.responseText,
      details: result.details ?? summary?.details ?? null,
      status: result.status,
    });

    if (result.status === "error") {
      setVoiceStatus("error");
      setVoiceErrorMessage(result.responseText);
    } else {
      setVoiceStatus("idle");
      void speakVoiceOutput(result.speakText);
    }
  }, [allVesselRowsForVoice, canArrive, hasAnyActionForTrailer, markArrived, selectedVessel, selectedVesselRowsForVoice, speakVoiceOutput, trailerMetaByNumber, vesselTrailers, voiceLanguage]);

  const handleVoiceMicToggle = useCallback(() => {
    if (!isSpeechRecognitionSupported) {
      setVoiceStatus("error");
      setVoiceErrorMessage("Speech recognition is not supported in this browser.");
      return;
    }

    if (isListening) {
      setVoiceStatus("processing");
      stopListening();
      return;
    }

    resetTranscript();
    setVoiceErrorMessage(null);
    setVoiceStatus("listening");
    startListening();
  }, [isListening, isSpeechRecognitionSupported, resetTranscript, startListening, stopListening]);

  const handleVoiceRetry = useCallback(() => {
    setVoiceErrorMessage(null);
    setVoiceStatus("idle");
    setVoiceResult(null);
    cancelVoiceResponseSpeech();
    updateVoiceOutput("idle", null);
    resetTranscript();
  }, [resetTranscript, updateVoiceOutput]);

  const handleToggleVoiceResponses = useCallback(() => {
    const next = !voiceResponsesEnabled;
    setVoiceResponsesEnabledState(next);
    setVoiceResponsesEnabled(next);
    if (!next && isSpeechSynthesisSupported()) {
      cancelVoiceResponseSpeech();
      updateVoiceOutput("idle", null);
    }
  }, [updateVoiceOutput, voiceResponsesEnabled]);

  useEffect(() => {
    if (!speechRecognitionError) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      setVoiceStatus("error");
      setVoiceErrorMessage(speechRecognitionError);
    }, 0);

    return () => window.clearTimeout(timeoutId);
  }, [speechRecognitionError]);

  useEffect(() => {
    const wasListening = wasListeningRef.current;
    wasListeningRef.current = isListening;

    if (!wasListening || isListening || (voiceStatus !== "processing" && voiceStatus !== "listening")) {
      return;
    }

    const recognizedPhrase = `${transcript} ${interimTranscript}`.trim();
    void runVoiceCommand(recognizedPhrase);
  }, [interimTranscript, isListening, runVoiceCommand, transcript, voiceStatus]);

  return (
    <PermissionGuard roleKey={mobileRoleKey} moduleKey="dashboard" action="view" allowWhenRoleMissing={false}>
      {!isSupervisorMobileRole ? (
        <section className="min-h-[60vh] px-3 py-6">
          <div className="mx-auto max-w-lg rounded-3xl border border-rose-200 bg-rose-50 p-5 text-rose-800 shadow-sm">
            <h2 className="text-xl font-semibold">Access denied</h2>
            <p className="mt-2 text-sm">You do not have permission to access Master Mobile.</p>
          </div>
        </section>
      ) : null}

      {isSupervisorMobileRole ? (
        <main className="mobile-safe-shell min-h-screen bg-[radial-gradient(circle_at_top,_rgba(14,165,233,0.16),_transparent_35%),linear-gradient(180deg,_#04111f_0%,_#eaf3ff_20%,_#f5f9ff_100%)] text-slate-900 md:hidden">
          <div className="mx-auto flex max-w-lg flex-col gap-3 px-2 pb-24 pt-2">
            <header className="rounded-[1.55rem] border border-white/60 bg-slate-950 px-4 py-4 text-white shadow-[0_16px_44px_rgba(15,23,42,0.24)]">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.32em] text-cyan-300">Master Mobile</p>
                  <h1 className="mt-2 text-2xl font-semibold tracking-tight">Operational Quay Console</h1>
                  <p className="mt-1 text-sm text-slate-300">{userLabel} · {roleLabel}</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    void loadData({ showLoading: false });
                  }}
                  disabled={isLoadingData}
                  className="inline-flex items-center gap-1 rounded-xl border border-white/20 bg-white/10 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Refresh
                </button>
              </div>
            </header>

            {error ? <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div> : null}
            {success ? <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{success}</div> : null}

            {activeTab === "home" ? (
              <section className="space-y-3">
                <Card title="Core Operations" subtitle="Reach each operational workflow in one tap.">
                  <div className="grid grid-cols-2 gap-2">
                    <NavBlock icon={<Ship className="h-5 w-5" />} label="Vessel Operations" onPress={() => handleTabChange("vessel")} />
                    <NavBlock icon={<Layers3 className="h-5 w-5" />} label="Compound" onPress={() => handleTabChange("compound")} />
                    <NavBlock icon={<Truck className="h-5 w-5" />} label="Departures" onPress={() => handleTabChange("departures")} />
                    <NavBlock icon={<SquareStack className="h-5 w-5" />} label="Export Operations" onPress={() => handleTabChange("exports")} />
                  </div>
                </Card>

                <Card title="Live Summary" subtitle={isLoading || isLoadingData ? "Loading live operational counters..." : "Compact live indicators for quay decisions."}>
                  <div className="grid grid-cols-2 gap-2">
                    <MiniStat label="In Compound" value={summary.inCompound} />
                    <MiniStat label="Pending Arrivals" value={summary.pendingArrivals} />
                    <MiniStat label="Arrived" value={summary.arrivedCount} />
                    <MiniStat label="Priority" value={summary.priorityTrailers} />
                    <MiniStat label="Temp Alerts" value={summary.temperatureAlerts} tone="warn" icon={<ThermometerSnowflake className="h-3.5 w-3.5" />} />
                    <MiniStat label="Op Alerts" value={summary.operationalAlerts} tone="danger" icon={<AlertTriangle className="h-3.5 w-3.5" />} />
                  </div>
                </Card>

                <Card title="Operational Alerts" subtitle="Most recent active/open alerts.">
                  {alerts.length === 0 ? <p className="text-sm text-slate-500">No active alerts.</p> : (
                    <div className="space-y-2">
                      {alerts.slice(0, 4).map((alert) => (
                        <div key={alert.id} className="rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2">
                          <p className="text-sm font-semibold text-slate-900">{alert.title}</p>
                          <p className="text-xs text-slate-500">{(alert.severity ?? "info").toUpperCase()} · {alert.trailer_number ?? "No trailer"} · {formatDateTime(alert.created_at)}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              </section>
            ) : null}

            {activeTab === "vessel" ? (
              <section className="space-y-3">
                <Card title="Voice Assistant" subtitle="Push-to-talk trailer lookup and safe Arrived command.">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleVoiceMicToggle}
                      disabled={voiceStatus === "processing"}
                      className={`inline-flex h-12 w-12 items-center justify-center rounded-full border text-white ${voiceStatus === "listening" ? "border-rose-400 bg-rose-500" : "border-cyan-500 bg-cyan-600"} disabled:cursor-not-allowed disabled:border-slate-300 disabled:bg-slate-400`}
                      aria-label={voiceStatus === "listening" ? "Stop listening" : "Start push to talk"}
                    >
                      {voiceStatus === "listening" ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
                    </button>

                    <button
                      type="button"
                      onClick={handleVoiceTest}
                      className="inline-flex h-10 items-center rounded-full border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700"
                      aria-label="Test voice output"
                    >
                      Test Voice
                    </button>

                    <button
                      type="button"
                      onClick={handleVoiceRetry}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600"
                      aria-label="Retry voice command"
                    >
                      <RotateCcw className="h-4 w-4" />
                    </button>

                    <button
                      type="button"
                      onClick={handleToggleVoiceResponses}
                      className={`inline-flex h-10 w-10 items-center justify-center rounded-full border ${voiceResponsesEnabled ? "border-cyan-400 bg-cyan-100 text-cyan-800" : "border-slate-300 bg-white text-slate-500"}`}
                      aria-label="Toggle spoken responses"
                    >
                      <Volume2 className="h-4 w-4" />
                    </button>

                    <div className="ml-auto flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700">
                      <Languages className="h-3.5 w-3.5" />
                      <select
                        value={voiceLanguage}
                        onChange={(event) => setVoiceLanguage(event.target.value as VoiceLanguage)}
                        className="bg-transparent text-xs font-semibold outline-none"
                        aria-label="Voice recognition language"
                      >
                        <option value="en-GB">EN</option>
                        <option value="pt-PT">PT</option>
                      </select>
                    </div>
                  </div>

                  <div className="mt-2 rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                    <p>
                      State: {voiceStatus === "idle" ? "Idle" : voiceStatus === "listening" ? "Listening" : voiceStatus === "processing" ? "Processing" : "Error"}
                    </p>
                    <p className="mt-1">{isSpeechRecognitionSupported ? "Tap mic, speak short command, tap again or pause to process." : "Speech recognition unavailable. Use touch controls."}</p>
                  </div>

                  <div className="mt-2 rounded-2xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
                    <p>Voice output: {voiceOutputStatus === "idle" ? "Idle" : voiceOutputStatus === "speaking" ? "Speaking" : voiceOutputStatus === "completed" ? "Completed" : voiceOutputStatus === "error" ? "Error" : "Unavailable"}</p>
                    {voiceOutputMessage ? <p className="mt-1 text-slate-500">{voiceOutputMessage}</p> : null}
                  </div>

                  {voiceResult ? (
                    <div className={`mt-2 rounded-2xl border px-3 py-2 text-xs ${voiceResult.status === "success" ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-rose-200 bg-rose-50 text-rose-900"}`}>
                      <p><span className="font-semibold">Heard:</span> {voiceResult.recognizedPhrase || "-"}</p>
                      <p className="mt-1"><span className="font-semibold">Trailer:</span> {voiceResult.resolvedTrailer ?? "Not resolved"}</p>
                      <p className="mt-1"><span className="font-semibold">Response:</span> {voiceResult.response}</p>
                      {voiceResult.details ? <p className="mt-1">{voiceResult.details}</p> : null}
                    </div>
                  ) : null}

                  {voiceErrorMessage ? <p className="mt-2 text-xs text-rose-700">{voiceErrorMessage}</p> : null}
                </Card>

                <Card title="Active Vessel Workspace" subtitle="Persistent quay queue with in-place Arrived and Inspection actions.">
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {activeVessels.map((vessel) => (
                      <button
                        key={vessel.id}
                        type="button"
                        onClick={() => setSelectedVesselId(vessel.id)}
                        className={`min-w-[220px] rounded-2xl border px-3 py-2 text-left ${selectedVessel?.id === vessel.id ? "border-cyan-400 bg-cyan-50" : "border-slate-200 bg-white"}`}
                      >
                        <p className="text-sm font-semibold text-slate-900">{vessel.vessel_name ?? "Unnamed vessel"}</p>
                        <p className="text-xs text-slate-600">{vessel.sailing_reference ?? "No reference"}</p>
                        <p className="text-xs text-slate-500">ETA {formatDateTime(vessel.expected_arrival_at)} · ATA {formatDateTime(vessel.actual_arrival_at)}</p>
                      </button>
                    ))}
                  </div>

                  {!isSelectedVesselListConfirmed ? (
                    <div className="mt-2 rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                      Vessel list is not confirmed. Confirm the list on the Vessel Operation page before trailers can be marked Arrived.
                    </div>
                  ) : null}

                  <div className="mt-2 grid grid-cols-5 gap-1.5 text-center">
                    <CountChip label="Total" value={vesselQuickCounts.total} />
                    <CountChip label="Arrived" value={vesselQuickCounts.arrived} />
                    <CountChip label="Remaining" value={vesselQuickCounts.remaining} />
                    <CountChip label="Insp. Pending" value={vesselQuickCounts.inspectionPending} />
                    <CountChip label="Priority" value={vesselQuickCounts.priority} />
                  </div>

                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <QuickFilterChip label="All" active={vesselQuickFilter === "all"} onPress={() => setVesselQuickFilter("all")} />
                    <QuickFilterChip label="Pending Arrival" active={vesselQuickFilter === "pending_arrival"} onPress={() => setVesselQuickFilter("pending_arrival")} />
                    <QuickFilterChip label="Inspection Pending" active={vesselQuickFilter === "inspection_pending"} onPress={() => setVesselQuickFilter("inspection_pending")} />
                    <QuickFilterChip label="Priority" active={vesselQuickFilter === "priority"} onPress={() => setVesselQuickFilter("priority")} />
                    <QuickFilterChip label="Temperature Required" active={vesselQuickFilter === "temperature_required"} onPress={() => setVesselQuickFilter("temperature_required")} />
                    <QuickFilterChip label="Alerts" active={vesselQuickFilter === "alerts"} onPress={() => setVesselQuickFilter("alerts")} />
                  </div>

                  <div className="mt-2 flex items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2">
                    <Search className="h-4 w-4 text-slate-500" />
                    <input
                      value={vesselFilter}
                      onChange={(event) => setVesselFilter(event.target.value)}
                      placeholder="Find trailer or customer"
                      className="w-full bg-transparent text-sm outline-none"
                    />
                  </div>

                  <div className="mt-2 space-y-2">
                    {filteredVesselRows.length === 0 ? <p className="text-sm text-slate-500">No trailers match this vessel filter.</p> : null}
                    {filteredVesselRows.map((row) => {
                      const pendingArrivedAction = hasAction("MARK_ARRIVED", row.id);
                      const pendingAnyAction = hasAnyActionForTrailer(row.id);
                      const canMarkArrived = canArrive && isSelectedVesselListConfirmed && isPendingArrivalState(row.arrival_status);
                      const canOpenInspection = canInspect && (isArrivedState(row.arrival_status) || row.inspection_started_at !== null || row.inspection_completed_at !== null);
                      const tempRequired = isTemperatureRequired(row);
                      const tempStatus = !tempRequired
                        ? "Temp n/a"
                        : row.has_temperature_alert
                          ? "Temp alert"
                          : row.inspection_completed_at
                            ? "Temp complete"
                            : "Temp pending";
                      const inspectionStatusLabel = row.inspection_completed_at
                        ? "Completed"
                        : isArrivedState(row.arrival_status)
                          ? "Arrived - Inspection Pending"
                          : "Not arrived";

                      return (
                        <article key={row.id} className="rounded-2xl border border-slate-200 bg-white p-3">
                          <p className="text-xl font-semibold tracking-tight text-slate-900">{row.trailer_number ?? "-"}</p>
                          <p className="text-xs text-slate-600">{row.customer ?? "-"}</p>

                          <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                            <InfoPill label="Priority" value={row.priority_level ?? "normal"} />
                            <InfoPill label="Arrival" value={row.arrival_status ?? "-"} />
                            <InfoPill label="Inspection" value={inspectionStatusLabel} />
                            <InfoPill label="Temperature" value={tempStatus} />
                          </div>

                          <div className="mt-2 flex flex-wrap gap-1">
                            {row.has_damage ? <Badge tone="danger" text="Damage" /> : <Badge tone="ok" text="No Damage" />}
                            {row.has_temperature_alert ? <Badge tone="warn" text="Temp Alert" /> : null}
                            {tempRequired ? <Badge tone="info" text="Temp Required" /> : null}
                          </div>

                          <div className="mt-3 grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() => void markArrived(row)}
                              disabled={!canMarkArrived || pendingArrivedAction}
                              className="rounded-xl bg-cyan-600 px-3 py-2 text-xs font-semibold text-white disabled:bg-cyan-300"
                            >
                              {pendingArrivedAction ? "Updating..." : "Arrived"}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                void openInspectionPanel(row);
                              }}
                              disabled={!canOpenInspection || pendingAnyAction}
                              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 disabled:opacity-50"
                            >
                              {pendingAnyAction ? "Busy..." : "Inspect"}
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </Card>
              </section>
            ) : null}

            {activeTab === "compound" ? (
              <section className="space-y-3">
                <StockCheckMobileCard />
                <Card title="Compound Live Access" subtitle="Search trailer and read position/status immediately.">
                  <div className="mb-2 flex items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2">
                    <Search className="h-4 w-4 text-slate-500" />
                    <input
                      value={compoundFilter}
                      onChange={(event) => setCompoundFilter(event.target.value)}
                      placeholder="Trailer, position, customer"
                      className="w-full bg-transparent text-sm outline-none"
                    />
                  </div>

                  <div className="space-y-2">
                    {compoundRows.length === 0 ? <p className="text-sm text-slate-500">No compound trailers match this filter.</p> : null}
                    {compoundRows.map((row) => {
                      const reservationLabel = getTrailerJobReservationLabel(row);
                      const reservedByActiveJob = isTrailerReservedByActiveJob(row);
                      const nextLoadStatus = oppositePhysicalLoadStatus(row.load_status);
                      const loaded = isTrailerLoadStatusLoaded(row.load_status);
                      const criticalLabel = getCompoundSafetyCriticalLabel(row.operational_status);
                      const loadedHighlight = shouldApplyCompoundLoadedHighlight({
                        loadStatus: row.load_status,
                        operationalStatus: row.operational_status,
                      });
                      const cardToneClass = loadedHighlight
                        ? compoundLoadedCardClassNames.mobile
                        : loaded && criticalLabel
                          ? compoundCriticalCardClassNames.mobile
                          : "border-slate-200 bg-white";

                      return (
                      <article
                        key={row.id}
                        data-compound-loaded={loadedHighlight ? "true" : "false"}
                        className={`rounded-2xl border p-3 ${cardToneClass}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-lg font-semibold text-slate-900">{row.trailer_number ?? "-"}</p>
                          {loaded ? (
                            <span className={compoundLoadedBadgeClassNames.mobile}>{COMPOUND_LOADED_BADGE_LABEL}</span>
                          ) : null}
                        </div>
                        <p className="text-xs text-slate-600">{row.customer ?? "-"}</p>
                        <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                          <InfoPill label="Position" value={row.compound_position ?? "-"} />
                          <InfoPill label="Load" value={row.load_status ?? "-"} />
                          <InfoPill label="Status" value={row.operational_status ?? "-"} />
                          <InfoPill label="Area" value="Compound" />
                        </div>
                        {loaded && criticalLabel ? (
                          <div className="mt-2">
                            <span className={compoundCriticalBadgeClassNames.mobile}>{criticalLabel}</span>
                          </div>
                        ) : null}
                        {reservationLabel ? (
                          <div className="mt-2">
                            <Badge tone="warn" text={reservationLabel} />
                          </div>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => {
                            void changeLoadStatus(row);
                          }}
                          disabled={!canCorrectLoadStatus || !nextLoadStatus || reservedByActiveJob || hasAction("CHANGE_LOAD_STATUS", row.id)}
                          className="mt-3 inline-flex w-full items-center justify-center rounded-xl bg-slate-950 px-3 py-2 text-xs font-semibold text-white disabled:bg-slate-400"
                        >
                          {hasAction("CHANGE_LOAD_STATUS", row.id)
                            ? "Updating..."
                            : nextLoadStatus === "Loaded"
                              ? "Mark Loaded"
                              : nextLoadStatus === "Empty"
                                ? "Mark Empty"
                                : "Change Load Status"}
                        </button>
                        {reservedByActiveJob ? (
                          <p className="mt-2 text-xs text-slate-500">
                            Load status correction unavailable. {reservationLabel}.
                          </p>
                        ) : null}
                      </article>
                      );
                    })}
                  </div>
                </Card>
              </section>
            ) : null}

            {activeTab === "departures" ? (
              <section className="space-y-3">
                <Card title="Departures Mobile Access" subtitle="Confirm eligible trailers here. Linked Export allocations complete when departure is confirmed. Active Delivery stays blocked.">
                  <div className="mb-2 flex items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2">
                    <Search className="h-4 w-4 text-slate-500" />
                    <input
                      value={departuresFilter}
                      onChange={(event) => setDeparturesFilter(event.target.value)}
                      placeholder="Trailer, customer, position"
                      className="w-full bg-transparent text-sm outline-none"
                    />
                  </div>

                  {!canViewDepartures ? <p className="text-sm text-rose-700">Your role cannot access departures.</p> : null}

                  <div className="space-y-2">
                    {departureRows.length === 0 ? <p className="text-sm text-slate-500">No departure candidates found.</p> : null}
                    {departureRows.map((row) => {
                      const trailerNumber = row.trailer_number ?? "";
                      const assignment = assignmentByTrailerId.get(row.id);
                      const status = assignment ? instructionStatusByBookingId[assignment.id] : null;
                      const eligible = isEligibleForDeparture(row);
                      const reservationLabel = getTrailerJobReservationLabel(row);
                      const exportLink = describeLinkedExportForDeparture(row);
                      const pendingDeparture = hasAction("CONFIRM_DEPARTURE", row.id);

                      return (
                        <article key={row.id} className="rounded-2xl border border-slate-200 bg-white p-3">
                          <p className="text-lg font-semibold text-slate-900">{trailerNumber || "-"}</p>
                          <p className="text-xs text-slate-600">{row.customer ?? "-"}</p>
                          <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                            <InfoPill label="Position" value={row.compound_position ?? "-"} />
                            <InfoPill label="Load" value={row.load_status ?? "-"} />
                          </div>
                          {row.hasActiveDelivery ? (
                            <div className="mt-2">
                              <Badge tone="warn" text="Reserved - Delivery" />
                            </div>
                          ) : null}
                          {exportLink ? (
                            <div className="mt-2 space-y-1">
                              <Badge tone="info" text="EXPORT" />
                              <p className="text-xs text-slate-600">{exportLink.summary}</p>
                              <p className="text-xs text-slate-500">Status: {exportLink.statusLabel}</p>
                            </div>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => {
                              void confirmDeparture(row);
                            }}
                            disabled={!canConfirmDepartures || !eligible || pendingDeparture}
                            className="mt-3 inline-flex w-full items-center justify-center rounded-xl bg-slate-950 px-3 py-2 text-xs font-semibold text-white disabled:bg-slate-400"
                          >
                            {pendingDeparture ? "Updating..." : eligible ? "Confirm Departure" : (reservationLabel ?? "Not eligible")}
                          </button>

                          <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-2">
                            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-600">Driver Instruction</p>
                            {!assignment || !assignment.driver_id ? (
                              <p className="mt-2 text-xs text-amber-700">No assigned driver for this trailer.</p>
                            ) : (
                              <>
                                <p className="mt-2 text-xs text-cyan-700">Driver: {assignment.driver_display_name ?? assignment.driver_id}</p>
                                <textarea
                                  value={instructionByBookingId[assignment.id] ?? ""}
                                  onChange={(event) => {
                                    const { value } = event.target;
                                    setInstructionByBookingId((current) => ({ ...current, [assignment.id]: value }));
                                  }}
                                  maxLength={180}
                                  placeholder="Send message / instruction"
                                  className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                                />
                                <div className="mt-2 flex flex-wrap gap-1.5">
                                  {DRIVER_INSTRUCTION_PRESETS.map((preset) => (
                                    <button
                                      key={preset}
                                      type="button"
                                      onClick={() => applyInstructionPreset(assignment.id, preset)}
                                      className="rounded-lg border border-slate-300 bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-700"
                                    >
                                      {preset}
                                    </button>
                                  ))}
                                </div>
                                <div className="mt-2 flex gap-2">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      void sendInstruction(assignment, row);
                                    }}
                                    disabled={sendingInstructionBookingId === assignment.id}
                                    className="rounded-lg bg-cyan-700 px-2 py-1 text-xs font-semibold text-white disabled:bg-cyan-300"
                                  >
                                    {sendingInstructionBookingId === assignment.id ? "Sending..." : "Send"}
                                  </button>
                                </div>
                                {status ? (
                                  <div className="mt-2 space-y-1 text-[11px] text-slate-600">
                                    <p>
                                      Sent {formatDateTime(status.sentAt)} • {status.readAt ? `Read ${formatDateTime(status.readAt)}` : "Read pending"}
                                    </p>
                                    {status.latestResponse ? (
                                      <p className={status.latestResponse.isException ? "font-semibold text-rose-700" : "font-semibold text-emerald-700"}>
                                        Driver {toDriverResponseLabel(status.latestResponse.responseType)}
                                        {status.latestResponse.message ? ` - ${status.latestResponse.message}` : ""}
                                        {` • ${formatDateTime(status.latestResponse.createdAt)}`}
                                      </p>
                                    ) : null}
                                    {(status.timeline ?? []).length > 0 ? (
                                      <details>
                                        <summary className="cursor-pointer text-slate-500">Timeline</summary>
                                        <div className="mt-1 space-y-1">
                                          {(status.timeline ?? []).slice(-5).map((entry) => (
                                            <p key={entry.id} className={entry.isException ? "text-rose-700" : "text-slate-600"}>
                                              {formatDateTime(entry.createdAt)} {entry.actorLabel}: {entry.text}
                                            </p>
                                          ))}
                                        </div>
                                      </details>
                                    ) : null}
                                  </div>
                                ) : null}
                              </>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </Card>
              </section>
            ) : null}

            {activeTab === "exports" ? (
              <section className="space-y-3">
                <Card title="Export Operations Mobile Access" subtitle="Execute next valid action with existing export lifecycle logic.">
                  <div className="mb-2 flex items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2">
                    <Search className="h-4 w-4 text-slate-500" />
                    <input
                      value={exportsFilter}
                      onChange={(event) => setExportsFilter(event.target.value)}
                      placeholder="Trailer, customer, status"
                      className="w-full bg-transparent text-sm outline-none"
                    />
                  </div>

                  {!canViewExports ? <p className="text-sm text-rose-700">Your role cannot access export operations.</p> : null}

                  <div className="space-y-2">
                    {exportRows.length === 0 ? <p className="text-sm text-slate-500">No export allocations found.</p> : null}
                    {exportRows.map((row) => {
                      const nextAction = hasAssignedTrailer(row) ? getAdvanceStatusActionLabel(row.status) : null;
                      const pending = hasAction("EXPORT_ADVANCE", row.id);

                      return (
                        <article key={row.id} className="rounded-2xl border border-slate-200 bg-white p-3">
                          <p className="text-lg font-semibold text-slate-900">{getExportAllocationTrailerLabel(row)}</p>
                          <p className="text-xs text-slate-600">{row.customer ?? "-"}</p>
                          {!hasAssignedTrailer(row) ? (
                            <p className="mt-1 text-xs text-amber-700">{ASSIGN_TRAILER_BEFORE_OPERATION_MESSAGE}</p>
                          ) : null}
                          <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                            <InfoPill label="Status" value={getExportAllocationStatusLabel(row.status)} />
                            <InfoPill label="Priority" value={row.priority ?? "normal"} />
                          </div>
                          <div className="mt-3 grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() => void advanceExport(row)}
                              disabled={!nextAction || pending}
                              className="rounded-xl bg-cyan-600 px-3 py-2 text-xs font-semibold text-white disabled:bg-cyan-300"
                            >
                              {pending ? "Updating..." : nextAction ?? "No action"}
                            </button>
                            <Link
                              href={`/dashboard/export-operations/${row.id}`}
                              className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
                            >
                              Open Details
                            </Link>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </Card>
              </section>
            ) : null}
          </div>

          <div className="mobile-safe-nav fixed z-20 mx-auto max-w-lg rounded-[1.35rem] border border-slate-200/80 bg-white/95 px-2 py-2 shadow-[0_12px_40px_rgba(15,23,42,0.16)] backdrop-blur">
            <div className="grid grid-cols-5 gap-1">
              {tabConfig.map((tab) => {
                const isActive = tab.key === activeTab;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => handleTabChange(tab.key)}
                    className={`flex flex-col items-center gap-1 rounded-2xl px-2 py-2 text-[11px] font-semibold transition ${isActive ? "bg-slate-950 text-white" : "text-slate-500"}`}
                  >
                    {tab.icon}
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          <MobileInspectionPanel
            open={inspectionPanelOpen && Boolean(selectedInspectionTrailer)}
            trailer={selectedInspectionTrailer}
            progress={selectedInspectionProgress}
            activityRows={inspectionActivityRows}
            activityLoading={inspectionActivityLoading}
            isOnline={typeof window === "undefined" ? true : window.navigator.onLine}
            isSubmitting={inspectionPanelSubmitting}
            onClose={() => setInspectionPanelOpen(false)}
            onProgressChange={updateInspectionProgress}
            onStartInspection={() => {
              void handleStartInspection();
            }}
            onSaveProgress={() => {
              void handleSaveInspectionProgress();
            }}
            onCompleteInspection={() => {
              void handleCompleteInspection();
            }}
            onUploadPhoto={handleUploadInspectionPhoto}
          />
        </main>
      ) : null}

      {isSupervisorMobileRole ? (
        <section className="hidden min-h-[60vh] items-center justify-center md:flex">
          <div className="rounded-3xl border border-slate-200 bg-white p-8 shadow-sm">
            <p className="text-sm font-semibold text-slate-900">Master Mobile is optimized for phone screens.</p>
            <p className="mt-2 text-sm text-slate-600">Open this page in a mobile viewport to use the quay workflow.</p>
          </div>
        </section>
      ) : null}
    </PermissionGuard>
  );
}

type CardProps = {
  title: string;
  subtitle?: string;
  children: ReactNode;
};

function Card({ title, subtitle, children }: CardProps) {
  return (
    <section className="rounded-[1.6rem] border border-white/75 bg-white/95 p-4 shadow-[0_16px_42px_rgba(15,23,42,0.08)] backdrop-blur">
      <div className="mb-3">
        <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-cyan-700">{title}</p>
        {subtitle ? <p className="mt-1 text-sm text-slate-600">{subtitle}</p> : null}
      </div>
      {children}
    </section>
  );
}

type MiniStatProps = {
  label: string;
  value: number;
  tone?: "default" | "warn" | "danger";
  icon?: ReactNode;
};

function MiniStat({ label, value, tone = "default", icon }: MiniStatProps) {
  const toneClass = tone === "danger" ? "border-rose-200 bg-rose-50 text-rose-800" : tone === "warn" ? "border-amber-200 bg-amber-50 text-amber-800" : "border-slate-200 bg-slate-50 text-slate-800";

  return (
    <article className={`rounded-xl border px-3 py-2 ${toneClass}`}>
      <p className="text-[10px] font-semibold uppercase tracking-[0.14em]">{label}</p>
      <p className="mt-1 flex items-center gap-1 text-lg font-semibold">
        {icon}
        {value}
      </p>
    </article>
  );
}

type NavBlockProps = {
  icon: ReactNode;
  label: string;
  onPress: () => void;
};

function NavBlock({ icon, label, onPress }: NavBlockProps) {
  return (
    <button
      type="button"
      onClick={onPress}
      className="rounded-2xl border border-cyan-200 bg-cyan-50 px-3 py-3 text-left text-sm font-semibold text-cyan-900"
    >
      <span className="mb-2 inline-flex h-8 w-8 items-center justify-center rounded-full bg-white text-cyan-700">
        {icon}
      </span>
      <p>{label}</p>
    </button>
  );
}

type CountChipProps = {
  label: string;
  value: number;
};

function CountChip({ label, value }: CountChipProps) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 px-1.5 py-1 text-[10px]">
      <p className="font-semibold uppercase tracking-[0.08em] text-slate-500">{label}</p>
      <p className="mt-0.5 text-sm font-semibold text-slate-900">{value}</p>
    </div>
  );
}

type QuickFilterChipProps = {
  label: string;
  active: boolean;
  onPress: () => void;
};

function QuickFilterChip({ label, active, onPress }: QuickFilterChipProps) {
  return (
    <button
      type="button"
      onClick={onPress}
      className={`rounded-full border px-3 py-1.5 text-[11px] font-semibold ${active ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-700"}`}
    >
      {label}
    </button>
  );
}

type BadgeProps = {
  tone: "info" | "warn" | "danger" | "ok";
  text: string;
};

function Badge({ tone, text }: BadgeProps) {
  const className = tone === "danger"
    ? "border-rose-200 bg-rose-50 text-rose-700"
    : tone === "warn"
      ? "border-amber-200 bg-amber-50 text-amber-700"
      : tone === "ok"
        ? "border-emerald-200 bg-emerald-50 text-emerald-700"
        : "border-cyan-200 bg-cyan-50 text-cyan-700";

  return <span className={`rounded-full border px-2 py-1 text-[10px] font-semibold ${className}`}>{text}</span>;
}

type InfoPillProps = {
  label: string;
  value: string;
};

function InfoPill({ label, value }: InfoPillProps) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 px-2 py-1.5">
      <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">{label}</p>
      <p className="mt-0.5 text-xs font-medium text-slate-800">{value || "-"}</p>
    </div>
  );
}