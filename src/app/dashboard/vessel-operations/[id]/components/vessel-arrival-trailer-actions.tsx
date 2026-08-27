import Link from "next/link";

type VesselArrivalTrailerActionsProps = {
  actioningTrailerId?: string | null;
  assignedPosition?: string | null;
  canConfirmReception: boolean;
  canMarkArrived: boolean;
  canStartInspection: boolean;
  canUndoArrived: boolean;
  canViewInspection: boolean;
  inspectionHref: string;
  isReceived: boolean;
  trailerId: string;
  onConfirmReception: () => void;
  onMarkArrived: () => void;
  onOpenHistory: () => void;
  onUndoArrived: () => void;
};

export function VesselArrivalTrailerActions({
  actioningTrailerId,
  assignedPosition,
  canConfirmReception,
  canMarkArrived,
  canStartInspection,
  canUndoArrived,
  canViewInspection,
  inspectionHref,
  isReceived,
  trailerId,
  onConfirmReception,
  onMarkArrived,
  onOpenHistory,
  onUndoArrived,
}: VesselArrivalTrailerActionsProps) {
  const isActioning = actioningTrailerId === trailerId;

  return (
    <div className="flex flex-col gap-2 lg:min-w-56">
      {canMarkArrived ? (
        <button
          type="button"
          onClick={onMarkArrived}
          disabled={isActioning}
          className="rounded-2xl bg-cyan-500 px-5 py-4 text-lg font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-60"
        >
          {isActioning ? "Updating..." : "Mark Arrived"}
        </button>
      ) : null}

      {canConfirmReception ? (
        <button
          type="button"
          onClick={onConfirmReception}
          disabled={isActioning}
          className="rounded-2xl bg-emerald-500 px-5 py-4 text-lg font-semibold text-emerald-950 hover:bg-emerald-400 disabled:opacity-60"
        >
          Confirm Reception
        </button>
      ) : null}

      {canStartInspection ? (
        <Link
          href={inspectionHref}
          className="rounded-2xl bg-cyan-500 px-5 py-4 text-center text-lg font-semibold text-slate-950 hover:bg-cyan-400"
        >
          Inspection
        </Link>
      ) : null}

      <details className="group rounded-2xl border border-white/10 bg-slate-950/60">
        <summary className="cursor-pointer list-none px-4 py-3 text-sm font-semibold text-slate-100 marker:content-none">More Actions</summary>
        <div className="flex flex-col gap-2 border-t border-white/10 px-3 pb-3 pt-2">
          {canUndoArrived ? (
            <button
              type="button"
              onClick={onUndoArrived}
              disabled={isActioning}
              className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-left text-xs font-semibold text-amber-100 hover:bg-amber-500/20 disabled:opacity-60"
            >
              {isActioning ? "Reverting..." : "Undo Arrived"}
            </button>
          ) : null}

          {canViewInspection ? (
            <Link
              href={inspectionHref}
              className="rounded-xl border border-white/10 bg-slate-800 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-700"
            >
              View Inspection
            </Link>
          ) : null}

          <button
            type="button"
            onClick={onOpenHistory}
            className="rounded-xl border border-white/10 bg-slate-800 px-3 py-2 text-left text-xs font-semibold text-white hover:bg-slate-700"
          >
            History
          </button>
        </div>
      </details>

      {isReceived ? (
        <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100">
          <p className="font-semibold">Received</p>
          <p className="mt-1 text-emerald-200">
            {assignedPosition ? `Compound Position: ${assignedPosition}` : "Local Trailer"}
          </p>
        </div>
      ) : null}
    </div>
  );
}
