"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  buildTrailerCheckReviewHref,
  filterTrailerChecksRows,
  loadVesselTrailerChecksReport,
  type TrailerChecksFilter,
  type VesselTrailerChecksReport,
} from "@/lib/reports/vessel-trailer-checks-report";
import { supabase } from "@/lib/supabase";
import { formatVesselDateTime } from "@/lib/vessel-operations";

const FILTERS: Array<{ value: TrailerChecksFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "checked", label: "Checked" },
  { value: "not_checked", label: "Not Checked" },
  { value: "damage", label: "Damage" },
  { value: "photos", label: "Photos" },
  { value: "temperature", label: "Temperature" },
];

const formatReading = (value: number | null) => (value === null ? "—" : String(value));

export default function VesselTrailerChecksPage() {
  const params = useParams();
  const operationId = typeof params?.id === "string" ? params.id : "";
  const [report, setReport] = useState<VesselTrailerChecksReport | null>(null);
  const [filter, setFilter] = useState<TrailerChecksFilter>("all");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadReport = useCallback(async () => {
    if (!operationId) {
      setError("Invalid vessel operation.");
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const nextReport = await loadVesselTrailerChecksReport(supabase, operationId);
      setReport(nextReport);
    } catch (loadError) {
      console.error("Unable to load trailer checks report:", loadError);
      setReport(null);
      setError(loadError instanceof Error ? loadError.message : "Unable to load trailer checks report.");
    } finally {
      setIsLoading(false);
    }
  }, [operationId]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const visibleRows = useMemo(
    () => (report ? filterTrailerChecksRows(report.rows, filter) : []),
    [filter, report],
  );

  if (isLoading) {
    return (
      <main className="min-h-screen bg-slate-100 px-4 py-6 text-slate-900 sm:px-6">
        <p className="text-sm text-slate-600">Loading trailer checks report...</p>
      </main>
    );
  }

  if (!report) {
    return (
      <main className="min-h-screen bg-slate-100 px-4 py-6 text-slate-900 sm:px-6">
        <div className="mx-auto max-w-3xl rounded-3xl border border-rose-200 bg-rose-50 p-6">
          <h1 className="text-2xl font-semibold text-slate-950">Trailer Checks Report</h1>
          <p className="mt-3 text-sm text-rose-700">{error ?? "Unable to load trailer checks report."}</p>
        </div>
      </main>
    );
  }

  const { counters, operation } = report;

  return (
    <main className="min-h-screen bg-slate-100 px-4 py-6 text-slate-900 sm:px-6 lg:px-8">
      <div className="mx-auto flex max-w-7xl flex-col gap-5">
        <header className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.25em] text-cyan-700">Ferryspeed TrailerHub</p>
              <h1 className="mt-2 text-3xl font-semibold text-slate-950">Trailer Checks Report</h1>
              <p className="mt-2 text-sm text-slate-600">
                {operation.vesselName?.trim() || "Unnamed vessel"}
                {operation.sailingReference ? ` — ${operation.sailingReference}` : ""}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link href={`/dashboard/vessel-operations/${operation.id}/arrivals`} className="rounded-2xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-50">
                Discharge
              </Link>
              <Link href={`/dashboard/vessel-operations/${operation.id}/summary`} className="rounded-2xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-50">
                Temperature Report
              </Link>
              <Link href={`/dashboard/vessel-operations/${operation.id}/trailer-checks/print`} className="rounded-2xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800">
                Print
              </Link>
            </div>
          </div>
        </header>

        <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
          <Counter label="Total Trailers" value={counters.totalTrailers} />
          <Counter label="Checked" value={counters.checked} />
          <Counter label="Not Checked" value={counters.notChecked} />
          <Counter label="With Temperature" value={counters.withTemperature} />
          <Counter label="With Damage" value={counters.withDamage} />
          <Counter label="With Photos" value={counters.withPhotos} />
        </section>

        <div className="flex flex-wrap gap-2">
          {FILTERS.map((item) => (
            <button
              key={item.value}
              type="button"
              onClick={() => setFilter(item.value)}
              className={`rounded-full px-3 py-2 text-xs font-semibold uppercase tracking-[0.14em] ${filter === item.value ? "bg-slate-900 text-white" : "border border-slate-300 bg-white text-slate-700"}`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <section className="overflow-x-auto rounded-3xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full border-collapse text-left text-sm text-slate-800">
            <thead className="bg-slate-50 text-xs uppercase tracking-[0.14em] text-slate-500">
              <tr>
                <th className="px-3 py-3">Trailer</th>
                <th className="px-3 py-3">Discharge Time</th>
                <th className="px-3 py-3">Reception</th>
                <th className="px-3 py-3">Check</th>
                <th className="px-3 py-3">Check Time</th>
                <th className="px-3 py-3">Temperature</th>
                <th className="px-3 py-3">Front</th>
                <th className="px-3 py-3">Rear</th>
                <th className="px-3 py-3">Damage</th>
                <th className="px-3 py-3">Damage Records</th>
                <th className="px-3 py-3">Photos</th>
                <th className="px-3 py-3">View Check</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={12} className="px-3 py-6 text-sm text-slate-500">
                    {report.rows.length === 0 ? "No trailers are on this vessel operation." : "No trailers match the current filter."}
                  </td>
                </tr>
              ) : (
                visibleRows.map((row) => (
                  <tr key={row.vesselTrailerId} className="border-t border-slate-200 align-top">
                    <td className="px-3 py-3 font-semibold text-slate-950">{row.trailerNumber}</td>
                    <td className="px-3 py-3">{formatVesselDateTime(row.dischargedAt)}</td>
                    <td className="px-3 py-3">{row.receptionLabel}</td>
                    <td className="px-3 py-3">
                      <div className="flex flex-col gap-1">
                        <span className={`inline-flex w-fit rounded-full px-2.5 py-1 text-xs font-semibold ${row.checked ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-700"}`}>
                          {row.checkStatusLabel}
                        </span>
                        {row.inProgress ? <span className="inline-flex w-fit rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800">In Progress</span> : null}
                      </div>
                    </td>
                    <td className="px-3 py-3">{formatVesselDateTime(row.inspectionCompletedAt)}</td>
                    <td className="px-3 py-3">{row.temperatureRecorded ? "Yes" : "No"}</td>
                    <td className="px-3 py-3">{formatReading(row.frontTemperature)}</td>
                    <td className="px-3 py-3">{formatReading(row.rearTemperature)}</td>
                    <td className="px-3 py-3">{row.hasDamage ? "Yes" : "No"}</td>
                    <td className="px-3 py-3">{row.damageCount}</td>
                    <td className="px-3 py-3">{row.photoCount}</td>
                    <td className="px-3 py-3">
                      <Link href={buildTrailerCheckReviewHref(operation.id, row.vesselTrailerId)} className="font-semibold text-cyan-800 underline underline-offset-2">
                        View Check
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      </div>
    </main>
  );
}

function Counter({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <p className="text-xs uppercase tracking-[0.16em] text-slate-500">{label}</p>
      <p className="mt-2 text-2xl font-bold text-slate-950">{value}</p>
    </div>
  );
}
