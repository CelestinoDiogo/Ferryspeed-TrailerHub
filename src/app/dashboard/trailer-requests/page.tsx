"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  COMPOUND_REFRESH_STORAGE_KEY,
  EXPORT_ACTIVE_STATUS_QUERY_VALUES,
  buildActiveDeliveryStatusByTrailerId,
  getExportAllocationPriorityClasses,
  getExportAllocationPriorityLabel,
  type ExportAllocationPriority,
} from "@/lib/export-allocation";
import { buildActiveFormalWaitingTrailerIds } from "@/lib/compound-stock-check-expected";
import {
  DELIVERY_BOOKING_RELEASE_STATUS_QUERY,
  getTrailerIdsReservedByActiveDeliveryBookings,
} from "@/lib/delivery-booking-availability";
import { supabase } from "@/lib/supabase";
import {
  canCancelTrailerRequest,
  canUnassignTrailerRequest,
  formatTrailerRequestBoardPosition,
  formatWeekCommencingLabel,
  getTrailerRequestWeekKpis,
  getWeekCommencing,
  groupTrailerRequestLines,
  isTrailerShownOnTrailerRequestAvailableBoard,
  requestedTrailerTypeDiffers,
  shiftWeekCommencing,
  TRAILER_REQUEST_MAX_QUANTITY,
  TRAILER_REQUEST_TYPE_SUGGESTIONS,
  type TrailerRequestLine,
  type TrailerRequestStatus,
} from "@/lib/trailer-requests";
import { getSessionToken } from "@/lib/voice/session";

type AvailableTrailer = {
  id: string;
  trailer_number?: string | null;
  trailer_type?: string | null;
  compound_position?: string | null;
  load_status?: string | null;
  departure_date?: string | null;
  is_local?: boolean | null;
  operational_status?: string | null;
};

type LinkedAllocation = {
  id: string;
  trailer_id: string | null;
  trailer_number: string | null;
  status: string;
  request_line_id: string | null;
};

type CreateFormState = {
  customer: string;
  collectionDate: string;
  collectionAddress: string;
  loadType: string;
  requestedTrailerType: string;
  priority: ExportAllocationPriority;
  quantity: number;
  bookingReference: string;
  expectedReturnAt: string;
  notes: string;
};

const EMPTY_FORM: CreateFormState = {
  customer: "",
  collectionDate: "",
  collectionAddress: "",
  loadType: "",
  requestedTrailerType: "",
  priority: "normal",
  quantity: 1,
  bookingReference: "",
  expectedReturnAt: "",
  notes: "",
};

