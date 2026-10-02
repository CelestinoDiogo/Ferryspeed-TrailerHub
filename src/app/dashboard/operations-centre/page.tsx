"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { DRIVER_INSTRUCTION_PRESETS } from "@/lib/driver-instruction-presets";
import { supabase } from "@/lib/supabase";
import {
  calculateOperationalReadiness,
  getDateKey,
  getLocalDateKey,
  getReadinessEmoji,
  getReadinessLabel,
} from "@/lib/operational-readiness";
import {
  formatOperationalDeliveryOverdueBadge,
  getOperationalDeliveryOverdueDays,
  selectOperationalDeliveriesForDay,
  selectPlannedDeliveriesForDay,
} from "@/lib/delivery-operational-day";
import { COMPOUND_CAPACITY } from "@/lib/compound-capacity";
import { calculateCollectionAging } from "@/lib/collection-aging";
import { isDeliveryPendingMandatoryCollection } from "@/lib/mandatory-collections";
import { buildPriorityQueue, type OpsBooking, type OpsTrailer } from "@/lib/operations-centre-utils";
import {
  buildActiveDeliveryStatusByTrailerId,
  buildActiveExportStatusByTrailerId,
  isExportAllocationOverdue,
  isTrailerPresentInCompoundInventory,
  normalizeExportAllocationRecord,
  type ExportAllocationRecord,
} from "@/lib/export-allocation";
import {
  getDefaultTemperatureToleranceSettings,
  getTemperatureToleranceSettingsFromStorage,
  normalizeTemperatureToleranceSettings,
  saveTemperatureToleranceSettingsToStorage,
} from "@/lib/temperature-tolerance";
import { getSessionToken } from "@/lib/voice/session";
import { useOperationalRealtime } from "@/lib/realtime/operational-realtime";

type DeliveryRow = OpsBooking;

type WorkloadSummary = {
  totalPlannedMovements: number;
  deliveriesToday: number;
  collectionsPending: number;
  plannedArrivals: number;
  plannedDepartures: number;
};

type YardStatus = {
  trailersInCompound: number;
  compoundOccupancy: number;
  waitingCollections: number;
  needPreparation: number;
  attentionRequired: number;
};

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

const formatTime = (value?: string | null) => {
  if (!value) return "--:--";
  return value.substring(0, 5);
};

const statusLabel = (status: string) =>
  status
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");

const toDriverResponseLabel = (value: "ok" | "completed" | "arrived" | "delayed" | "problem" | "call_me") => {
  if (value === "call_me") {
    return "CALL ME";
  }

  return value.toUpperCase();
};

