import type { ReactNode } from "react";
import { FERRYSPEED_LOGO_PATH } from "@/lib/print/report-branding";

type PrintHeaderProps = {
  title: string;
  subtitle?: string;
  printedAt?: string;
  userName?: string | null;
  totalRecords?: number;
  children?: ReactNode;
};

export function PrintHeader({ title, subtitle, printedAt, userName, totalRecords, children }: PrintHeaderProps) {
  return (
    <header className="print-header text-slate-900">
      <div className="print-header-grid">
        {/* Native img is required for print/PDF reliability. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={FERRYSPEED_LOGO_PATH}
          alt="Ferryspeed logo"
          width={180}
          height={60}
          className="print-header-logo h-14 w-auto max-w-[180px] object-contain"
        />
        <div className="print-header-title min-w-0">
          <p className="text-xs font-bold uppercase tracking-[0.3em] text-slate-600">Ferryspeed TrailerHub</p>
          <h1 className="mt-2 text-2xl font-bold uppercase tracking-[0.08em] text-slate-900">{title}</h1>
          {subtitle ? <p className="mt-2 text-sm text-slate-700">{subtitle}</p> : null}
        </div>
        <div className="print-header-meta text-[11px] leading-5 text-slate-700">
          {printedAt ? (
            <p>
              <span className="font-semibold text-slate-900">Printed:</span> {printedAt}
            </p>
          ) : null}
          {userName ? (
            <p>
              <span className="font-semibold text-slate-900">User:</span> {userName}
            </p>
          ) : null}
          {typeof totalRecords === "number" ? (
            <p>
              <span className="font-semibold text-slate-900">Records:</span> {totalRecords}
            </p>
          ) : null}
        </div>
      </div>

      {children}
    </header>
  );
}
