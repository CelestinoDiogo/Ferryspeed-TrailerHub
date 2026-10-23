"use client";

import Link from "next/link";
import { useParams, usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { SuccessToast } from "@/components/common/success-toast";
import { DAMAGE_EMAIL_NOTICE_PARAM, readDamageEmailNotice } from "@/lib/reports/damage-email-status";
import { TrailerHistoryDrawer } from "@/components/trailers/trailer-history-drawer";
import { PrintButton } from "@/components/print/print-button";
import { PrintFilters } from "@/components/print/print-filters";
import { PrintFooter } from "@/components/print/print-footer";
import { PrintHeader } from "@/components/print/print-header";
import { PrintReportLayout } from "@/components/print/print-report-layout";
import { PrintSummary } from "@/components/print/print-summary";
import { PrintTable } from "@/components/print/print-table";
import { ConfirmReceptionModal } from "../components/confirm-reception-modal";
import { BulkConfirmReceptionModal, type BulkReceptionFormState } from "../components/bulk-confirm-reception-modal";
import { VesselArrivalTrailerActions } from "../components/vessel-arrival-trailer-actions";
import { VesselOperationalNotesEditor } from "../components/vessel-operational-notes-editor";
import {
  confirmVesselTrailersReceptionSequentially,
  loadAvailableCompoundPositionCount,
  useVesselReception,
} from "../hooks/use-vessel-reception";
import { markVesselTrailerDischarged } from "@/lib/operations/mark-vessel-trailer-discharged";
import { loadVesselArrivalsReportData } from "@/lib/reports/report-data";
import { supabase } from "@/lib/supabase";
import {
  saveVesselOperationNotes,
  VESSEL_DISCHARGE_NOTES_HELPER,
} from "@/lib/vessel-operational-notes";
import {
  canBulkConfirmVesselTrailerReception,
  canConfirmVesselTrailerReception,
  canStartVesselTrailerInspection,
  formatVesselDateTime,
  getVesselArrivalWorkflowLabel,
  getVesselArrivalWorkflowState,
  getVesselInspectionProgressLabel,
  getVesselInspectionProgressState,
  getVesselOperationalQueueLabel,
  getVesselOperationalQueueStage,
  getVesselPriorityClass,
  getVesselPriorityLabel,
  getVesselTrailerDischargedAt,
  getVesselTrailerStatusClass,
  getVesselTrailerStatusLabel,
  isVesselTrailerInspectionComplete,
  matchesVesselOperationalListFilter,
  sortVesselOperationTrailersForArrivals,
  type VesselOperationRecord,
  type VesselOperationTrailerRecord,
} from "@/lib/vessel-operations";
import { BULK_RECEPTION_FULL_LOAD_REASON, isPlannedFullLoadForCustomer } from "@/lib/vessel-planning-full-load";

type StatusFilter = "all" | "expected" | "arrived" | "inspection_pending" | "inspected" | "received" | "cancelled";
type DateFilter = "all" | "today" | "tomorrow" | "custom";

type ArrivalKpi = {
  expected: number;
  arrived: number;
  inspectionPending: number;
  inspected: number;
  received: number;
  cancelled: number;
};

const statusFilters: Array<{ key: StatusFilter; label: string }> = [
  { key: "all", label: "All" },
  { key: "expected", label: "Pending" },
  { key: "arrived", label: "Reception" },
  { key: "inspection_pending", label: "Inspection Pending" },
  { key: "inspected", label: "Inspected" },
  { key: "received", label: "Received" },
  { key: "cancelled", label: "Cancelled" },
];

const parseStatusFilter = (value: string | null): StatusFilter =>
  statusFilters.some((filter) => filter.key === value) ? (value as StatusFilter) : "all";

const parseDateFilter = (value: string | null): DateFilter =>
  value === "today" || value === "tomorrow" || value === "custom" ? value : "all";

const parsePriorityFilter = (value: string | null): "all" | "priority" | "normal" =>
  value === "priority" || value === "normal" ? value : "all";

const getDateKey = (value?: string | null) => {
  if (!value) return null;

  try {
    return new Date(value).toISOString().split("T")[0] ?? null;
  } catch {
    return null;
  }
};

const buildReturnTo = (pathname: string, searchParams: URLSearchParams, fallback: string) => {
  const query = searchParams.toString();
  const candidate = query ? `${pathname}?${query}` : pathname;
  return candidate.startsWith("/") && !candidate.startsWith("//") ? candidate : fallback;
};

const buildArrivalListSearchParams = (input: {
  statusFilter: StatusFilter;
  dateFilter: DateFilter;
  customDate: string;
  priorityFilter: "all" | "priority" | "normal";
  searchText: string;
}) => {
  const params = new URLSearchParams();
  if (input.statusFilter !== "all") params.set("status", input.statusFilter);
  if (input.dateFilter !== "all") params.set("date", input.dateFilter);
  if (input.dateFilter === "custom" && input.customDate) params.set("customDate", input.customDate);
  if (input.priorityFilter !== "all") params.set("priority", input.priorityFilter);
  if (input.searchText.trim()) params.set("q", input.searchText.trim());
  return params;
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

  return metadataName || user.email || "TrailerHub User";
};

const buildArrivalKpis = (trailers: VesselOperationTrailerRecord[]): ArrivalKpi => {
  const kpis: ArrivalKpi = {
    expected: 0,
    arrived: 0,
    inspectionPending: 0,
    inspected: 0,
    received: 0,
    cancelled: 0,
  };

  for (const trailer of trailers) {
    const queueStage = getVesselOperationalQueueStage(trailer);

    if (queueStage === "pending_discharge") {
      kpis.expected += 1;
    } else if (queueStage === "reception_pending") {
      kpis.arrived += 1;
    } else if (queueStage === "inspection_pending") {
      kpis.inspectionPending += 1;
    } else if (queueStage === "inspection_complete") {
      kpis.inspected += 1;
      kpis.received += 1;
    } else if (queueStage === "terminal") {
      kpis.cancelled += 1;
    }
  }

  return kpis;
};

const getPrintedDateTime = () =>
  new Date().toLocaleString("en-GB", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

function VesselArrivalsPageContent() {
  const params = useParams();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const operationId = typeof params?.id === "string" ? params.id : "";

  const [operation, setOperation] = useState<VesselOperationRecord | null>(null);
  const [trailers, setTrailers] = useState<VesselOperationTrailerRecord[]>([]);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(() => parseStatusFilter(searchParams.get("status")));
  const [dateFilter, setDateFilter] = useState<DateFilter>(() => parseDateFilter(searchParams.get("date")));
  const [customDate, setCustomDate] = useState(() => searchParams.get("customDate") ?? "");
  const [searchText, setSearchText] = useState(() => searchParams.get("q") ?? "");
  const [priorityFilter, setPriorityFilter] = useState<"all" | "priority" | "normal">(() => parsePriorityFilter(searchParams.get("priority")));
  const [actioningTrailerId, setActioningTrailerId] = useState<string | null>(null);
  const [historyTrailer, setHistoryTrailer] = useState<{ trailerId: string | null; trailerNumber: string | null } | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [dismissedEmailNotice, setDismissedEmailNotice] = useState(false);
  const navigatedEmailWarning = dismissedEmailNotice ? null : readDamageEmailNotice(searchParams.get(DAMAGE_EMAIL_NOTICE_PARAM));
  const [isSavingOperationalNotes, setIsSavingOperationalNotes] = useState(false);
  const [selectedReceptionIds, setSelectedReceptionIds] = useState<string[]>([]);
  const [isBulkModalOpen, setIsBulkModalOpen] = useState(false);
  const [isBulkSubmitting, setIsBulkSubmitting] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkResult, setBulkResult] = useState<{
    selectedCount: number;
    succeededCount: number;
    failed: Array<{ trailerId: string; trailerNumber: string | null; message: string }>;
  } | null>(null);
  const [bulkForm, setBulkForm] = useState<BulkReceptionFormState>({
    destination: "compound",
    loadStatus: "",
  });

  const loadArrivals = useCallback(async () => {
    if (!operationId) {
      setError("Invalid vessel operation reference.");
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const result = await loadVesselArrivalsReportData(supabase, operationId);
      setOperation(result.operation as VesselOperationRecord);
      setTrailers(sortVesselOperationTrailersForArrivals((result.trailers ?? []) as VesselOperationTrailerRecord[]));
    } catch (loadErr) {
      console.error("Unable to load arrivals:", loadErr);
      setError("Unable to load arrivals.");
    } finally {
      setIsLoading(false);
    }
  }, [operationId]);

  const reception = useVesselReception({
    operation,
    onSuccess: async (message) => {
      setError(null);
      setSuccess(message);
      await loadArrivals();
    },
  });

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      void loadArrivals();
    }, 0);

    return () => window.clearTimeout(timeoutId);
  }, [loadArrivals]);

  useEffect(() => {
    if (!success) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      setSuccess(null);
    }, 2600);

    return () => window.clearTimeout(timeoutId);
  }, [success]);

  const summary = useMemo(() => buildArrivalKpis(trailers), [trailers]);
  const printedAt = getPrintedDateTime();
  const returnTo = useMemo(
    () =>
      buildReturnTo(
        pathname,
        buildArrivalListSearchParams({
          statusFilter,
          dateFilter,
          customDate,
          priorityFilter,
          searchText,
        }),
        `/dashboard/vessel-operations/${operationId}/arrivals`,
      ),
    [customDate, dateFilter, operationId, pathname, priorityFilter, searchText, statusFilter],
  );

  const visibleTrailers = useMemo(() => {
    const todayKey = getDateKey(new Date().toISOString());
    const tomorrowDate = new Date();
    tomorrowDate.setDate(tomorrowDate.getDate() + 1);
    const tomorrowKey = getDateKey(tomorrowDate.toISOString());
    const search = searchText.trim().toLowerCase();

    return trailers.filter((item) => {
      const searchHaystack = [
        item.trailer_number,
        item.booking_reference,
        item.customer,
        item.planning_notes,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      if (!matchesVesselOperationalListFilter(item, statusFilter, { allMode: "arrival_work" })) {
        return false;
      }

      if (priorityFilter !== "all" && (item.priority_level ?? "normal") !== priorityFilter) {
        return false;
      }

      if (search && !searchHaystack.includes(search)) {
        return false;
      }

      const comparisonDate = getDateKey(item.arrival_confirmed_at ?? item.arrived_at ?? operation?.expected_arrival_at ?? null);

      if (dateFilter === "today" && comparisonDate !== todayKey) {
        return false;
      }

      if (dateFilter === "tomorrow" && comparisonDate !== tomorrowKey) {
        return false;
      }

      if (dateFilter === "custom" && customDate && comparisonDate !== customDate) {
        return false;
      }

      return true;
    });
  }, [customDate, dateFilter, operation?.expected_arrival_at, priorityFilter, searchText, statusFilter, trailers]);

  const eligibleReceptionTrailers = useMemo(
    () => trailers.filter((trailer) => canBulkConfirmVesselTrailerReception(trailer, operation)),
    [operation, trailers],
  );
  const visibleEligibleReceptionTrailers = useMemo(
    () => visibleTrailers.filter((trailer) => canBulkConfirmVesselTrailerReception(trailer, operation)),
    [operation, visibleTrailers],
  );
  const selectedReceptionTrailers = useMemo(
    () => eligibleReceptionTrailers.filter((trailer) => selectedReceptionIds.includes(trailer.id)),
    [eligibleReceptionTrailers, selectedReceptionIds],
  );

  const toggleReceptionSelection = useCallback((trailer: VesselOperationTrailerRecord) => {
    if (!canBulkConfirmVesselTrailerReception(trailer, operation)) {
      return;
    }

    setSelectedReceptionIds((current) =>
      current.includes(trailer.id) ? current.filter((id) => id !== trailer.id) : [...current, trailer.id],
    );
  }, [operation]);

  const selectAllEligibleReception = useCallback(() => {
    setSelectedReceptionIds(visibleEligibleReceptionTrailers.map((trailer) => trailer.id));
  }, [visibleEligibleReceptionTrailers]);

  const clearReceptionSelection = useCallback(() => {
    setSelectedReceptionIds([]);
  }, []);

  const handleBulkReception = useCallback(async () => {
    if (!operation || selectedReceptionTrailers.length === 0) {
      return;
    }

    if (!bulkForm.loadStatus) {
      setBulkError("Choose Loaded or Empty before completing reception.");
      return;
    }

    setIsBulkSubmitting(true);
    setBulkError(null);

    try {
      if (bulkForm.destination === "compound") {
        const available = await loadAvailableCompoundPositionCount();
        if (available < selectedReceptionTrailers.length) {
          setBulkError(
            `Cannot receive ${selectedReceptionTrailers.length} trailers into Compound: only ${available} positions are available. Use Waiting Compound or reduce the selection.`,
          );
          return;
        }
      }

      const result = await confirmVesselTrailersReceptionSequentially({
        trailers: selectedReceptionTrailers,
        operation,
        destination: bulkForm.destination,
        loadStatus: bulkForm.loadStatus,
      });

      await loadArrivals();
      setIsBulkModalOpen(false);
      setBulkResult({
        selectedCount: result.selectedCount,
        succeededCount: result.succeeded.length,
        failed: result.failed,
      });

      if (result.failed.length === 0) {
        setSelectedReceptionIds([]);
        setSuccess(`Bulk Reception: ${result.succeeded.length} received successfully.`);
      } else {
        setSelectedReceptionIds(result.failed.map((item) => item.trailerId));
      }
    } catch (bulkErr) {
      setBulkError(bulkErr instanceof Error ? bulkErr.message : "Unable to confirm bulk reception.");
    } finally {
      setIsBulkSubmitting(false);
    }
  }, [bulkForm.destination, bulkForm.loadStatus, loadArrivals, operation, selectedReceptionTrailers]);

  const handleMarkArrived = useCallback(
    async (trailer: VesselOperationTrailerRecord) => {
      if (!operation) {
        return;
      }

      if ((operation.list_status ?? "draft") !== "confirmed") {
        setError("List must be confirmed before arrivals.");
        return;
      }

      if (trailer.arrival_status === "arrived") {
        setError("Arrival already confirmed.");
        return;
      }

      if (trailer.arrival_status !== "available_for_arrival" && trailer.arrival_status !== "expected") {
        setError("Trailer is not available for arrival.");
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
          setError("Arrival already confirmed.");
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
                    arrival_status: "arrived",
                    status: "arrived",
                    discharged_at: dischargedAt,
                    arrival_confirmed_at: item.arrival_confirmed_at ?? dischargedAt,
                    arrived_at: item.arrived_at ?? dischargedAt,
                    arrival_confirmed_by: operatorName,
                    updated_at: nowIso,
                  }
                : item,
            ),
          ),
        );
        await loadArrivals();
      } catch (confirmErr) {
        console.error("Unable to confirm arrival:", confirmErr);
        setError("Unable to confirm arrival.");
      } finally {
        setActioningTrailerId(null);
      }
    },
    [loadArrivals, operation],
  );

  const handleUndoArrived = useCallback(
    async (trailer: VesselOperationTrailerRecord) => {
      if (!operation) {
        return;
      }

      if ((operation.list_status ?? "draft") !== "confirmed") {
        setError("List must be confirmed before editing arrival statuses.");
        return;
      }

      const canUndo = trailer.arrival_status === "arrived" && !trailer.arrival_record_id && !trailer.inspection_started_at && !trailer.inspection_completed_at;
      if (!canUndo) {
        setError("Arrival undo is only available before inspection and before reception.");
        return;
      }

      const confirmed = window.confirm(`Undo Arrived for ${trailer.trailer_number ?? "this trailer"}?`);
      if (!confirmed) {
        return;
      }

      setActioningTrailerId(trailer.id);
      setError(null);
      setSuccess(null);

      try {
        const nowIso = new Date().toISOString();
        const operatorName = await resolveOperatorName();

        const { data: revertedTrailer, error: updateError } = await supabase
          .from("vessel_operation_trailers")
          .update({
            status: "expected",
            arrival_status: "available_for_arrival",
            arrived_at: null,
            discharged_at: null,
            arrival_confirmed_at: null,
            arrival_confirmed_by: null,
            inspection_started_at: null,
            inspection_completed_at: null,
            updated_at: nowIso,
          })
          .eq("id", trailer.id)
          .eq("arrival_status", "arrived")
          .is("arrival_record_id", null)
          .is("inspection_started_at", null)
          .is("inspection_completed_at", null)
          .select("id")
          .maybeSingle();

        if (updateError) {
          throw updateError;
        }

        if (!revertedTrailer) {
          setError("Arrival undo is no longer available for this trailer.");
          return;
        }

        const { error: eventError } = await supabase.from("trailer_events").insert({
          trailer_id: null,
          trailer_number: trailer.trailer_number ?? null,
          event_type: "vessel_arrival_undo",
          event_description: "Arrival status reverted to expected queue.",
          old_value: {
            vessel_trailer_id: trailer.id,
            arrival_status: "arrived",
          },
          new_value: {
            vessel_trailer_id: trailer.id,
            arrival_status: "available_for_arrival",
            reverted_by: operatorName,
          },
        });

        if (eventError) {
          console.error("Unable to save arrival undo event:", eventError);
        }

        setSuccess(`Arrival reverted for ${trailer.trailer_number ?? "trailer"}.`);
        await loadArrivals();
      } catch (undoErr) {
        console.error("Unable to undo arrival:", undoErr);
        setError("Unable to undo arrival.");
      } finally {
        setActioningTrailerId(null);
      }
    },
    [loadArrivals, operation],
  );

  const handleSaveOperationalNotes = useCallback(
    async (notes: string) => {
      if (!operation || isSavingOperationalNotes) {
        return;
      }

      setIsSavingOperationalNotes(true);
      setError(null);
      setSuccess(null);

      try {
        const savedNotes = await saveVesselOperationNotes(supabase, operation.id, notes);
        setOperation((current) => (current ? { ...current, notes: savedNotes } : current));
        setSuccess("Operational notes saved.");
      } catch (saveErr) {
        console.error("Unable to save operational notes:", saveErr);
        setError("Unable to save operational notes.");
      } finally {
        setIsSavingOperationalNotes(false);
      }
    },
    [isSavingOperationalNotes, operation],
  );

  if (isLoading) {
    return (
      <main className="min-h-screen bg-[radial-gradient(circle_at_top_left,_rgba(34,211,238,0.16),_transparent_32%),linear-gradient(135deg,_#020617_0%,_#0f172a_55%,_#111827_100%)] px-4 py-6 text-slate-100 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-7xl rounded-3xl border border-white/10 bg-slate-900/70 p-6 text-sm text-slate-400">Loading vessel arrivals...</div>
      </main>
    );
  }

  if (!operation) {
    return (
      <main className="min-h-screen bg-[radial-gradient(circle_at_top_left,_rgba(34,211,238,0.16),_transparent_32%),linear-gradient(135deg,_#020617_0%,_#0f172a_55%,_#111827_100%)] px-4 py-6 text-slate-100 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-7xl rounded-3xl border border-rose-500/30 bg-rose-500/10 p-6 text-sm text-rose-200">{error ?? "Vessel operation not found."}</div>
      </main>
    );
  }

  const isListConfirmed = (operation.list_status ?? "draft") === "confirmed";

  if (!isListConfirmed) {
    return (
      <main className="min-h-screen bg-[radial-gradient(circle_at_top_left,_rgba(34,211,238,0.16),_transparent_32%),linear-gradient(135deg,_#020617_0%,_#0f172a_55%,_#111827_100%)] px-4 py-6 text-slate-100 sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-4xl flex-col gap-4">
          <div className="rounded-3xl border border-amber-500/30 bg-amber-500/10 p-6 text-amber-100">
            <p className="text-sm font-semibold uppercase tracking-[0.25em]">Workflow Gate</p>
            <p className="mt-2 text-sm">Discharge is locked until the vessel list is confirmed.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href={`/dashboard/vessel-operations/${operation.id}`} className="rounded-2xl border border-white/10 bg-slate-800 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700">Back to Operation</Link>
            <Link href={`/dashboard/vessel-operations/${operation.id}/planning`} className="rounded-2xl bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-400">Go to Planning</Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_top_left,_rgba(34,211,238,0.16),_transparent_32%),linear-gradient(135deg,_#020617_0%,_#0f172a_55%,_#111827_100%)] px-4 py-6 text-slate-100 sm:px-6 lg:px-8">
      <div className="mx-auto flex max-w-7xl flex-col gap-6">
        <header className="rounded-3xl border border-white/10 bg-slate-900/70 p-5 shadow-2xl shadow-black/20 backdrop-blur sm:p-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.3em] text-cyan-400">Ferryspeed TrailerHub</p>
              <h1 className="mt-2 text-2xl font-semibold sm:text-3xl">Arrivals</h1>
              <p className="mt-2 text-sm text-slate-300 sm:text-base">
                {operation.vessel_name ?? "Unnamed vessel"} - Expected {formatVesselDateTime(operation.expected_arrival_at)}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <PrintButton label="Print / Export" disabled={isLoading || visibleTrailers.length === 0} />
              <Link href={`/dashboard/vessel-operations/${operation.id}/summary`} className="rounded-2xl border border-cyan-400/30 bg-cyan-500/15 px-4 py-2 text-sm font-semibold text-cyan-100 hover:bg-cyan-500/25">Temperature Report</Link>
              <Link href={`/dashboard/vessel-operations/${operation.id}/trailer-checks`} className="rounded-2xl border border-cyan-400/30 bg-cyan-500/15 px-4 py-2 text-sm font-semibold text-cyan-100 hover:bg-cyan-500/25">Trailer Checks Report</Link>
              <Link href={`/dashboard/vessel-operations/${operation.id}`} className="rounded-2xl border border-white/10 bg-slate-800 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700">Operation</Link>
            </div>
          </div>
        </header>

        {visibleTrailers.length > 0 ? (
          <PrintReportLayout orientation="landscape">
            <PrintHeader title="Vessel Arrivals" printedAt={printedAt} totalRecords={visibleTrailers.length}>
              <PrintFilters
                items={[
                  { label: "Vessel", value: operation.vessel_name ?? "Unnamed vessel" },
                  { label: "Voyage", value: operation.sailing_reference ?? "-" },
                  { label: "Status", value: statusFilters.find((candidate) => candidate.key === statusFilter)?.label ?? "All" },
                  { label: "Date Filter", value: dateFilter === "custom" ? (customDate || "Custom") : dateFilter },
                  { label: "Priority", value: priorityFilter },
                  { label: "Search", value: searchText.trim() || "Current filtered trailers" },
                ]}
              />
            </PrintHeader>

            <PrintSummary
              items={[
                { label: "Expected", value: summary.expected },
                { label: "Arrived", value: summary.arrived },
                { label: "Inspection Pending", value: summary.inspectionPending },
                { label: "Inspected", value: summary.inspected },
                { label: "Received", value: summary.received },
              ]}
            />

            <PrintTable
              rows={visibleTrailers}
              columns={[
                { key: "trailer_number", header: "Trailer", render: (trailer) => trailer.trailer_number ?? "-" },
                { key: "customer", header: "Customer", render: (trailer) => trailer.customer ?? "-" },
                { key: "booking_reference", header: "Booking", render: (trailer) => trailer.booking_reference ?? "-" },
                { key: "priority_level", header: "Priority", render: (trailer) => getVesselPriorityLabel(trailer.priority_level) },
                { key: "arrival", header: "Arrival", render: (trailer) => getVesselArrivalWorkflowLabel(getVesselArrivalWorkflowState(trailer)) },
                { key: "inspection", header: "Inspection", render: (trailer) => getVesselInspectionProgressLabel(getVesselInspectionProgressState(trailer)) },
                { key: "position", header: "Position", render: (trailer) => trailer.assigned_position ?? "-" },
                { key: "discharged_at", header: "Discharged At", render: (trailer) => formatVesselDateTime(getVesselTrailerDischargedAt(trailer)) },
              ]}
            />

            <PrintFooter />
          </PrintReportLayout>
        ) : null}

        {error ? <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</div> : null}
        {navigatedEmailWarning ? (
          <div role="status" className="flex items-start justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
            <p>{navigatedEmailWarning}</p>
            <button type="button" onClick={() => setDismissedEmailNotice(true)} className="rounded-lg border border-amber-200/40 px-2 py-1 text-xs font-semibold text-amber-50">
              Close
            </button>
          </div>
        ) : null}
        {success ? <SuccessToast message={success} onClose={() => setSuccess(null)} /> : null}
        {bulkResult ? (
          <div className="rounded-3xl border border-white/10 bg-slate-900/70 p-4 text-sm text-slate-100">
            <p className="font-semibold text-white">Bulk Reception</p>
            <p className="mt-1">{bulkResult.selectedCount} selected</p>
            <p className="mt-1">{bulkResult.succeededCount} received successfully</p>
            <p className="mt-1">{bulkResult.failed.length} failed</p>
            {bulkResult.failed.length > 0 ? (
              <ul className="mt-2 space-y-1 text-rose-200">
                {bulkResult.failed.map((item) => (
                  <li key={item.trailerId}>{item.trailerNumber ?? "Trailer"} — {item.message}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}

        <section className="rounded-3xl border border-white/10 bg-slate-900/70 p-4 shadow-lg shadow-black/20 backdrop-blur sm:p-5">
          <VesselOperationalNotesEditor
            notes={operation.notes}
            helperText={VESSEL_DISCHARGE_NOTES_HELPER}
            saveLabel="Save Notes"
            textareaId="vessel-discharge-operational-notes"
            isSaving={isSavingOperationalNotes}
            onSave={handleSaveOperationalNotes}
          />
        </section>

        <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
          <div className="rounded-2xl border border-white/10 bg-slate-900/70 p-4"><p className="text-xs uppercase tracking-[0.2em] text-slate-500">Expected</p><p className="mt-2 text-lg font-semibold text-white">{summary.expected}</p></div>
          <div className="rounded-2xl border border-white/10 bg-slate-900/70 p-4"><p className="text-xs uppercase tracking-[0.2em] text-slate-500">Arrived</p><p className="mt-2 text-lg font-semibold text-amber-200">{summary.arrived}</p></div>
          <div className="rounded-2xl border border-white/10 bg-slate-900/70 p-4"><p className="text-xs uppercase tracking-[0.2em] text-slate-500">Inspection Pending</p><p className="mt-2 text-lg font-semibold text-cyan-200">{summary.inspectionPending}</p></div>
          <div className="rounded-2xl border border-white/10 bg-slate-900/70 p-4"><p className="text-xs uppercase tracking-[0.2em] text-slate-500">Inspected</p><p className="mt-2 text-lg font-semibold text-emerald-200">{summary.inspected}</p></div>
          <div className="rounded-2xl border border-white/10 bg-slate-900/70 p-4"><p className="text-xs uppercase tracking-[0.2em] text-slate-500">Received</p><p className="mt-2 text-lg font-semibold text-emerald-200">{summary.received}</p></div>
          <div className="rounded-2xl border border-white/10 bg-slate-900/70 p-4"><p className="text-xs uppercase tracking-[0.2em] text-slate-500">Cancelled</p><p className="mt-2 text-lg font-semibold text-rose-200">{summary.cancelled}</p></div>
        </section>

        <section className="rounded-3xl border border-white/10 bg-slate-900/70 p-4 shadow-lg shadow-black/20 backdrop-blur sm:p-5">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <label className="text-xs uppercase tracking-[0.2em] text-slate-500">
              Vessel
              <input value={operation.vessel_name ?? "Unnamed vessel"} disabled className="mt-2 w-full rounded-2xl border border-white/10 bg-slate-950/80 px-3 py-2 text-sm text-slate-300" />
            </label>

            <label className="text-xs uppercase tracking-[0.2em] text-slate-500">
              Date
              <div className="mt-2 grid grid-cols-2 gap-2">
                <select value={dateFilter} onChange={(event) => setDateFilter(event.target.value as DateFilter)} className="rounded-2xl border border-white/10 bg-slate-950/80 px-3 py-2 text-sm text-slate-100">
                  <option value="all">All</option>
                  <option value="today">Today</option>
                  <option value="tomorrow">Tomorrow</option>
                  <option value="custom">Custom</option>
                </select>
                <input type="date" value={customDate} onChange={(event) => setCustomDate(event.target.value)} disabled={dateFilter !== "custom"} className="rounded-2xl border border-white/10 bg-slate-950/80 px-3 py-2 text-sm text-slate-100 disabled:opacity-50" />
              </div>
            </label>

            <label className="text-xs uppercase tracking-[0.2em] text-slate-500">
              Status
              <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as StatusFilter)} className="mt-2 w-full rounded-2xl border border-white/10 bg-slate-950/80 px-3 py-2 text-sm text-slate-100">
                {statusFilters.map((filter) => (
                  <option key={filter.key} value={filter.key}>{filter.label}</option>
                ))}
              </select>
            </label>

            <label className="text-xs uppercase tracking-[0.2em] text-slate-500">
              Priority
              <select value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value as "all" | "priority" | "normal")} className="mt-2 w-full rounded-2xl border border-white/10 bg-slate-950/80 px-3 py-2 text-sm text-slate-100">
                <option value="all">All</option>
                <option value="priority">Priority</option>
                <option value="normal">Normal</option>
              </select>
            </label>

            <label className="text-xs uppercase tracking-[0.2em] text-slate-500">
              Trailer Search
              <input value={searchText} onChange={(event) => setSearchText(event.target.value)} placeholder="Trailer / Booking / Customer" className="mt-2 w-full rounded-2xl border border-white/10 bg-slate-950/80 px-3 py-2 text-sm text-slate-100" />
            </label>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            {statusFilters.map((filter) => (
              <button
                key={`chip-${filter.key}`}
                type="button"
                onClick={() => setStatusFilter(filter.key)}
                className={`rounded-2xl px-3 py-2 text-sm font-semibold transition ${
                  statusFilter === filter.key
                    ? "border border-cyan-400/40 bg-cyan-500/15 text-cyan-100"
                    : "border border-white/10 bg-slate-950/80 text-slate-300 hover:bg-slate-800"
                }`}
              >
                {filter.label}
              </button>
            ))}
          </div>
        </section>

        {visibleEligibleReceptionTrailers.length > 0 ? (
          <section className="rounded-3xl border border-white/10 bg-slate-900/70 p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
              <button type="button" onClick={selectAllEligibleReception} className="min-h-12 rounded-2xl border border-white/10 bg-slate-800 px-4 py-3 text-sm font-semibold text-white hover:bg-slate-700">
                Select All Eligible
              </button>
              <button type="button" onClick={clearReceptionSelection} className="min-h-12 rounded-2xl border border-white/10 bg-slate-800 px-4 py-3 text-sm font-semibold text-white hover:bg-slate-700">
                Clear Selection
              </button>
              {selectedReceptionTrailers.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setBulkError(null);
                    setIsBulkModalOpen(true);
                  }}
                  className="min-h-12 rounded-2xl bg-emerald-500 px-4 py-3 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
                >
                  Bulk Confirm Reception ({selectedReceptionTrailers.length})
                </button>
              ) : null}
            </div>
          </section>
        ) : null}

        {(operation.list_status ?? "draft") !== "confirmed" ? (
          <div className="rounded-3xl border border-amber-500/30 bg-amber-500/10 p-5 text-sm text-amber-100">
            Vessel list is not confirmed. Confirm the list on the Vessel Operation page before trailers appear as available.
          </div>
        ) : null}

        <section className="grid gap-4">
          {visibleTrailers.length === 0 ? (
            <div className="rounded-3xl border border-white/10 bg-slate-900/70 p-6 text-sm text-slate-300">No trailers match the current filter.</div>
          ) : (
            visibleTrailers.map((trailer) => {
              const queueStage = getVesselOperationalQueueStage(trailer);
              const workflowLabel = getVesselOperationalQueueLabel(queueStage);
              const inspectionState = getVesselInspectionProgressState(trailer);
              const inspectionLabel = queueStage === "inspection_complete" ? "Inspected" : queueStage === "inspection_pending" ? "Inspection Pending" : getVesselInspectionProgressLabel(inspectionState);
              const arrivalLabel = workflowLabel;
              const canMarkArrived = (operation.list_status ?? "draft") === "confirmed" && queueStage === "pending_discharge";
              const canUndo = queueStage === "reception_pending";
              const canConfirmReception = canConfirmVesselTrailerReception(trailer, operation);
              const canBulkSelect = canBulkConfirmVesselTrailerReception(trailer, operation);
              const plannedFullLoadNeedsIndividualReception = canConfirmReception && isPlannedFullLoadForCustomer(trailer);
              const canStartInspection = canStartVesselTrailerInspection(trailer);
              const canViewInspection = isVesselTrailerInspectionComplete(trailer);
              const inspectionHref = `/dashboard/vessel-operations/${operation.id}/boat-check/${trailer.id}?returnTo=${encodeURIComponent(returnTo)}`;

              return (
                <article key={trailer.id} className="rounded-3xl border border-white/10 bg-slate-900/70 p-4 shadow-lg shadow-black/20 backdrop-blur sm:p-5">
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        {canBulkSelect ? (
                          <label className="inline-flex min-h-11 items-center gap-2 rounded-2xl border border-white/10 bg-slate-950/70 px-3 py-2 text-sm text-slate-100">
                            <input
                              type="checkbox"
                              checked={selectedReceptionIds.includes(trailer.id)}
                              onChange={() => toggleReceptionSelection(trailer)}
                            />
                            Select
                          </label>
                        ) : null}
                        {plannedFullLoadNeedsIndividualReception ? (
                          <p className="text-sm text-amber-100">{BULK_RECEPTION_FULL_LOAD_REASON}</p>
                        ) : null}
                        <h2 className="text-2xl font-bold text-white">
                          {trailer.trailer_id ? (
                            <Link href={`/dashboard/trailers/${trailer.trailer_id}`} className="underline decoration-cyan-400/60 underline-offset-2 hover:text-cyan-200">
                              {trailer.trailer_number ?? "-"}
                            </Link>
                          ) : (
                            trailer.trailer_number ?? "-"
                          )}
                        </h2>
                        <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${getVesselPriorityClass(trailer.priority_level)}`}>{getVesselPriorityLabel(trailer.priority_level)}</span>
                        <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${getVesselTrailerStatusClass((trailer.arrival_status === "available_for_arrival" ? "available_for_arrival" : trailer.status) ?? "expected")}`}>
                          {arrivalLabel}
                        </span>
                      </div>

                      <p className="text-sm text-slate-300">Vessel: {operation.vessel_name ?? "Unnamed vessel"}</p>
                      <p className="text-sm text-slate-300">Voyage: {operation.sailing_reference ?? "-"}</p>
                      <p className="text-sm text-slate-300">ETA: {formatVesselDateTime(operation.expected_arrival_at)}</p>
                      <p className="text-sm text-slate-300">Current Arrival Status: {arrivalLabel}</p>
                      <p className="text-sm text-slate-300">Inspection Status: {inspectionLabel}</p>
                      {trailer.customer?.trim() ? <p className="text-sm text-slate-300">Customer: {trailer.customer}</p> : null}
                      {trailer.booking_reference?.trim() ? <p className="text-sm text-slate-300">Booking Reference: {trailer.booking_reference}</p> : null}
                      {trailer.planning_notes?.trim() ? <p className="text-sm text-slate-300">Notes: {trailer.planning_notes}</p> : null}
                      <p className="text-sm text-emerald-200">Discharged At: {formatVesselDateTime(getVesselTrailerDischargedAt(trailer))}</p>
                      <p className="text-sm text-slate-300">Raw Status: {getVesselTrailerStatusLabel((trailer.status ?? "expected") as VesselOperationTrailerRecord["status"])}</p>
                    </div>

                    <VesselArrivalTrailerActions
                      actioningTrailerId={actioningTrailerId}
                      assignedPosition={trailer.assigned_position}
                      canConfirmReception={canConfirmReception}
                      canMarkArrived={canMarkArrived}
                      canStartInspection={canStartInspection}
                      canUndoArrived={canUndo}
                      canViewInspection={canViewInspection}
                      inspectionHref={inspectionHref}
                      isReceived={Boolean(trailer.arrival_record_id)}
                      trailerId={trailer.id}
                      onConfirmReception={() => void reception.openReception(trailer)}
                      onMarkArrived={() => void handleMarkArrived(trailer)}
                      onOpenHistory={() => setHistoryTrailer({ trailerId: trailer.trailer_id ?? null, trailerNumber: trailer.trailer_number ?? null })}
                      onUndoArrived={() => void handleUndoArrived(trailer)}
                    />
                  </div>
                </article>
              );
            })
          )}
        </section>
      </div>

      <ConfirmReceptionModal
        error={reception.error}
        formState={reception.formState}
        isLoadingOptions={reception.isLoadingOptions}
        isOpen={reception.isOpen}
        isSubmitting={reception.isSubmitting}
        nextAvailablePosition={reception.nextAvailablePosition}
        onClose={reception.closeReception}
        onConfirm={reception.submitReception}
        onFieldChange={reception.updateField}
        trailer={reception.selectedTrailer}
      />

      <BulkConfirmReceptionModal
        error={bulkError}
        formState={bulkForm}
        isOpen={isBulkModalOpen}
        isSubmitting={isBulkSubmitting}
        selectedCount={selectedReceptionTrailers.length}
        onClose={() => {
          if (!isBulkSubmitting) {
            setIsBulkModalOpen(false);
            setBulkError(null);
          }
        }}
        onConfirm={handleBulkReception}
        onFieldChange={(field, value) => setBulkForm((current) => ({ ...current, [field]: value }))}
      />

      <TrailerHistoryDrawer
        isOpen={Boolean(historyTrailer)}
        trailerId={historyTrailer?.trailerId}
        trailerNumber={historyTrailer?.trailerNumber}
        onClose={() => setHistoryTrailer(null)}
      />
    </main>
  );
}

export default function VesselArrivalsPage() {
  return <VesselArrivalsPageContent />;
}