export default function OperationsCentrePage() {
  const defaultTemperatureTolerance = getDefaultTemperatureToleranceSettings();
  const initialTemperatureTolerance = getTemperatureToleranceSettingsFromStorage();

  const [bookings, setBookings] = useState<DeliveryRow[]>([]);
  const [trailers, setTrailers] = useState<OpsTrailer[]>([]);
  const [exportAllocations, setExportAllocations] = useState<ExportAllocationRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lowerToleranceInput, setLowerToleranceInput] = useState(
    String(initialTemperatureTolerance.lowerTolerance ?? defaultTemperatureTolerance.lowerTolerance),
  );
  const [upperToleranceInput, setUpperToleranceInput] = useState(
    String(initialTemperatureTolerance.upperTolerance ?? defaultTemperatureTolerance.upperTolerance),
  );
  const [settingsMessage, setSettingsMessage] = useState<string | null>(null);
  const [instructionByBookingId, setInstructionByBookingId] = useState<Record<string, string>>({});
  const [sendingInstructionForBookingId, setSendingInstructionForBookingId] = useState<string | null>(null);
  const [instructionStatusByBookingId, setInstructionStatusByBookingId] = useState<Record<string, InstructionStatus>>({});

  const applyInstructionPreset = (bookingId: string, preset: string) => {
    setInstructionByBookingId((current) => {
      const existing = current[bookingId]?.trim() ?? "";
      return {
        ...current,
        [bookingId]: existing ? `${existing} ${preset}` : preset,
      };
    });
  };

  const todayKey = useMemo(() => getLocalDateKey(), []);

  useEffect(() => {
    const loadData = async () => {
      setIsLoading(true);
      setError(null);

      try {
        const [{ data: bookingsData, error: bookingsError }, { data: trailersData, error: trailersError }, { data: exportAllocationsData, error: exportAllocationsError }] = await Promise.all([
          supabase
            .from("delivery_bookings")
            .select(
              `id, trailer_id, delivery_date, delivery_time, customer, consignee,
               delivery_location, booking_reference, escort_required, status, notes, driver_id,
               delivered_at, waiting_collection_since, collection_due_date,
               drivers(display_name),
               trailers(trailer_number, compound_position, departure_date)`
            )
            .order("delivery_date", { ascending: true })
            .order("delivery_time", { ascending: true }),
          supabase
            .from("trailers")
            .select("id, trailer_number, load_status, customer, consignee, compound_position, arrival_date, departure_date"),
          supabase
            .from("export_allocations")
            .select("id, trailer_id, trailer_number, customer, collection_date, expected_return_at, priority, status, allocated_at, delivered_empty_at, waiting_loading_at, collected_loaded_at, completed_at, cancelled_at, collected_by_haulier_at, loading_started_at, loaded_at, returned_at, shipped_at, created_at, updated_at"),
        ]);

        if (bookingsError) throw bookingsError;
        if (trailersError) throw trailersError;
        if (exportAllocationsError) throw exportAllocationsError;

        const bookingRows = ((bookingsData ?? []) as Array<Record<string, unknown>>).map((row) => {
          const joinedDriver = row["drivers"] as Record<string, unknown> | null;
          const joinedTrailer = row["trailers"] as Record<string, unknown> | null;

          return {
            id: row["id"] as string,
            trailer_id: row["trailer_id"] as string,
            driver_id: (row["driver_id"] as string | null) ?? null,
            delivery_date: row["delivery_date"] as string,
            delivery_time: (row["delivery_time"] as string | null) ?? null,
            customer: (row["customer"] as string | null) ?? null,
            consignee: (row["consignee"] as string | null) ?? null,
            delivery_location: (row["delivery_location"] as string | null) ?? null,
            booking_reference: (row["booking_reference"] as string | null) ?? null,
            escort_required: Boolean(row["escort_required"]),
            status: row["status"] as string,
            notes: (row["notes"] as string | null) ?? null,
            assigned_driver_name: (joinedDriver?.["display_name"] as string | null) ?? null,
            trailer_number: (joinedTrailer?.["trailer_number"] as string | null) ?? "--",
            trailer_compound_position: (joinedTrailer?.["compound_position"] as string | null) ?? null,
            trailer_departure_date: (joinedTrailer?.["departure_date"] as string | null) ?? null,
            delivered_at: (row["delivered_at"] as string | null) ?? null,
            waiting_collection_since: (row["waiting_collection_since"] as string | null) ?? null,
            collection_due_date: (row["collection_due_date"] as string | null) ?? null,
          };
        });

        setBookings(bookingRows);
        setTrailers((trailersData ?? []) as OpsTrailer[]);
        setExportAllocations(((exportAllocationsData ?? []) as ExportAllocationRecord[]).map((row) => normalizeExportAllocationRecord(row)));
      } catch (e) {
        setError(e instanceof Error ? e.message : "Unable to load operations centre data.");
      } finally {
        setIsLoading(false);
      }
    };

    void loadData();
  }, []);

  const todayDeliveries = useMemo(
    () => selectOperationalDeliveriesForDay(bookings, todayKey),
    [bookings, todayKey]
  );

  const plannedTodayDeliveries = useMemo(
    () => selectPlannedDeliveriesForDay(bookings, todayKey).filter((booking) => booking.status !== "cancelled"),
    [bookings, todayKey]
  );

  const collectionsPending = useMemo(
    () => bookings.filter((booking) =>
      isDeliveryPendingMandatoryCollection({
        status: booking.status,
        collected_at: null,
      }),
    ),
    [bookings]
  );

  const plannedArrivals = useMemo(
    () => trailers.filter((t) => getDateKey(t.arrival_date) === todayKey).length,
    [trailers, todayKey]
  );

  const plannedDepartures = useMemo(
    () => trailers.filter((t) => getDateKey(t.departure_date) === todayKey).length,
    [trailers, todayKey]
  );

  const workload: WorkloadSummary = useMemo(() => {
    const deliveriesToday = plannedTodayDeliveries.length;
    const collectionsCount = collectionsPending.length;
    const plannedTodayIds = new Set(plannedTodayDeliveries.map((booking) => booking.id));
    const collectionsOutsidePlannedToday = collectionsPending.filter((booking) => !plannedTodayIds.has(booking.id)).length;
    const totalPlannedMovements = deliveriesToday + collectionsOutsidePlannedToday + plannedArrivals + plannedDepartures;

    return {
      totalPlannedMovements,
      deliveriesToday,
      collectionsPending: collectionsCount,
      plannedArrivals,
      plannedDepartures,
    };
  }, [plannedTodayDeliveries, collectionsPending, plannedArrivals, plannedDepartures]);

  const priorities = useMemo(() => {
    const queue = buildPriorityQueue(bookings, trailers, todayKey, 12);
    return queue.filter((item) => item.priority === "critical" || item.priority === "high");
  }, [bookings, trailers, todayKey]);

  const activeExportStatusByTrailerId = useMemo(
    () => buildActiveExportStatusByTrailerId(exportAllocations),
    [exportAllocations],
  );
  const activeDeliveryStatusByTrailerId = useMemo(
    () => buildActiveDeliveryStatusByTrailerId(bookings),
    [bookings],
  );

  const yardStatus: YardStatus = useMemo(() => {
    const activeTrailers = trailers.filter((t) =>
      isTrailerPresentInCompoundInventory(t, activeExportStatusByTrailerId.get(t.id), activeDeliveryStatusByTrailerId.get(t.id)),
    );
    const waitingCollections = collectionsPending.length;

    let needPreparation = 0;
    let attentionRequired = 0;

    todayDeliveries.forEach((booking) => {
      const readiness = calculateOperationalReadiness(
        {
          id: booking.id,
          trailer_id: booking.trailer_id,
          delivery_date: booking.delivery_date,
          delivery_time: booking.delivery_time,
          customer: booking.customer,
          consignee: booking.consignee,
          delivery_location: booking.delivery_location,
          booking_reference: booking.booking_reference,
          escort_required: booking.escort_required,
          status: booking.status,
          notes: booking.notes,
        },
        {
          id: booking.trailer_id,
          trailer_number: booking.trailer_number,
          compound_position: booking.trailer_compound_position,
          departure_date: booking.trailer_departure_date,
        },
        todayKey
      );

      if (readiness.level === "needs_preparation") needPreparation += 1;
      if (readiness.level === "action_required") attentionRequired += 1;
    });

    const collectionAttention = collectionsPending.filter((b) => {
      const aging = calculateCollectionAging({
        delivery_date: b.delivery_date,
        delivered_at: b.delivered_at,
        waiting_collection_since: b.waiting_collection_since,
        collection_due_date: b.collection_due_date,
      });
      return aging.agingLevel === "red";
    }).length;

    return {
      trailersInCompound: activeTrailers.length,
      compoundOccupancy: Math.min(100, Math.round((activeTrailers.length / COMPOUND_CAPACITY) * 100)),
      waitingCollections,
      needPreparation,
      attentionRequired: attentionRequired + collectionAttention,
    };
  }, [activeDeliveryStatusByTrailerId, activeExportStatusByTrailerId, trailers, todayDeliveries, todayKey, collectionsPending]);

  const driverPickList = useMemo(
    () => todayDeliveries.filter((b) => b.status !== "collected" && b.status !== "cancelled"),
    [todayDeliveries]
  );

  const exportOpsSummary = useMemo(() => {
    const allocated = exportAllocations.filter((item) => item.status === "allocated").length;
    const deliveredEmpty = exportAllocations.filter((item) => item.status === "delivered_empty").length;
    const waitingLoading = exportAllocations.filter((item) => item.status === "waiting_loading").length;
    const collectedLoaded = exportAllocations.filter((item) => item.status === "collected_loaded").length;
    const overdue = exportAllocations.filter((item) => isExportAllocationOverdue(item)).length;

    return {
      allocated,
      deliveredEmpty,
      waitingLoading,
      collectedLoaded,
      overdue,
    };
  }, [exportAllocations]);

  const handleSaveTemperatureTolerance = () => {
    const lower = Number(lowerToleranceInput);
    const upper = Number(upperToleranceInput);

    if (!Number.isFinite(lower) || lower < 0) {
      setSettingsMessage("Lower tolerance must be a valid number equal to or above 0.");
      return;
    }

    if (!Number.isFinite(upper) || upper < 0) {
      setSettingsMessage("Upper tolerance must be a valid number equal to or above 0.");
      return;
    }

    const normalized = normalizeTemperatureToleranceSettings({
      lowerTolerance: lower,
      upperTolerance: upper,
    });

    saveTemperatureToleranceSettingsToStorage(normalized);
    setLowerToleranceInput(String(normalized.lowerTolerance));
    setUpperToleranceInput(String(normalized.upperTolerance));
    setSettingsMessage("Temperature tolerance settings saved.");
  };

  const refreshInstructionStatus = async (booking: DeliveryRow) => {
    if (!booking.driver_id) {
      return;
    }

    const token = await getSessionToken();
    const params = new URLSearchParams({
      driverId: booking.driver_id,
      deliveryBookingId: booking.id,
      trailerId: booking.trailer_id,
      limit: "1",
    });

    const response = await fetch(`/api/operations/driver-instructions?${params.toString()}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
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
      [booking.id]: {
        sentAt: latest.createdAt,
        readAt: latest.readAt,
        latestResponse: payload.latestResponse ?? null,
        timeline: Array.isArray(payload.timeline) ? payload.timeline : [],
      },
    }));
  };

  const refreshVisibleInstructionStatuses = async () => {
    const candidates = todayDeliveries.filter((booking) => {
      return Boolean(booking.driver_id) && Boolean(instructionStatusByBookingId[booking.id]);
    });

    if (candidates.length === 0) {
      return;
    }

    await Promise.allSettled(candidates.map(async (booking) => refreshInstructionStatus(booking)));
  };

  useOperationalRealtime(["dashboard"], () => {
    void refreshVisibleInstructionStatuses();
  }, { debounceMs: 750 });

  const sendInstruction = async (booking: DeliveryRow) => {
    if (sendingInstructionForBookingId || !booking.driver_id) {
      return;
    }

    const instruction = instructionByBookingId[booking.id]?.trim() ?? "";
    if (!instruction) {
      setError("Instruction cannot be empty.");
      return;
    }

    setError(null);
    setSendingInstructionForBookingId(booking.id);

    try {
      const token = await getSessionToken();
      const response = await fetch("/api/operations/driver-instructions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          driverId: booking.driver_id,
          deliveryBookingId: booking.id,
          trailerId: booking.trailer_id,
          trailerNumber: booking.trailer_number,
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

      if (payload.instruction?.createdAt) {
        const sentAt = payload.instruction.createdAt;
        const readAt = payload.instruction.readAt ?? null;
        setInstructionStatusByBookingId((current) => ({
          ...current,
          [booking.id]: {
            sentAt,
            readAt,
            latestResponse: current[booking.id]?.latestResponse ?? null,
            timeline: current[booking.id]?.timeline ?? [],
          },
        }));
      }

      setInstructionByBookingId((current) => ({
        ...current,
        [booking.id]: "",
      }));
      setSettingsMessage("Instruction sent to driver.");
      await refreshInstructionStatus(booking);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to send instruction.");
    } finally {
      setSendingInstructionForBookingId(null);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 text-slate-100">
        <header className="rounded-3xl border border-white/10 bg-slate-900/70 p-5 shadow-2xl shadow-black/20 backdrop-blur sm:p-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.3em] text-cyan-400">Ferryspeed TrailerHub</p>
              <h1 className="mt-2 text-2xl font-semibold sm:text-3xl">Daily Operations Centre</h1>
              <p className="mt-2 max-w-2xl text-sm text-slate-300 sm:text-base">Operational snapshot for the day in under 30 seconds.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link href="/dashboard/operations" className="rounded-2xl border border-white/10 bg-slate-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-700">Operations Board</Link>
              <Link href="/dashboard/deliveries" className="rounded-2xl border border-white/10 bg-slate-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-700">Deliveries</Link>
              <Link href="/dashboard" className="rounded-2xl border border-white/10 bg-slate-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-700">Admin Dashboard</Link>
            </div>
          </div>
        </header>

        {error ? (
          <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</div>
        ) : null}

        {isLoading ? (
          <div className="rounded-3xl border border-white/10 bg-slate-900/70 p-8 text-center text-slate-400">Loading operations centre...</div>
        ) : (
          <>
            <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <article className="rounded-2xl border border-cyan-500/30 bg-cyan-500/10 p-4"><p className="text-xs uppercase tracking-[0.25em] text-cyan-200">Total Planned Movements</p><p className="mt-2 text-3xl font-bold text-white">{workload.totalPlannedMovements}</p></article>
              <article className="rounded-2xl border border-white/10 bg-slate-900/70 p-4"><p className="text-xs uppercase tracking-[0.25em] text-slate-400">Deliveries Today</p><p className="mt-2 text-3xl font-bold text-cyan-300">{workload.deliveriesToday}</p></article>
              <article className="rounded-2xl border border-white/10 bg-slate-900/70 p-4"><p className="text-xs uppercase tracking-[0.25em] text-slate-400">Collections Pending</p><p className="mt-2 text-3xl font-bold text-purple-300">{workload.collectionsPending}</p></article>
              <article className="rounded-2xl border border-white/10 bg-slate-900/70 p-4"><p className="text-xs uppercase tracking-[0.25em] text-slate-400">Planned Arrivals</p><p className="mt-2 text-3xl font-bold text-emerald-300">{workload.plannedArrivals}</p></article>
              <article className="rounded-2xl border border-white/10 bg-slate-900/70 p-4"><p className="text-xs uppercase tracking-[0.25em] text-slate-400">Planned Departures</p><p className="mt-2 text-3xl font-bold text-amber-300">{workload.plannedDepartures}</p></article>
            </section>

            <section className="rounded-3xl border border-white/10 bg-slate-900/70 p-5 shadow-lg shadow-black/20 backdrop-blur">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold uppercase tracking-[0.3em] text-cyan-400">Next Movements</p>
                  <h2 className="mt-1 text-lg font-semibold text-white">Today deliveries by dispatch order</h2>
                </div>
              </div>
              <div className="mt-4 overflow-x-auto">
                <table className="min-w-full text-left text-sm">
                  <thead className="text-xs uppercase tracking-[0.2em] text-slate-500">
                    <tr>
                      <th className="px-2 py-2">Time</th>
                      <th className="px-2 py-2">Trailer</th>
                      <th className="px-2 py-2">Customer</th>
                      <th className="px-2 py-2">Compound Position</th>
                      <th className="px-2 py-2">Operational Readiness</th>
                      <th className="px-2 py-2">Booking Status</th>
                      <th className="px-2 py-2">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {todayDeliveries.map((booking) => {
                      const readiness = calculateOperationalReadiness(
                        {
                          id: booking.id,
                          trailer_id: booking.trailer_id,
                          delivery_date: booking.delivery_date,
                          delivery_time: booking.delivery_time,
                          customer: booking.customer,
                          consignee: booking.consignee,
                          delivery_location: booking.delivery_location,
                          booking_reference: booking.booking_reference,
                          escort_required: booking.escort_required,
                          status: booking.status,
                          notes: booking.notes,
                        },
                        {
                          id: booking.trailer_id,
                          trailer_number: booking.trailer_number,
                          compound_position: booking.trailer_compound_position,
                          departure_date: booking.trailer_departure_date,
                        },
                        todayKey
                      );
                      const overdueDays = getOperationalDeliveryOverdueDays(booking, todayKey);
                      const isCarriedForward = (overdueDays ?? 0) > 0;

                      return (
                        <tr key={booking.id} className="border-t border-white/10">
                          <td className="px-2 py-3 font-semibold text-white">{formatTime(booking.delivery_time)}</td>
                          <td className="px-2 py-3 text-cyan-300">{booking.trailer_number ?? "--"}</td>
                          <td className="px-2 py-3 text-slate-300">{booking.customer || booking.consignee || "--"}</td>
                          <td className="px-2 py-3 text-slate-300">{booking.trailer_compound_position || "Unassigned"}</td>
                          <td className="px-2 py-3">
                            <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-slate-800 px-2 py-1 text-xs font-semibold text-slate-200" title={readiness.reason}>
                              <span>{getReadinessEmoji(readiness.level)}</span>
                              <span>{getReadinessLabel(readiness.level)}</span>
                            </span>
                          </td>
                          <td className="px-2 py-3 text-slate-300">
                            <div>{statusLabel(booking.status)}</div>
                            {isCarriedForward ? (
                              <div className="mt-1 text-xs font-semibold text-rose-200">
                                {formatOperationalDeliveryOverdueBadge(overdueDays ?? 0)}
                              </div>
                            ) : null}
                          </td>
                          <td className="px-2 py-3">
                            <div className="flex flex-wrap gap-1.5">
                              <Link href={`/dashboard/trailers/${booking.trailer_id}`} className="rounded-lg border border-white/10 bg-slate-800 px-2 py-1 text-xs font-semibold text-white hover:bg-slate-700">View Trailer</Link>
                              <Link href={`/dashboard/deliveries/${booking.id}`} className="rounded-lg border border-white/10 bg-slate-800 px-2 py-1 text-xs font-semibold text-white hover:bg-slate-700">View Booking</Link>
                              <button type="button" className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2 py-1 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/20">Dispatch</button>
                            </div>
                            <div className="mt-2 space-y-2 rounded-lg border border-white/10 bg-slate-950/50 p-2">
                              <p className="text-[11px] uppercase tracking-[0.14em] text-slate-400">Driver Instruction</p>
                              {!booking.driver_id ? (
                                <p className="text-xs text-amber-300">No driver assigned yet.</p>
                              ) : (
                                <>
                                  <p className="text-xs text-cyan-200">Driver: {booking.assigned_driver_name ?? booking.driver_id}</p>
                                  <textarea
                                    value={instructionByBookingId[booking.id] ?? ""}
                                    onChange={(event) => {
                                      const { value } = event.target;
                                      setInstructionByBookingId((current) => ({ ...current, [booking.id]: value }));
                                    }}
                                    maxLength={180}
                                    placeholder="Send message / instruction"
                                    className="w-full rounded-md border border-white/10 bg-slate-900 px-2 py-1.5 text-xs text-slate-100"
                                  />
                                  <div className="flex flex-wrap gap-1.5">
                                    {DRIVER_INSTRUCTION_PRESETS.map((preset) => (
                                      <button
                                        key={preset}
                                        type="button"
                                        onClick={() => applyInstructionPreset(booking.id, preset)}
                                        className="rounded-lg border border-white/10 bg-slate-800 px-2 py-1 text-[11px] font-semibold text-slate-200 hover:bg-slate-700"
                                      >
                                        {preset}
                                      </button>
                                    ))}
                                  </div>
                                  <div className="flex flex-wrap gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        void sendInstruction(booking);
                                      }}
                                      disabled={sendingInstructionForBookingId === booking.id}
                                      className="rounded-lg border border-emerald-500/30 bg-emerald-500/15 px-2 py-1 text-xs font-semibold text-emerald-200 disabled:opacity-60"
                                    >
                                      {sendingInstructionForBookingId === booking.id ? "Sending..." : "Send"}
                                    </button>
                                  </div>
                                  {instructionStatusByBookingId[booking.id] ? (
                                    <div className="space-y-1 text-xs text-slate-300">
                                      <p>
                                        Sent: {new Date(instructionStatusByBookingId[booking.id].sentAt).toLocaleString("en-GB")}
                                        {instructionStatusByBookingId[booking.id].readAt
                                          ? ` | Read: ${new Date(instructionStatusByBookingId[booking.id].readAt as string).toLocaleString("en-GB")}`
                                          : " | Read: pending"}
                                      </p>
                                      {(() => {
                                        const latest = instructionStatusByBookingId[booking.id].latestResponse;
                                        if (!latest) {
                                          return null;
                                        }

                                        return (
                                          <p className={latest.isException ? "font-semibold text-rose-300" : "font-semibold text-emerald-300"}>
                                            Driver: {toDriverResponseLabel(latest.responseType)}
                                            {latest.message ? ` - ${latest.message}` : ""}
                                            {` • ${new Date(latest.createdAt).toLocaleString("en-GB")}`}
                                          </p>
                                        );
                                      })()}
                                      {(instructionStatusByBookingId[booking.id].timeline ?? []).length > 0 ? (
                                        <details>
                                          <summary className="cursor-pointer text-slate-400">Timeline</summary>
                                          <div className="mt-1 space-y-1">
                                            {(instructionStatusByBookingId[booking.id].timeline ?? []).slice(-5).map((entry) => (
                                              <p key={entry.id} className={entry.isException ? "text-rose-300" : "text-slate-300"}>
                                                {new Date(entry.createdAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })} {entry.actorLabel}: {entry.text}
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
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="grid gap-6 lg:grid-cols-2">
              <article className="rounded-3xl border border-white/10 bg-slate-900/70 p-5 shadow-lg shadow-black/20 backdrop-blur">
                <p className="text-sm font-semibold uppercase tracking-[0.3em] text-emerald-400">Driver Pick List</p>
                <div className="mt-4 space-y-2">
                  {driverPickList.length === 0 ? (
                    <p className="text-sm text-slate-400">No active pick list items for today.</p>
                  ) : (
                    driverPickList.map((item) => (
                      <div key={item.id} className="grid grid-cols-[5rem_1fr_1fr] gap-2 rounded-xl border border-white/10 bg-slate-950/70 px-3 py-2 text-sm">
                        <span className="font-bold text-white">{formatTime(item.delivery_time)}</span>
                        <span className="font-semibold text-cyan-300">{item.trailer_number ?? "--"}</span>
                        <span className="text-slate-300">{item.trailer_compound_position || "Unassigned"}</span>
                      </div>
                    ))
                  )}
                </div>
              </article>

              <article className="rounded-3xl border border-white/10 bg-slate-900/70 p-5 shadow-lg shadow-black/20 backdrop-blur">
                <p className="text-sm font-semibold uppercase tracking-[0.3em] text-amber-400">Operational Priorities</p>
                <div className="mt-4 space-y-2">
                  {priorities.length === 0 ? (
                    <p className="text-sm text-slate-400">No critical or high priorities.</p>
                  ) : (
                    priorities.map((item) => (
                      <div key={item.id} className={`rounded-xl border px-3 py-2 ${item.priority === "critical" ? "border-rose-500/40 bg-rose-500/10" : "border-amber-500/40 bg-amber-500/10"}`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className={`text-xs font-bold uppercase tracking-widest ${item.priority === "critical" ? "text-rose-300" : "text-amber-300"}`}>{item.priority}</span>
                          <span className="text-xs text-slate-300">{item.booking.trailer_number ?? "--"}</span>
                        </div>
                        <p className="mt-1 text-sm text-slate-200">{item.reason}</p>
                      </div>
                    ))
                  )}
                </div>
              </article>
            </section>

            <section className="rounded-3xl border border-white/10 bg-slate-900/70 p-5 shadow-lg shadow-black/20 backdrop-blur">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold uppercase tracking-[0.3em] text-purple-300">Collection Work</p>
                  <h2 className="mt-1 text-lg font-semibold text-white">Collections pending with driver context</h2>
                </div>
                <span className="rounded-full border border-purple-500/30 bg-purple-500/10 px-3 py-1 text-xs font-semibold text-purple-200">
                  {collectionsPending.length}
                </span>
              </div>

              <div className="mt-4 space-y-3">
                {collectionsPending.length === 0 ? (
                  <p className="text-sm text-slate-400">No collections pending require driver follow-up.</p>
                ) : (
                  collectionsPending.map((booking) => (
                    <article key={booking.id} className="rounded-2xl border border-white/10 bg-slate-950/60 p-4">
                      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                        <div className="space-y-1">
                          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-purple-300">Collection</p>
                          <p className="text-xs font-semibold text-slate-400">{statusLabel(booking.status)}</p>
                          <p className="text-lg font-semibold text-white">{booking.trailer_number ?? "--"}</p>
                          <p className="text-sm text-slate-300">{booking.customer || booking.consignee || "--"}</p>
                          <p className="text-xs text-slate-400">Location: {booking.delivery_location || "--"}</p>
                          <p className="text-xs text-slate-400">Driver: {booking.assigned_driver_name ?? (booking.driver_id ? booking.driver_id : "Unassigned")}</p>
                        </div>

                        <div className="min-w-[16rem] space-y-2 rounded-xl border border-white/10 bg-slate-900/80 p-3">
                          <p className="text-[11px] uppercase tracking-[0.14em] text-slate-400">Message / Instruction</p>
                          {!booking.driver_id ? (
                            <p className="text-xs text-amber-300">No driver assigned yet.</p>
                          ) : (
                            <>
                              <textarea
                                value={instructionByBookingId[booking.id] ?? ""}
                                onChange={(event) => {
                                  const { value } = event.target;
                                  setInstructionByBookingId((current) => ({ ...current, [booking.id]: value }));
                                }}
                                maxLength={180}
                                placeholder="Send message / instruction"
                                className="w-full rounded-md border border-white/10 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
                              />
                              <div className="flex flex-wrap gap-1.5">
                                {DRIVER_INSTRUCTION_PRESETS.map((preset) => (
                                  <button
                                    key={preset}
                                    type="button"
                                    onClick={() => applyInstructionPreset(booking.id, preset)}
                                    className="rounded-lg border border-white/10 bg-slate-800 px-2 py-1 text-[11px] font-semibold text-slate-200 hover:bg-slate-700"
                                  >
                                    {preset}
                                  </button>
                                ))}
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  void sendInstruction(booking);
                                }}
                                disabled={sendingInstructionForBookingId === booking.id}
                                className="rounded-lg border border-emerald-500/30 bg-emerald-500/15 px-2 py-1 text-xs font-semibold text-emerald-200 disabled:opacity-60"
                              >
                                {sendingInstructionForBookingId === booking.id ? "Sending..." : "Send"}
                              </button>
                              {instructionStatusByBookingId[booking.id] ? (
                                <div className="space-y-1 text-xs text-slate-300">
                                  <p>
                                    Sent: {new Date(instructionStatusByBookingId[booking.id].sentAt).toLocaleString("en-GB")}
                                    {instructionStatusByBookingId[booking.id].readAt
                                      ? ` | Read: ${new Date(instructionStatusByBookingId[booking.id].readAt as string).toLocaleString("en-GB")}`
                                      : " | Read: pending"}
                                  </p>
                                  {(() => {
                                    const latest = instructionStatusByBookingId[booking.id].latestResponse;
                                    if (!latest) {
                                      return null;
                                    }

                                    return (
                                      <p className={latest.isException ? "font-semibold text-rose-300" : "font-semibold text-emerald-300"}>
                                        Driver: {toDriverResponseLabel(latest.responseType)}
                                        {latest.message ? ` - ${latest.message}` : ""}
                                        {` • ${new Date(latest.createdAt).toLocaleString("en-GB")}`}
                                      </p>
                                    );
                                  })()}
                                  {(instructionStatusByBookingId[booking.id].timeline ?? []).length > 0 ? (
                                    <details>
                                      <summary className="cursor-pointer text-slate-400">Timeline</summary>
                                      <div className="mt-1 space-y-1">
                                        {(instructionStatusByBookingId[booking.id].timeline ?? []).slice(-5).map((entry) => (
                                          <p key={entry.id} className={entry.isException ? "text-rose-300" : "text-slate-300"}>
                                            {new Date(entry.createdAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })} {entry.actorLabel}: {entry.text}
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
                      </div>
                    </article>
                  ))
                )}
              </div>
            </section>

            <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <article className="rounded-2xl border border-white/10 bg-slate-900/70 p-4"><p className="text-xs uppercase tracking-[0.25em] text-slate-500">Trailers in Compound</p><p className="mt-2 text-2xl font-bold text-white">{yardStatus.trailersInCompound}</p></article>
              <article className="rounded-2xl border border-white/10 bg-slate-900/70 p-4"><p className="text-xs uppercase tracking-[0.25em] text-slate-500">Compound Occupancy</p><p className="mt-2 text-2xl font-bold text-cyan-300">{yardStatus.compoundOccupancy}%</p></article>
              <article className="rounded-2xl border border-white/10 bg-slate-900/70 p-4"><p className="text-xs uppercase tracking-[0.25em] text-slate-500">Collections Pending</p><p className="mt-2 text-2xl font-bold text-purple-300">{yardStatus.waitingCollections}</p></article>
              <article className="rounded-2xl border border-white/10 bg-slate-900/70 p-4"><p className="text-xs uppercase tracking-[0.25em] text-slate-500">Need Preparation</p><p className="mt-2 text-2xl font-bold text-amber-300">{yardStatus.needPreparation}</p></article>
              <article className="rounded-2xl border border-white/10 bg-slate-900/70 p-4"><p className="text-xs uppercase tracking-[0.25em] text-slate-500">Attention Required</p><p className="mt-2 text-2xl font-bold text-rose-300">{yardStatus.attentionRequired}</p></article>
            </section>

            <section className="rounded-3xl border border-white/10 bg-slate-900/70 p-5 shadow-lg shadow-black/20 backdrop-blur">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-semibold uppercase tracking-[0.3em] text-orange-300">Export Operations</p>
                  <h2 className="mt-1 text-lg font-semibold text-white">Allocation status overview</h2>
                </div>
                <Link href="/dashboard/export-operations" className="text-sm font-semibold text-cyan-200 underline hover:text-cyan-100">Open Export Operations</Link>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <Link href="/dashboard/export-operations?filter=allocated" className="rounded-2xl border border-white/10 bg-slate-950/70 p-4 hover:bg-slate-900">
                  <p className="text-xs uppercase tracking-[0.2em] text-slate-500">Allocated</p>
                  <p className="mt-2 text-2xl font-bold text-white">{exportOpsSummary.allocated}</p>
                </Link>
                <Link href="/dashboard/export-operations?filter=delivered_empty" className="rounded-2xl border border-white/10 bg-slate-950/70 p-4 hover:bg-slate-900">
                  <p className="text-xs uppercase tracking-[0.2em] text-slate-500">Delivered Empty</p>
                  <p className="mt-2 text-2xl font-bold text-indigo-300">{exportOpsSummary.deliveredEmpty}</p>
                </Link>
                <Link href="/dashboard/export-operations?filter=waiting_loading" className="rounded-2xl border border-white/10 bg-slate-950/70 p-4 hover:bg-slate-900">
                  <p className="text-xs uppercase tracking-[0.2em] text-slate-500">Waiting Loading</p>
                  <p className="mt-2 text-2xl font-bold text-amber-300">{exportOpsSummary.waitingLoading}</p>
                </Link>
                <Link href="/dashboard/export-operations?filter=collected_loaded" className="rounded-2xl border border-white/10 bg-slate-950/70 p-4 hover:bg-slate-900">
                  <p className="text-xs uppercase tracking-[0.2em] text-slate-500">Collected Loaded</p>
                  <p className="mt-2 text-2xl font-bold text-orange-300">{exportOpsSummary.collectedLoaded}</p>
                </Link>
                <Link href="/dashboard/export-operations?filter=overdue" className="rounded-2xl border border-white/10 bg-slate-950/70 p-4 hover:bg-slate-900">
                  <p className="text-xs uppercase tracking-[0.2em] text-slate-500">Overdue</p>
                  <p className="mt-2 text-2xl font-bold text-rose-300">{exportOpsSummary.overdue}</p>
                </Link>
              </div>
            </section>

            <section className="rounded-3xl border border-white/10 bg-slate-900/70 p-5 shadow-lg shadow-black/20 backdrop-blur">
              <div className="flex flex-col gap-2">
                <p className="text-sm font-semibold uppercase tracking-[0.3em] text-cyan-300">Settings</p>
                <h2 className="text-lg font-semibold text-white">Temperature Tolerance</h2>
                <p className="text-sm text-slate-300">Define tolerance margins used for expected front and rear temperature checks.</p>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <label className="text-sm text-slate-200">
                  Lower Tolerance ({"\u00b0"}C)
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    value={lowerToleranceInput}
                    onChange={(event) => setLowerToleranceInput(event.target.value)}
                    className="mt-1 w-full rounded-2xl border border-white/10 bg-slate-950/80 px-4 py-3 text-sm outline-none"
                  />
                </label>

                <label className="text-sm text-slate-200">
                  Upper Tolerance ({"\u00b0"}C)
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    value={upperToleranceInput}
                    onChange={(event) => setUpperToleranceInput(event.target.value)}
                    className="mt-1 w-full rounded-2xl border border-white/10 bg-slate-950/80 px-4 py-3 text-sm outline-none"
                  />
                </label>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleSaveTemperatureTolerance}
                  className="rounded-2xl bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-400"
                >
                  Save Temperature Tolerance
                </button>
                <span className="text-xs text-slate-400">Default: 3{"\u00b0"}C lower and 3{"\u00b0"}C upper.</span>
              </div>

              {settingsMessage ? (
                <p className="mt-3 text-sm text-cyan-200">{settingsMessage}</p>
              ) : null}
            </section>
          </>
        )}
    </div>
  );
}
