"use client";

import type { VesselReceptionDestination, VesselReceptionLoadStatus } from "@/lib/vessel-operations";

export type BulkReceptionFormState = {
  destination: Exclude<VesselReceptionDestination, "local">;
  loadStatus: VesselReceptionLoadStatus;
};

type BulkConfirmReceptionModalProps = {
  error: string | null;
  formState: BulkReceptionFormState;
  isOpen: boolean;
  isSubmitting: boolean;
  selectedCount: number;
  onClose: () => void;
  onConfirm: () => Promise<unknown>;
  onFieldChange: <K extends keyof BulkReceptionFormState>(field: K, value: BulkReceptionFormState[K]) => void;
};

export function BulkConfirmReceptionModal({
  error,
  formState,
  isOpen,
  isSubmitting,
  selectedCount,
  onClose,
  onConfirm,
  onFieldChange,
}: BulkConfirmReceptionModalProps) {
  if (!isOpen) {
    return null;
  }

  const destinationLabel = formState.destination === "compound" ? "Compound" : "Waiting Compound";

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/80 px-3 py-4 sm:items-center sm:px-4 sm:py-6" role="dialog" aria-modal="true">
      <div className="w-full max-w-lg rounded-3xl border border-white/10 bg-slate-900 p-5 shadow-2xl shadow-black/40 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-sm font-semibold uppercase tracking-[0.3em] text-cyan-400">Bulk Confirm Reception</p>
            <h2 className="mt-2 text-2xl font-semibold text-white">Confirm {selectedCount} Trailer{selectedCount === 1 ? "" : "s"}</h2>
            <p className="mt-2 text-sm text-slate-300">
              {destinationLabel} · {formState.loadStatus || "Choose load status"}
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-2xl border border-white/10 bg-slate-800 px-3 py-2 text-sm font-semibold text-white hover:bg-slate-700" disabled={isSubmitting}>
            Cancel
          </button>
        </div>

        {error ? <div className="mt-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</div> : null}

        <div className="mt-5 grid gap-4">
          <fieldset className="space-y-2">
            <legend className="text-sm text-slate-200">Destination</legend>
            <label className="flex min-h-12 items-center gap-3 rounded-2xl border border-white/10 bg-slate-950/80 px-4 py-3 text-sm text-white">
              <input
                type="radio"
                name="bulk-destination"
                checked={formState.destination === "compound"}
                onChange={() => onFieldChange("destination", "compound")}
                disabled={isSubmitting}
              />
              Compound
            </label>
            <label className="flex min-h-12 items-center gap-3 rounded-2xl border border-white/10 bg-slate-950/80 px-4 py-3 text-sm text-white">
              <input
                type="radio"
                name="bulk-destination"
                checked={formState.destination === "hold"}
                onChange={() => onFieldChange("destination", "hold")}
                disabled={isSubmitting}
              />
              Waiting Compound
            </label>
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="text-sm text-slate-200">Load</legend>
            <label className="flex min-h-12 items-center gap-3 rounded-2xl border border-white/10 bg-slate-950/80 px-4 py-3 text-sm text-white">
              <input
                type="radio"
                name="bulk-load"
                checked={formState.loadStatus === "Empty"}
                onChange={() => onFieldChange("loadStatus", "Empty")}
                disabled={isSubmitting}
              />
              Empty
            </label>
            <label className="flex min-h-12 items-center gap-3 rounded-2xl border border-white/10 bg-slate-950/80 px-4 py-3 text-sm text-white">
              <input
                type="radio"
                name="bulk-load"
                checked={formState.loadStatus === "Loaded"}
                onChange={() => onFieldChange("loadStatus", "Loaded")}
                disabled={isSubmitting}
              />
              Loaded
            </label>
          </fieldset>
        </div>

        <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-12 rounded-2xl border border-white/10 bg-slate-800 px-4 py-3 text-sm font-semibold text-white hover:bg-slate-700"
            disabled={isSubmitting}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void onConfirm()}
            className="min-h-12 rounded-2xl bg-emerald-500 px-4 py-3 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-60"
            disabled={isSubmitting || !formState.loadStatus}
          >
            {isSubmitting ? "Confirming..." : `Confirm ${selectedCount} Trailer${selectedCount === 1 ? "" : "s"}`}
          </button>
        </div>
      </div>
    </div>
  );
}
