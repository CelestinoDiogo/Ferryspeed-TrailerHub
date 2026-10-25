"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { insuranceDamageReportPath } from "@/lib/operations/insurance-damage-report";
import { supabase } from "@/lib/supabase";
import { formatVesselDateTime } from "@/lib/vessel-operations";

type PendingInsuranceReport = {
  id: string;
  vesselTrailerId: string;
  vesselOperationId: string;
  trailerNumber: string;
  vesselName: string;
  updatedAt: string;
  updatedBy: string | null;
};

export default function PendingInsuranceSignaturesPage() {
  const [reports, setReports] = useState<PendingInsuranceReport[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      const reportResult = await supabase
        .from("insurance_damage_reports")
        .select("id, vessel_trailer_id, vessel_operation_id, updated_at, updated_by")
        .eq("status", "pending_signature")
        .order("updated_at", { ascending: false });

      if (cancelled) {
        return;
      }

      if (reportResult.error || !reportResult.data) {
        setError("Pending insurance reports could not be loaded.");
        setIsLoading(false);
        return;
      }

      const trailerIds = reportResult.data.map((report) => report.vessel_trailer_id);
      const operationIds = [...new Set(reportResult.data.map((report) => report.vessel_operation_id))];
      const [trailersResult, operationsResult] = await Promise.all([
        trailerIds.length
          ? supabase.from("vessel_operation_trailers").select("id, trailer_number").in("id", trailerIds)
          : Promise.resolve({ data: [], error: null }),
        operationIds.length
          ? supabase.from("vessel_operations").select("id, vessel_name").in("id", operationIds)
          : Promise.resolve({ data: [], error: null }),
      ]);

      if (cancelled) {
        return;
      }

      if (trailersResult.error || operationsResult.error || !trailersResult.data || !operationsResult.data) {
        setError("Pending insurance reports could not be loaded.");
        setIsLoading(false);
        return;
      }

      const trailerNumbers = new Map(trailersResult.data.map((trailer) => [trailer.id, trailer.trailer_number ?? "Trailer"]));
      const vesselNames = new Map(operationsResult.data.map((operation) => [operation.id, operation.vessel_name ?? "Vessel"]));
      setReports(reportResult.data.map((report) => ({
        id: report.id,
        vesselTrailerId: report.vessel_trailer_id,
        vesselOperationId: report.vessel_operation_id,
        trailerNumber: trailerNumbers.get(report.vessel_trailer_id) ?? "Trailer",
        vesselName: vesselNames.get(report.vessel_operation_id) ?? "Vessel",
        updatedAt: report.updated_at,
        updatedBy: report.updated_by,
      })));
      setIsLoading(false);
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_top_left,_rgba(34,211,238,0.16),_transparent_32%),linear-gradient(135deg,_#020617_0%,_#0f172a_55%,_#111827_100%)] px-4 py-6 text-slate-100 sm:px-6 lg:px-8">
      <div className="mx-auto flex max-w-5xl flex-col gap-6">
        <header className="rounded-3xl border border-white/10 bg-slate-900/70 p-5">
          <p className="text-sm font-semibold uppercase tracking-[0.3em] text-amber-300">Vessel Operations</p>
          <h1 className="mt-2 text-2xl font-semibold sm:text-3xl">Pending Signature</h1>
          <p className="mt-2 text-sm text-slate-300">Insurance damage reports saved without a signature. Opening one does not change the inspection.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href="/dashboard/vessel-operations" className="rounded-2xl border border-white/10 bg-slate-800 px-4 py-2 text-sm font-semibold text-white">
              Back to Vessel Operations
            </Link>
            <Link href="/dashboard/vessel-operations/damage-reports" className="rounded-2xl border border-cyan-400/30 bg-cyan-500/15 px-4 py-2 text-sm font-semibold text-cyan-100">
              Damage Reports History
            </Link>
          </div>
        </header>
        {error ? <p className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-100">{error}</p> : null}
        <section className="rounded-3xl border border-white/10 bg-slate-900/70 p-5" aria-label="Pending Signature list">
          {isLoading ? <p className="text-sm text-slate-300">Loading pending insurance reports...</p> : null}
          {!isLoading && reports.length === 0 ? <p className="text-sm text-slate-300">No insurance reports are waiting for signature.</p> : null}
          <ul className="space-y-3">
            {reports.map((report) => (
              <li key={report.id} className="rounded-2xl border border-white/10 bg-slate-950/60 p-4">
                <p className="text-lg font-semibold text-white">{report.trailerNumber}</p>
                <p className="mt-1 text-sm text-slate-300">{report.vesselName}</p>
                <p className="mt-1 text-xs text-slate-400">Saved {formatVesselDateTime(report.updatedAt)}{report.updatedBy ? ` by ${report.updatedBy}` : ""}</p>
                <Link
                  href={insuranceDamageReportPath(report.vesselOperationId, report.vesselTrailerId)}
                  className="mt-3 inline-flex rounded-2xl bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950"
                >
                  Reopen report
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </main>
  );
}
