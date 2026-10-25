"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { insuranceDamageReportPath } from "@/lib/operations/insurance-damage-report";
import { filterSignedInsuranceReports } from "@/lib/operations/insurance-report-history";
import { supabase } from "@/lib/supabase";
import { formatVesselDateTime } from "@/lib/vessel-operations";

type SignedInsuranceReport = {
  id: string;
  vesselTrailerId: string;
  vesselOperationId: string;
  trailerNumber: string;
  vesselName: string;
  reportReference: string;
  signerName: string;
  signedAt: string | null;
};

export default function DamageReportsHistoryPage() {
  const [reports, setReports] = useState<SignedInsuranceReport[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [trailerQuery, setTrailerQuery] = useState("");
  const [vesselQuery, setVesselQuery] = useState("");
  const [dateQuery, setDateQuery] = useState("");
  const [statusQuery, setStatusQuery] = useState("signed");

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      const reportResult = await supabase
        .from("insurance_damage_reports")
        .select("id, vessel_trailer_id, vessel_operation_id, report_reference, signer_name, signed_at")
        .eq("status", "signed")
        .order("signed_at", { ascending: false });

      if (cancelled) {
        return;
      }

      if (reportResult.error || !reportResult.data) {
        setError("Signed insurance reports could not be loaded.");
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
        setError("Signed insurance reports could not be loaded.");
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
        reportReference: report.report_reference ?? "Not recorded",
        signerName: report.signer_name ?? "Not recorded",
        signedAt: report.signed_at,
      })));
      setIsLoading(false);
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const visibleReports = useMemo(
    () => filterSignedInsuranceReports(reports, {
      trailer: trailerQuery,
      vessel: vesselQuery,
      date: dateQuery,
      status: statusQuery,
    }),
    [dateQuery, reports, statusQuery, trailerQuery, vesselQuery],
  );

  const download = async (report: SignedInsuranceReport) => {
    setDownloadError(null);
    const { data } = await supabase.auth.getSession();
    const accessToken = data.session?.access_token;
    if (!accessToken) {
      setDownloadError("Sign in again before downloading this insurance report.");
      return;
    }

    const response = await fetch(`/api/vessel-operations/${report.vesselOperationId}/insurance-damage/pdf?vesselTrailerId=${encodeURIComponent(report.vesselTrailerId)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) {
      setDownloadError("The insurance PDF could not be downloaded.");
      return;
    }

    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${report.reportReference}.pdf`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_top_left,_rgba(34,211,238,0.16),_transparent_32%),linear-gradient(135deg,_#020617_0%,_#0f172a_55%,_#111827_100%)] px-4 py-6 text-slate-100 sm:px-6 lg:px-8">
      <div className="mx-auto flex max-w-5xl flex-col gap-6">
        <header className="rounded-3xl border border-white/10 bg-slate-900/70 p-5">
          <p className="text-sm font-semibold uppercase tracking-[0.3em] text-cyan-300">Vessel Operations</p>
          <h1 className="mt-2 text-2xl font-semibold sm:text-3xl">Damage Reports History</h1>
          <p className="mt-2 text-sm text-slate-300">Signed insurance damage reports. Opening or downloading one does not change the inspection.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href="/dashboard/vessel-operations" className="rounded-2xl border border-white/10 bg-slate-800 px-4 py-2 text-sm font-semibold text-white">
              Back to Vessel Operations
            </Link>
            <Link href="/dashboard/vessel-operations/pending-signatures" className="rounded-2xl border border-amber-400/30 bg-amber-500/15 px-4 py-2 text-sm font-semibold text-amber-100">
              Pending Signature
            </Link>
          </div>
        </header>
        {error ? <p className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-100">{error}</p> : null}
        {downloadError ? <p className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-100">{downloadError}</p> : null}
        <section className="rounded-3xl border border-white/10 bg-slate-900/70 p-5" aria-label="Damage Reports History">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="text-sm">
              Trailer
              <input value={trailerQuery} onChange={(event) => setTrailerQuery(event.target.value)} className="mt-1 w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white" />
            </label>
            <label className="text-sm">
              Vessel
              <input value={vesselQuery} onChange={(event) => setVesselQuery(event.target.value)} className="mt-1 w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white" />
            </label>
            <label className="text-sm">
              Date
              <input type="date" value={dateQuery} onChange={(event) => setDateQuery(event.target.value)} className="mt-1 w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white" />
            </label>
            <label className="text-sm">
              Status
              <select value={statusQuery} onChange={(event) => setStatusQuery(event.target.value)} className="mt-1 w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white">
                <option value="signed">Signed</option>
                <option value="pending_signature">Pending Signature</option>
              </select>
            </label>
          </div>
          {statusQuery === "pending_signature" ? (
            <p className="mt-4 text-sm text-slate-300">
              Pending Signature reports stay on their own page.
              {" "}
              <Link href="/dashboard/vessel-operations/pending-signatures" className="font-semibold text-amber-200">Open Pending Signature</Link>
            </p>
          ) : null}
          {isLoading ? <p className="mt-4 text-sm text-slate-300">Loading signed insurance reports...</p> : null}
          {!isLoading && statusQuery !== "pending_signature" && visibleReports.length === 0 ? (
            <p className="mt-4 text-sm text-slate-300">No signed insurance reports match this search.</p>
          ) : null}
          <ul className="mt-4 space-y-3">
            {visibleReports.map((report) => (
              <li key={report.id} className="rounded-2xl border border-white/10 bg-slate-950/60 p-4">
                <p className="text-lg font-semibold text-white">{report.trailerNumber}</p>
                <p className="mt-1 text-sm text-slate-300">{report.vesselName}</p>
                <p className="mt-1 text-xs text-slate-400">{report.reportReference} · Signed {report.signedAt ? formatVesselDateTime(report.signedAt) : "Not recorded"} by {report.signerName}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Link href={insuranceDamageReportPath(report.vesselOperationId, report.vesselTrailerId)} className="rounded-2xl bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950">
                    Open report
                  </Link>
                  <button type="button" onClick={() => void download(report)} className="rounded-2xl border border-white/10 px-4 py-2 text-sm font-semibold text-white">
                    Download PDF
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </main>
  );
}
