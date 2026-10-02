"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { PrintButton } from "@/components/print/print-button";
import { PrintFilters } from "@/components/print/print-filters";
import { PrintFooter } from "@/components/print/print-footer";
import { PrintHeader } from "@/components/print/print-header";
import { PrintReportLayout } from "@/components/print/print-report-layout";
import { PrintSummary } from "@/components/print/print-summary";
import { PrintTable } from "@/components/print/print-table";
import { downloadCsv, historicalCsvFileName } from "@/lib/reports/csv-export";
import {
  buildDirectTrailerCsv,
  DIRECT_TRAILER_COLUMNS,
  DIRECT_TRAILERS_MARK_NOTE,
  DIRECT_TRAILERS_REPORT_TITLE,
  directTrailerDateFilterLabel,
  directTrailerDeliveryFilterLabel,
  directTrailerReceptionFilterLabel,
  EMPTY_DIRECT_TRAILER_FILTERS,
  filterDirectTrailers,
  summarizeDirectTrailers,
  type DirectTrailerDeliveryFilter,
  type DirectTrailerFilters,
  type DirectTrailerReceptionFilter,
  type DirectTrailerReportRow,
} from "@/lib/reports/direct-trailers";
import { loadDirectTrailers } from "@/lib/reports/direct-trailers-query";
import { supabase } from "@/lib/supabase";

const inputClass = "mt-2 block h-11 rounded-xl border border-white/10 bg-slate-950 px-3 text-sm normal-case tracking-normal text-white";