const weekEndDate = (weekCommencing: string) => {
  const [year, month, day] = weekCommencing.split("-").map(Number);
  const end = new Date(year, month - 1, day + 6);
  const y = end.getFullYear();
  const m = String(end.getMonth() + 1).padStart(2, "0");
  const d = String(end.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};

const normalizeRequestLine = (row: Record<string, unknown>): TrailerRequestLine | null => {
  const status = String(row.status ?? "").trim().toLowerCase();
  const priority = String(row.priority ?? "").trim().toLowerCase();
  if (status !== "outstanding" && status !== "allocated" && status !== "cancelled") {
    return null;
  }
  if (priority !== "low" && priority !== "normal" && priority !== "high" && priority !== "urgent") {
    return null;
  }

  return {
    id: String(row.id),
    customer: String(row.customer ?? ""),
    week_commencing: String(row.week_commencing ?? "").slice(0, 10),
    collection_date: String(row.collection_date ?? "").slice(0, 10),
    collection_address: String(row.collection_address ?? ""),
    load_type: String(row.load_type ?? ""),
    requested_trailer_type: String(row.requested_trailer_type ?? ""),
    priority,
    booking_reference: (row.booking_reference as string | null) ?? null,
    expected_return_at: (row.expected_return_at as string | null) ?? null,
    notes: (row.notes as string | null) ?? null,
    status: status as TrailerRequestStatus,
    export_allocation_id: (row.export_allocation_id as string | null) ?? null,
    created_by: (row.created_by as string | null) ?? null,
    created_at: String(row.created_at ?? ""),
    updated_at: String(row.updated_at ?? ""),
  };
};

export default function TrailerRequestsPage() {
  const [weekCommencing, setWeekCommencing] = useState(getWeekCommencing);
  const [lines, setLines] = useState<TrailerRequestLine[]>([]);
  const [availableTrailers, setAvailableTrailers] = useState<AvailableTrailer[]>([]);
  const [allocationsByLineId, setAllocationsByLineId] = useState<Record<string, LinkedAllocation>>({});
  const [trailerBayById, setTrailerBayById] = useState<Record<string, string | null>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState<CreateFormState>(EMPTY_FORM);
  const [isSaving, setIsSaving] = useState(false);
  const [busyLineId, setBusyLineId] = useState<string | null>(null);
  const [draggedTrailer, setDraggedTrailer] = useState<AvailableTrailer | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);

  const kpis = useMemo(() => getTrailerRequestWeekKpis(lines), [lines]);
  const groups = useMemo(() => groupTrailerRequestLines(lines), [lines]);

  const loadBoard = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    try {
      const [{ data: lineRows, error: lineError }, { data: trailerRows, error: trailerError }, { data: allocationRows, error: allocationError }, { data: deliveryRows, error: deliveryError }, { data: waitingRows, error: waitingError }] = await Promise.all([
        supabase
          .from("trailer_request_lines")
          .select("id, customer, week_commencing, collection_date, collection_address, load_type, requested_trailer_type, priority, booking_reference, expected_return_at, notes, status, export_allocation_id, created_by, created_at, updated_at")
          .eq("week_commencing", weekCommencing)
          .neq("status", "cancelled")
          .order("collection_date", { ascending: true }),
        supabase
          .from("trailers")
          .select("id, trailer_number, trailer_type, compound_position, load_status, departure_date, is_local, operational_status")
          .is("departure_date", null),
        supabase
          .from("export_allocations")
          .select("id, trailer_id, trailer_number, status, request_line_id")
          .in("status", [...EXPORT_ACTIVE_STATUS_QUERY_VALUES]),
        supabase
          .from("delivery_bookings")
          .select("id, trailer_id, status")
          .not("status", "in", DELIVERY_BOOKING_RELEASE_STATUS_QUERY),
        supabase
          .from("compound_waiting_list")
          .select("trailer_id, trailer_number, status")
          .eq("status", "waiting"),
      ]);

      if (lineError) throw new Error(lineError.message);
      if (trailerError) throw new Error(trailerError.message);
      if (allocationError) throw new Error(allocationError.message);
      if (deliveryError) throw new Error(deliveryError.message);
      if (waitingError) throw new Error(waitingError.message);

      const nextLines = ((lineRows ?? []) as Record<string, unknown>[])
        .map(normalizeRequestLine)
        .filter((row): row is TrailerRequestLine => Boolean(row));

      const reservedDeliveryIds = getTrailerIdsReservedByActiveDeliveryBookings(deliveryRows ?? []);
      const deliveryStatusByTrailer = buildActiveDeliveryStatusByTrailerId(deliveryRows ?? []);
      const activeByTrailer = new Map<string, string>();
      const allocations = (allocationRows ?? []) as LinkedAllocation[];
      const linked: Record<string, LinkedAllocation> = {};
      for (const row of allocations) {
        if (row.trailer_id) {
          activeByTrailer.set(row.trailer_id, row.status);
        }
        if (row.request_line_id) {
          linked[row.request_line_id] = row;
        }
      }
      for (const line of nextLines) {
        if (!linked[line.id] && line.export_allocation_id) {
          const byId = allocations.find((row) => row.id === line.export_allocation_id);
          if (byId) {
            linked[line.id] = byId;
          }
        }
      }

      const trailers = (trailerRows ?? []) as AvailableTrailer[];
      const waitingTrailerIds = buildActiveFormalWaitingTrailerIds(trailers, waitingRows ?? []);
      const bays: Record<string, string | null> = {};
      for (const trailer of trailers) {
        bays[trailer.id] = formatTrailerRequestBoardPosition(trailer);
      }

      const available = trailers.filter((trailer) => {
        const activeStatus = activeByTrailer.get(trailer.id) ?? null;
        const commitment = {
          hasActiveAllocation: Boolean(activeStatus),
          hasActiveDelivery: reservedDeliveryIds.has(trailer.id),
          activeExportStatus: activeStatus,
          activeDeliveryStatus: deliveryStatusByTrailer.get(trailer.id) ?? null,
        };
        return isTrailerShownOnTrailerRequestAvailableBoard(trailer, commitment, {
          hasActiveFormalWaiting: waitingTrailerIds.has(trailer.id),
        });
      }).sort((left, right) => (left.trailer_number ?? "").localeCompare(right.trailer_number ?? ""));

      setLines(nextLines);
      setAvailableTrailers(available);
      setAllocationsByLineId(linked);
      setTrailerBayById(bays);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Unable to load Trailer Requests.");
    } finally {
      setIsLoading(false);
    }
  }, [weekCommencing]);

  useEffect(() => {
    queueMicrotask(() => {
      void loadBoard();
    });
  }, [loadBoard]);

  useEffect(() => {
    const refresh = () => {
      void loadBoard();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === COMPOUND_REFRESH_STORAGE_KEY) {
        refresh();
      }
    };
    window.addEventListener("focus", refresh);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("storage", onStorage);
    };
  }, [loadBoard]);

  const postJson = async (url: string, body: Record<string, unknown>) => {
    const token = await getSessionToken();
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
    const payload = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) {
      throw new Error(payload.error || "Request failed.");
    }
    return payload;
  };

  const handleCreate = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsSaving(true);
    setError(null);

    try {
      await postJson("/api/trailer-requests", {
        customer: form.customer,
        weekCommencing,
        collectionDate: form.collectionDate,
        collectionAddress: form.collectionAddress,
        loadType: form.loadType,
        requestedTrailerType: form.requestedTrailerType,
        priority: form.priority,
        quantity: Number(form.quantity),
        bookingReference: form.bookingReference || null,
        expectedReturnAt: form.expectedReturnAt ? new Date(form.expectedReturnAt).toISOString() : null,
        notes: form.notes || null,
      });
      setSuccess(`Created ${form.quantity} outstanding request line${form.quantity === 1 ? "" : "s"}.`);
      setShowCreate(false);
      setForm({ ...EMPTY_FORM, collectionDate: weekCommencing });
      await loadBoard();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Unable to create Trailer Request.");
    } finally {
      setIsSaving(false);
    }
  };

  const allocateToLine = async (line: TrailerRequestLine, trailer: AvailableTrailer) => {
    if (busyLineId || line.status !== "outstanding") {
      return;
    }

    if (requestedTrailerTypeDiffers(line.requested_trailer_type, trailer.trailer_type)) {
      const confirmed = window.confirm(
        `Requested type is ${line.requested_trailer_type}, but ${trailer.trailer_number ?? "this trailer"} is ${trailer.trailer_type}. Assign anyway?`,
      );
      if (!confirmed) {
        return;
      }
    }

    setBusyLineId(line.id);
    setError(null);

    try {
      await postJson("/api/trailer-requests/allocate", {
        requestLineId: line.id,
        trailerId: trailer.id,
      });
      setSuccess(`${trailer.trailer_number ?? "Trailer"} allocated to ${line.customer}.`);
      await loadBoard();
    } catch (allocateError) {
      setError(allocateError instanceof Error ? allocateError.message : "Unable to allocate trailer.");
    } finally {
      setBusyLineId(null);
      setDraggedTrailer(null);
      setDropTargetId(null);
    }
  };

  const handleUnassign = async (line: TrailerRequestLine) => {
    if (busyLineId) return;
    setBusyLineId(line.id);
    setError(null);
    try {
      await postJson("/api/trailer-requests/unassign", { requestLineId: line.id });
      setSuccess("Request returned to outstanding.");
      await loadBoard();
    } catch (unassignError) {
      setError(unassignError instanceof Error ? unassignError.message : "Unable to unassign request.");
    } finally {
      setBusyLineId(null);
    }
  };

  const handleCancel = async (line: TrailerRequestLine) => {
    if (busyLineId) return;
    const confirmed = window.confirm("Cancel this trailer request?");
    if (!confirmed) return;
    setBusyLineId(line.id);
    setError(null);
    try {
      await postJson("/api/trailer-requests/cancel", { requestLineId: line.id });
      setSuccess("Trailer request cancelled.");
      await loadBoard();
    } catch (cancelError) {
      setError(cancelError instanceof Error ? cancelError.message : "Unable to cancel request.");
    } finally {
      setBusyLineId(null);
    }
  };

  const openCreate = () => {
    setForm({
      ...EMPTY_FORM,
      collectionDate: weekCommencing,
    });
    setShowCreate(true);
  };

  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_top_left,_rgba(34,211,238,0.16),_transparent_32%),linear-gradient(135deg,_#020617_0%,_#0f172a_55%,_#111827_100%)] px-4 py-6 text-slate-100 sm:px-6 lg:px-8">
      <div className="mx-auto flex max-w-7xl flex-col gap-6">
        <header className="rounded-3xl border border-white/10 bg-slate-900/70 p-5 shadow-2xl shadow-black/20 backdrop-blur sm:p-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.3em] text-cyan-400">Ferryspeed TrailerHub</p>
              <h1 className="mt-2 text-2xl font-semibold sm:text-3xl">Trailer Requests</h1>
              <p className="mt-2 text-sm text-slate-300">Weekly customer demand. Assign a Compound trailer to create an Export Operation.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={openCreate} className="rounded-2xl bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-400">
                New Trailer Request
              </button>
              <Link href="/dashboard/export-operations" className="rounded-2xl border border-white/10 bg-slate-800 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700">
                Export Operations
              </Link>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setWeekCommencing((current) => shiftWeekCommencing(current, -1))}
              className="rounded-xl border border-white/10 bg-slate-800 px-3 py-2 text-sm font-semibold text-white hover:bg-slate-700"
            >
              Previous week
            </button>
            <p className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-2 text-sm font-semibold text-cyan-100">
              Week commencing {formatWeekCommencingLabel(weekCommencing)}
            </p>
            <button
              type="button"
              onClick={() => setWeekCommencing((current) => shiftWeekCommencing(current, 1))}
              className="rounded-xl border border-white/10 bg-slate-800 px-3 py-2 text-sm font-semibold text-white hover:bg-slate-700"
            >
              Next week
            </button>
            <button
              type="button"
              onClick={() => setWeekCommencing(getWeekCommencing())}
              className="rounded-xl border border-white/10 bg-slate-800 px-3 py-2 text-sm text-slate-200 hover:bg-slate-700"
            >
              This week
            </button>
          </div>
        </header>

        {error ? (
          <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</div>
        ) : null}
        {success ? (
          <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">{success}</div>
        ) : null}

        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { label: "Requested", value: kpis.requested },
            { label: "Allocated", value: kpis.allocated },
            { label: "Outstanding", value: kpis.outstanding },
            { label: "Available Trailers", value: availableTrailers.length },
          ].map((card) => (
            <article key={card.label} className="rounded-2xl border border-white/10 bg-slate-900/70 px-4 py-3">
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">{card.label}</p>
              <p className="mt-1 text-2xl font-semibold text-white">{isLoading ? "—" : card.value}</p>
            </article>
          ))}
        </section>

        <section className="grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(280px,0.9fr)]">
          <div className="rounded-3xl border border-white/10 bg-slate-900/70 p-4">
            <h2 className="text-sm font-semibold uppercase tracking-[0.2em] text-slate-400">Request lines</h2>
            {isLoading ? (
              <p className="mt-4 text-sm text-slate-400">Loading week…</p>
            ) : groups.length === 0 ? (
              <p className="mt-4 text-sm text-slate-400">No trailer requests for this week. Create a weekly request to start planning.</p>
            ) : (
              <div className="mt-4 space-y-5">
                {groups.map((group) => (
                  <section key={group.customer} className="rounded-2xl border border-white/10 bg-slate-950/50 p-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h3 className="text-lg font-semibold text-white">{group.customer}</h3>
                      <p className="text-xs text-slate-400">
                        Requested {group.requested} | Allocated {group.allocated} | Outstanding {group.outstanding}
                      </p>
                    </div>
                    <div className="mt-3 space-y-3">
                      {group.days.map((day) => (
                        <div key={`${group.customer}-${day.collectionDate}`}>
                          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-cyan-300">{day.label}</p>
                          <div className="space-y-2">
                            {day.lines.map((line) => {
                              const allocation = allocationsByLineId[line.id];
                              const trailerId = allocation?.trailer_id;
                              const bay = trailerId ? trailerBayById[trailerId] : null;
                              const isOutstanding = line.status === "outstanding";
                              const isDropTarget = dropTargetId === line.id && Boolean(draggedTrailer);
                              const unassignable = canUnassignTrailerRequest({
                                requestStatus: line.status,
                                allocationStatus: allocation?.status,
                              });
                              const cancellable = canCancelTrailerRequest({
                                requestStatus: line.status,
                                allocationStatus: allocation?.status,
                              });

                              return (
                                <article
                                  key={line.id}
                                  onDragOver={(event) => {
                                    if (!isOutstanding || !draggedTrailer || busyLineId) return;
                                    event.preventDefault();
                                    setDropTargetId(line.id);
                                  }}
                                  onDragLeave={() => {
                                    if (dropTargetId === line.id) setDropTargetId(null);
                                  }}
                                  onDrop={(event) => {
                                    event.preventDefault();
                                    if (!isOutstanding || !draggedTrailer || busyLineId) return;
                                    void allocateToLine(line, draggedTrailer);
                                  }}
                                  className={`rounded-xl border px-3 py-2 ${
                                    isOutstanding
                                      ? isDropTarget
                                        ? "border-emerald-400 bg-emerald-500/15 ring-2 ring-emerald-400"
                                        : "border-amber-400/40 bg-amber-500/10"
                                      : "border-cyan-500/30 bg-slate-900/80"
                                  }`}
                                >
                                  <div className="flex flex-wrap items-start justify-between gap-2">
                                    <div>
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                                          isOutstanding
                                            ? "border-amber-400/40 bg-amber-500/20 text-amber-100"
                                            : "border-cyan-400/40 bg-cyan-500/20 text-cyan-100"
                                        }`}>
                                          {isOutstanding ? "Outstanding" : "Allocated"}
                                        </span>
                                        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${getExportAllocationPriorityClasses(line.priority)}`}>
                                          {getExportAllocationPriorityLabel(line.priority)}
                                        </span>
                                      </div>
                                      {isOutstanding ? (
                                        <p className="mt-1 text-sm font-semibold text-white">Needs trailer</p>
                                      ) : (
                                        <p className="mt-1 text-sm font-semibold text-white">
                                          {allocation?.trailer_number ?? "Assigned trailer"}
                                          {bay ? <span className="ml-2 text-xs font-normal text-slate-300">{bay}</span> : null}
                                        </p>
                                      )}
                                      <p className="mt-1 text-xs text-slate-400">
                                        {line.load_type} · {line.requested_trailer_type}
                                        {line.booking_reference ? ` · ${line.booking_reference}` : ""}
                                      </p>
                                      <p className="text-xs text-slate-500">{line.collection_address}</p>
                                    </div>
                                    <div className="flex flex-wrap gap-2">
                                      {allocation?.id ? (
                                        <Link
                                          href={`/dashboard/export-operations/${allocation.id}`}
                                          className="rounded-lg border border-white/10 bg-slate-800 px-2 py-1 text-xs font-semibold text-white hover:bg-slate-700"
                                        >
                                          Open Export
                                        </Link>
                                      ) : null}
                                      {unassignable ? (
                                        <button
                                          type="button"
                                          disabled={busyLineId === line.id}
                                          onClick={() => void handleUnassign(line)}
                                          className="rounded-lg border border-white/10 bg-slate-800 px-2 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
                                        >
                                          Unassign
                                        </button>
                                      ) : null}
                                      {cancellable ? (
                                        <button
                                          type="button"
                                          disabled={busyLineId === line.id}
                                          onClick={() => void handleCancel(line)}
                                          className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-xs font-semibold text-rose-100 hover:bg-rose-500/20 disabled:opacity-50"
                                        >
                                          Cancel
                                        </button>
                                      ) : null}
                                    </div>
                                  </div>
                                  {isOutstanding ? (
                                    <p className={`mt-2 text-[11px] ${isDropTarget ? "font-semibold text-emerald-200" : "text-slate-500"}`}>
                                      {busyLineId === line.id ? "Allocating…" : "Drop an available trailer here"}
                                    </p>
                                  ) : null}
                                </article>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            )}
          </div>

          <aside className="rounded-3xl border border-white/10 bg-slate-900/70 p-4">
            <h2 className="text-sm font-semibold uppercase tracking-[0.2em] text-slate-400">Available Trailers</h2>
            <p className="mt-1 text-xs text-slate-500">Empty Compound and Awaiting Position trailers that can take a new Export allocation.</p>
            {isLoading ? (
              <p className="mt-4 text-sm text-slate-400">Loading trailers…</p>
            ) : availableTrailers.length === 0 ? (
              <p className="mt-4 text-sm text-slate-400">No Compound trailers are currently available for assignment.</p>
            ) : (
              <div className="mt-3 space-y-2">
                {availableTrailers.map((trailer) => (
                  <article
                    key={trailer.id}
                    draggable={!busyLineId}
                    onDragStart={() => setDraggedTrailer(trailer)}
                    onDragEnd={() => {
                      setDraggedTrailer(null);
                      setDropTargetId(null);
                    }}
                    className={`cursor-grab rounded-xl border border-white/10 bg-slate-950/70 px-3 py-2 active:cursor-grabbing ${
                      draggedTrailer?.id === trailer.id ? "ring-2 ring-cyan-400" : ""
                    } ${busyLineId ? "opacity-50" : ""}`}
                  >
                    <p className="text-sm font-semibold text-white">{trailer.trailer_number ?? "Unknown trailer"}</p>
                    <p className="text-xs text-slate-400">
                      {formatTrailerRequestBoardPosition(trailer)}
                      {trailer.trailer_type ? ` · ${trailer.trailer_type}` : ""}
                      {trailer.load_status ? ` · ${trailer.load_status}` : ""}
                    </p>
                  </article>
                ))}
              </div>
            )}
          </aside>
        </section>
      </div>

      {showCreate ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/70 p-4 pt-10">
          <form onSubmit={(event) => void handleCreate(event)} className="w-full max-w-2xl rounded-3xl border border-white/10 bg-slate-900 p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-xl font-semibold text-white">New Trailer Request</h2>
                <p className="mt-1 text-sm text-slate-400">
                  Quantity creates individual outstanding lines for week commencing {formatWeekCommencingLabel(weekCommencing)}.
                </p>
              </div>
              <button type="button" onClick={() => setShowCreate(false)} className="rounded-xl border border-white/10 px-3 py-1 text-sm text-slate-300">
                Close
              </button>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="text-sm text-slate-300">
                Customer
                <input required value={form.customer} onChange={(event) => setForm((current) => ({ ...current, customer: event.target.value }))} className="mt-1 w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white" />
              </label>
              <label className="text-sm text-slate-300">
                Quantity
                <input
                  required
                  type="number"
                  min={1}
                  max={TRAILER_REQUEST_MAX_QUANTITY}
                  value={form.quantity}
                  onChange={(event) => setForm((current) => ({ ...current, quantity: Number(event.target.value) }))}
                  className="mt-1 w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white"
                />
              </label>
              <label className="text-sm text-slate-300">
                Collection Date
                <input
                  required
                  type="date"
                  min={weekCommencing}
                  max={weekEndDate(weekCommencing)}
                  value={form.collectionDate}
                  onChange={(event) => setForm((current) => ({ ...current, collectionDate: event.target.value }))}
                  className="mt-1 w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white"
                />
              </label>
              <label className="text-sm text-slate-300">
                Priority
                <select value={form.priority} onChange={(event) => setForm((current) => ({ ...current, priority: event.target.value as ExportAllocationPriority }))} className="mt-1 w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white">
                  <option value="low">Low</option>
                  <option value="normal">Normal</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
              </label>
              <label className="sm:col-span-2 text-sm text-slate-300">
                Collection Address
                <input required value={form.collectionAddress} onChange={(event) => setForm((current) => ({ ...current, collectionAddress: event.target.value }))} className="mt-1 w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white" />
              </label>
              <label className="text-sm text-slate-300">
                Load Type
                <input required value={form.loadType} onChange={(event) => setForm((current) => ({ ...current, loadType: event.target.value }))} className="mt-1 w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white" />
              </label>
              <label className="text-sm text-slate-300">
                Requested Trailer Type
                <input
                  required
                  list="trailer-request-types"
                  value={form.requestedTrailerType}
                  onChange={(event) => setForm((current) => ({ ...current, requestedTrailerType: event.target.value }))}
                  className="mt-1 w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white"
                />
                <datalist id="trailer-request-types">
                  {TRAILER_REQUEST_TYPE_SUGGESTIONS.map((type) => (
                    <option key={type} value={type} />
                  ))}
                </datalist>
              </label>
              <label className="text-sm text-slate-300">
                Booking / Reference
                <input value={form.bookingReference} onChange={(event) => setForm((current) => ({ ...current, bookingReference: event.target.value }))} className="mt-1 w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white" />
              </label>
              <label className="text-sm text-slate-300">
                Expected Return
                <input type="datetime-local" value={form.expectedReturnAt} onChange={(event) => setForm((current) => ({ ...current, expectedReturnAt: event.target.value }))} className="mt-1 w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white" />
              </label>
              <label className="sm:col-span-2 text-sm text-slate-300">
                Notes
                <textarea value={form.notes} onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))} rows={3} className="mt-1 w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white" />
              </label>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setShowCreate(false)} className="rounded-xl border border-white/10 px-4 py-2 text-sm text-slate-200">
                Cancel
              </button>
              <button type="submit" disabled={isSaving} className="rounded-xl bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50">
                {isSaving ? "Creating…" : "Create request lines"}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </main>
  );
}
