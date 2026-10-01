"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { PrintButton } from "@/components/print/print-button";
import { StandardReportShell } from "@/components/print/standard-report-shell";
import { loadVesselTrailerChecksReport, type VesselTrailerChecksReport } from "@/lib/reports/vessel-trailer-checks-report";
import { supabase } from "@/lib/supabase";
import { formatVesselDateTime } from "@/lib/vessel-operations";
import { VesselPrintStyles } from "../../print/print-styles";

export default function VesselTrailerChecksPrintPage() {
  const params = useParams();
  const operationId = typeof params?.id === "string" ? params.id : "";
  const [report, setReport] = useState<VesselTrailerChecksReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (!operationId) {
      setError("Invalid vessel operation.");
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    void loadVesselTrailerChecksReport(supabase, operationId)
      .then((nextReport) => {
        if (!cancelled) {
          setReport(nextReport);
        }
      })
      .catch((loadError: unknown) => {
        console.error("Unable to load trailer checks print report:", loadError);
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : "Unable to load trailer checks report.");
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [operationId]);

  if (isLoading) {
    return (
      <main className="min-h-screen bg-slate-100 px-4 py-6 text-slate-900">
        <p className="text-sm text-slate-600">Loading trailer checks report...</p>
      </main>
    );
  }

  if (!report) {
    return (
      <main className="min-h-screen bg-slate-100 px-4 py-6 text-slate-900">
        <h1 className="text-2xl font-semibold">Trailer Checks Report</h1>
        <p className="mt-3 text-sm text-rose-700">{error ?? "Unable to load trailer checks report."}</p>
      </main>
    );
  }

  const printedAt = formatVesselDateTime(new Date().toISOString());
  const { counters, operation } = report;

  return (
    <main className="min-h-screen bg-slate-100 px-4 py-6 text-slate-900 sm:px-6">
      <VesselPrintStyles />
      <div className="mx-auto flex max-w-6xl flex-col gap-4">
        <div className="screen-only flex flex-wrap gap-2">
          <Link href={`/dashboard/vessel-operations/${operation.id}/trailer-checks`} className="rounded-2xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-50">
            Back
          </Link>
          <PrintButton label="Print Report" className="border-slate-300 bg-slate-900 text-white hover:bg-slate-800" />
        </div>
        <StandardReportShell
          title="Trailer Checks Report"
          subtitle={`${operation.vesselName?.trim() || "Unnamed vessel"}${operation.sailingReference ? ` — ${operation.sailingReference}` : ""}`}
          printedAt={printedAt}
          totalRecords={counters.totalTrailers}
          className="vessel-print-report mx-auto w-full max-w-5xl rounded-[28px] border border-slate-200 bg-white p-6 shadow-sm"
        >
          <section className="avoid-print-break mt-6 grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
            <Summary label="Total Trailers" value={counters.totalTrailers} />
            <Summary label="Checked" value={counters.checked} />
            <Summary label="Not Checked" value={counters.notChecked} />
            <Summary label="With Temperature" value={counters.withTemperature} />
            <Summary label="With Damage" value={counters.withDamage} />
            <Summary label="With Photos" value={counters.withPhotos} />
          </section>
          <section className="mt-8">
            <div className="overflow-x-auto rounded-3xl border border-slate-200">
              <table className="min-w-full border-collapse text-sm text-slate-800">
                <thead className="bg-slate-100 text-slate-700">
                  <tr>
                    <th className="border border-slate-200 px-3 py-2 text-left">Trailer</th>
                    <th className="border border-slate-200 px-3 py-2 text-left">Discharge Time</th>
                    <th className="border border-slate-200 px-3 py-2 text-left">Reception</th>
                    <th className="border border-slate-200 px-3 py-2 text-left">Check</th>
                    <th className="border border-slate-200 px-3 py-2 text-left">Check Time</th>
                    <th className="border border-slate-200 px-3 py-2 text-left">Temperature</th>
                    <th className="border border-slate-200 px-3 py-2 text-left">Damage</th>
                    <th className="border border-slate-200 px-3 py-2 text-left">Photos</th>
                  </tr>
                </thead>
                <tbody>
                  {report.rows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="border border-slate-200 px-3 py-4 text-slate-600">No trailers are on this vessel operation.</td>
                    </tr>
                  ) : (
                    report.rows.map((row) => (
                      <tr key={row.vesselTrailerId} className="trailer-print-card align-top">
                        <td className="border border-slate-200 px-3 py-3 font-semibold text-slate-950">{row.trailerNumber}</td>
                        <td className="border border-slate-200 px-3 py-3">{formatVesselDateTime(row.dischargedAt)}</td>
                        <td className="border border-slate-200 px-3 py-3">{row.receptionLabel}</td>
                        <td className="border border-slate-200 px-3 py-3">{row.checkStatusLabel}{row.inProgress ? " (In Progress)" : ""}</td>
                        <td className="border border-slate-200 px-3 py-3">{formatVesselDateTime(row.inspectionCompletedAt)}</td>
                        <td className="border border-slate-200 px-3 py-3">{row.temperatureRecorded ? "Yes" : "No"}</td>
                        <td className="border border-slate-200 px-3 py-3">{row.hasDamage ? "Yes" : "No"}</td>
                        <td className="border border-slate-200 px-3 py-3">{row.photoCount}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </StandardReportShell>
      </div>
    </main>
  );
}

function Summary({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
      <p className="text-xs uppercase tracking-[0.16em] text-slate-500">{label}</p>
      <p className="mt-2 text-2xl font-bold text-slate-950">{value}</p>
    </div>
  );
}