export function DirectTrailersReport() {
  const [records, setRecords] = useState<DirectTrailerReportRow[]>([]);
  const [filters, setFilters] = useState<DirectTrailerFilters>(EMPTY_DIRECT_TRAILER_FILTERS);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const loadRows = async () => {
      setIsLoading(true);
      setError(null);
      try {
        setRecords(await loadDirectTrailers(supabase));
      } catch (loadError) {
        setError(loadError instanceof Error ? loadError.message : "Unable to load direct trailers.");
      } finally {
        setIsLoading(false);
      }
    };

    void loadRows();
  }, []);

  const filtered = useMemo(() => filterDirectTrailers(records, filters), [records, filters]);
  const summary = useMemo(() => summarizeDirectTrailers(filtered), [filtered]);
  const printAt = new Date().toLocaleString("en-GB");

  const updateFilter = <K extends keyof DirectTrailerFilters>(key: K, value: DirectTrailerFilters[K]) => {
    setFilters((current) => ({ ...current, [key]: value }));
  };

  const handleCsv = () => {
    const dateKey = filters.endDate.trim() || filters.startDate.trim() || new Date().toISOString().slice(0, 10);
    downloadCsv(historicalCsvFileName("direct-trailers", dateKey), buildDirectTrailerCsv(filtered));
  };

  return (
    <>
      <div className="screen-only bg-slate-950 px-4 pt-6 sm:px-6">
        <div className="mx-auto flex max-w-7xl flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={handleCsv}
            disabled={isLoading || filtered.length === 0}
            className="inline-flex items-center gap-2 rounded-2xl border border-white/10 bg-slate-800 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Download CSV
          </button>
          <PrintButton disabled={isLoading || filtered.length === 0} />
        </div>
      </div>
      <main className="screen-only min-h-screen bg-slate-950 px-4 py-6 text-slate-100 sm:px-6">
        <div className="mx-auto max-w-7xl space-y-5">
          <header className="rounded-3xl border border-white/10 bg-slate-900/80 p-5">
            <p className="text-xs font-semibold uppercase tracking-[0.25em] text-cyan-400">Ferryspeed TrailerHub</p>
            <h1 className="mt-2 text-3xl font-semibold">{DIRECT_TRAILERS_REPORT_TITLE}</h1>
            <p className="mt-2 text-sm text-slate-300">{DIRECT_TRAILERS_MARK_NOTE}</p>
            <div className="mt-3 text-sm">
              <Link href="/dashboard/reports" className="text-cyan-300 hover:underline">Reports hub</Link>
            </div>
          </header>

          <section className="rounded-3xl border border-white/10 bg-slate-900/80 p-4">
            <div className="flex flex-wrap items-end gap-4">
              <label className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">
                From
                <input type="date" value={filters.startDate} onChange={(event) => updateFilter("startDate", event.target.value)} className={inputClass} />
              </label>
              <label className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">
                To
                <input type="date" value={filters.endDate} onChange={(event) => updateFilter("endDate", event.target.value)} className={inputClass} />
              </label>
              <label className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">
                Customer
                <input value={filters.customer} onChange={(event) => updateFilter("customer", event.target.value)} placeholder="Customer" className={`${inputClass} min-w-[12rem]`} />
              </label>
              <label className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">
                Vessel
                <input value={filters.vessel} onChange={(event) => updateFilter("vessel", event.target.value)} placeholder="Vessel or sailing" className={`${inputClass} min-w-[12rem]`} />
              </label>
              <label className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">
                Reception
                <select value={filters.reception} onChange={(event) => updateFilter("reception", event.target.value as DirectTrailerReceptionFilter)} className={inputClass}>
                  <option value="all">All</option>
                  <option value="received">Received</option>
                  <option value="not_received">Not yet received</option>
                </select>
              </label>
              <label className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">
                Delivery status
                <select value={filters.deliveryStatus} onChange={(event) => updateFilter("deliveryStatus", event.target.value as DirectTrailerDeliveryFilter)} className={inputClass}>
                  <option value="all">All</option>
                  <option value="none">No delivery</option>
                  <option value="scheduled">Scheduled</option>
                  <option value="ready">Ready</option>
                  <option value="on_delivery">On Delivery</option>
                  <option value="delivered">Delivered</option>
                  <option value="waiting_collection">Waiting Collection</option>
                  <option value="collected">Collected</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </label>
              <label className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">
                Trailer number
                <input value={filters.search} onChange={(event) => updateFilter("search", event.target.value)} placeholder="Trailer number" className={inputClass} />
              </label>
              <button type="button" onClick={() => setFilters(EMPTY_DIRECT_TRAILER_FILTERS)} className="h-11 rounded-xl border border-white/10 bg-slate-800 px-3 text-xs font-semibold uppercase tracking-[0.12em] text-white">
                Clear Filters
              </button>
            </div>
            <p className="mt-3 text-xs text-slate-400">Date filters use the vessel expected date. Leave them blank to include every marked trailer.</p>
          </section>

          {error ? <p className="rounded-xl border border-rose-300 bg-rose-950/40 p-3 text-sm text-rose-200">Unable to load direct trailers. Please try again.</p> : null}
          {isLoading ? <p className="rounded-xl bg-slate-900 p-4 text-sm text-slate-300">Loading direct trailers...</p> : null}

          {!isLoading ? (
            <>
              <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <article className="rounded-2xl bg-slate-900 p-4"><p className="text-xs uppercase text-slate-400">Marked trailers</p><p className="mt-2 text-2xl font-bold">{summary.total}</p></article>
                <article className="rounded-2xl bg-slate-900 p-4"><p className="text-xs uppercase text-slate-400">Received</p><p className="mt-2 text-2xl font-bold">{summary.received}</p></article>
                <article className="rounded-2xl bg-slate-900 p-4"><p className="text-xs uppercase text-slate-400">Not yet received</p><p className="mt-2 text-2xl font-bold">{summary.notYetReceived}</p></article>
                <article className="rounded-2xl bg-slate-900 p-4"><p className="text-xs uppercase text-slate-400">Waiting Compound</p><p className="mt-2 text-2xl font-bold">{summary.waitingCompound}</p></article>
                <article className="rounded-2xl bg-slate-900 p-4"><p className="text-xs uppercase text-slate-400">With delivery</p><p className="mt-2 text-2xl font-bold">{summary.withDelivery}</p></article>
              </section>

              {filtered.length === 0 ? (
                <p className="rounded-xl bg-slate-900 p-4 text-sm text-slate-300">No trailers marked Full Load for Customer match these filters.</p>
              ) : (
                <div className="overflow-x-auto rounded-2xl border border-white/10 bg-slate-900">
                  <table className="min-w-full text-left text-sm">
                    <thead className="border-b border-white/10 text-xs uppercase text-slate-400">
                      <tr>
                        {DIRECT_TRAILER_COLUMNS.map((column) => (
                          <th key={column.key} className="p-3">{column.header}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.map((row) => (
                        <tr key={row.id} className="border-b border-white/5">
                          {DIRECT_TRAILER_COLUMNS.map((column) => (
                            <td key={column.key} className="p-3">{column.value(row)}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          ) : null}
        </div>
      </main>
      <div className="print-only">
        <PrintReportLayout orientation="landscape">
          <PrintHeader title={DIRECT_TRAILERS_REPORT_TITLE} subtitle="Marked Full Load for Customer" printedAt={printAt} totalRecords={filtered.length}>
            <PrintFilters
              items={[
                { label: "Date", value: directTrailerDateFilterLabel(filters) },
                { label: "Customer", value: filters.customer.trim() || "All" },
                { label: "Vessel", value: filters.vessel.trim() || "All" },
                { label: "Reception", value: directTrailerReceptionFilterLabel(filters.reception) },
                { label: "Delivery status", value: directTrailerDeliveryFilterLabel(filters.deliveryStatus) },
                { label: "Trailer number", value: filters.search.trim() || "All" },
              ]}
            />
          </PrintHeader>
          <PrintSummary
            items={[
              { label: "Marked trailers", value: summary.total },
              { label: "Received", value: summary.received },
              { label: "Not yet received", value: summary.notYetReceived },
              { label: "Waiting Compound", value: summary.waitingCompound },
              { label: "With delivery", value: summary.withDelivery },
            ]}
          />
          <PrintTable
            rows={filtered}
            columns={DIRECT_TRAILER_COLUMNS.map((column) => ({
              key: column.key,
              header: column.header,
              render: (row: DirectTrailerReportRow) => column.value(row),
            }))}
          />
          <PrintFooter />
        </PrintReportLayout>
      </div>
    </>
  );
}
