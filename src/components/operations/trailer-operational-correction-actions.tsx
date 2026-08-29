"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { resolveAuditOperatorName } from "@/lib/trailer-audit-log";
import {
  convertTrailerToLocal,
  correctTrailerLoadStatus,
  normalizePhysicalLoadStatus,
  oppositePhysicalLoadStatus,
  TrailerOperationalCorrectionError,
  type PhysicalLoadStatus,
} from "@/lib/operations/trailer-operational-corrections";

export type TrailerOperationalCorrectionTarget = {
  id: string;
  trailer_number?: string | null;
  load_status?: string | null;
  is_local?: boolean | null;
  compound_position?: string | null;
};

type DialogKind = "load" | "local" | null;

const buttonClass =
  "rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50";
const primaryButtonClass =
  "rounded-2xl bg-cyan-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-cyan-500 disabled:cursor-not-allowed disabled:opacity-50";

export function TrailerOperationalCorrectionActions({
  trailer,
  canAct,
  showConvertToLocal = true,
  onSuccess,
  className,
}: {
  trailer: TrailerOperationalCorrectionTarget;
  canAct: boolean;
  showConvertToLocal?: boolean;
  onSuccess?: (kind: "load" | "local") => void | Promise<void>;
  className?: string;
}) {
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const nextLoadStatus = oppositePhysicalLoadStatus(trailer.load_status);
  const currentLoad = (trailer.load_status ?? "Unknown").trim() || "Unknown";
  const isLocal = trailer.is_local === true;
  const trailerNumber = trailer.trailer_number ?? "Trailer";

  const closeDialog = () => {
    if (busy) {
      return;
    }
    setDialog(null);
    setReason("");
    setError(null);
  };

  const runLoadStatus = async () => {
    if (!nextLoadStatus) {
      setError("Load status must be Empty or Loaded before it can be corrected.");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const operatorName = await resolveAuditOperatorName();
      await correctTrailerLoadStatus(supabase, {
        trailerId: trailer.id,
        expectedCurrent: normalizePhysicalLoadStatus(trailer.load_status) ?? currentLoad,
        newLoadStatus: nextLoadStatus,
        reason,
        performedBy: operatorName,
      });
      setDialog(null);
      setReason("");
      await onSuccess?.("load");
    } catch (err) {
      const message =
        err instanceof TrailerOperationalCorrectionError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Unable to correct load status.";
      setError(message);
    } finally {
      setBusy(false);
    }
  };

  const runConvertToLocal = async () => {
    setBusy(true);
    setError(null);
    try {
      const operatorName = await resolveAuditOperatorName();
      await convertTrailerToLocal(supabase, {
        trailerId: trailer.id,
        reason,
        performedBy: operatorName,
      });
      setDialog(null);
      setReason("");
      await onSuccess?.("local");
    } catch (err) {
      const message =
        err instanceof TrailerOperationalCorrectionError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Unable to convert trailer to Local.";
      setError(message);
    } finally {
      setBusy(false);
    }
  };

  if (!canAct) {
    return null;
  }

  return (
    <div className={className}>
      <p className="text-xs font-semibold uppercase tracking-[0.24em] text-slate-500">Operational Actions</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => {
            setError(null);
            setDialog("load");
          }}
          disabled={!nextLoadStatus}
          className={buttonClass}
        >
          {nextLoadStatus === "Loaded" ? "Mark Loaded" : nextLoadStatus === "Empty" ? "Mark Empty" : "Change Load Status"}
        </button>
        {showConvertToLocal && !isLocal ? (
          <button
            type="button"
            onClick={() => {
              setError(null);
              setDialog("local");
            }}
            className={buttonClass}
          >
            Change to Local
          </button>
        ) : null}
      </div>

      {dialog ? (
        <div className="fixed inset-0 z-[90] flex items-end justify-center bg-slate-950/70 p-4 backdrop-blur-sm sm:items-center" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-3xl border border-slate-200 bg-white p-5 text-slate-900 shadow-2xl">
            {dialog === "load" ? (
              <>
                <h3 className="text-lg font-semibold">Change Load Status</h3>
                <dl className="mt-4 grid gap-2 text-sm">
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500">Trailer</dt>
                    <dd className="font-semibold">{trailerNumber}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500">Current</dt>
                    <dd className="font-semibold">{currentLoad}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500">New</dt>
                    <dd className="font-semibold">{nextLoadStatus ?? "—"}</dd>
                  </div>
                </dl>
                <p className="mt-3 text-sm text-slate-600">
                  Change {trailerNumber} from {currentLoad} to {nextLoadStatus}?
                </p>
              </>
            ) : (
              <>
                <h3 className="text-lg font-semibold">Change to Local</h3>
                <dl className="mt-4 grid gap-2 text-sm">
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500">Trailer</dt>
                    <dd className="font-semibold">{trailerNumber}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500">Current classification</dt>
                    <dd className="font-semibold">Fleet</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500">Current bay</dt>
                    <dd className="font-semibold">{trailer.compound_position?.trim() || "None"}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500">Load status</dt>
                    <dd className="font-semibold">{currentLoad}</dd>
                  </div>
                </dl>
                <p className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  This trailer will be removed from Compound inventory and its bay will be released.
                </p>
              </>
            )}

            <label className="mt-4 block text-sm font-medium text-slate-700">
              Correction reason (optional)
              <textarea
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                className="mt-1 min-h-20 w-full rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none"
                maxLength={400}
                placeholder="Short operational note"
              />
            </label>

            {error ? (
              <p className="mt-3 rounded-2xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800" role="alert">
                {error}
              </p>
            ) : null}

            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" onClick={closeDialog} disabled={busy} className={buttonClass}>
                Cancel
              </button>
              {dialog === "load" ? (
                <button type="button" onClick={() => void runLoadStatus()} disabled={busy || !nextLoadStatus} className={primaryButtonClass}>
                  {busy ? "Saving..." : "Confirm"}
                </button>
              ) : (
                <button type="button" onClick={() => void runConvertToLocal()} disabled={busy} className={primaryButtonClass}>
                  {busy ? "Saving..." : "Confirm Change to Local"}
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function loadStatusActionLabel(loadStatus?: string | null): string {
  const next = oppositePhysicalLoadStatus(loadStatus);
  if (next === "Loaded") {
    return "Mark Loaded";
  }
  if (next === "Empty") {
    return "Mark Empty";
  }
  return "Change Load Status";
}

export type { PhysicalLoadStatus };
