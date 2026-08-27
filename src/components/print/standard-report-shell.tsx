import type { ReactNode } from "react";
import { PrintFooter } from "@/components/print/print-footer";
import { PrintHeader } from "@/components/print/print-header";

type StandardReportShellProps = {
  title: string;
  subtitle?: string;
  printedAt?: string;
  userName?: string | null;
  totalRecords?: number;
  orientation?: "portrait" | "landscape";
  className?: string;
  headerExtras?: ReactNode;
  children: ReactNode;
};

export function StandardReportShell({
  title,
  subtitle,
  printedAt,
  userName,
  totalRecords,
  orientation = "portrait",
  className = "",
  headerExtras,
  children,
}: StandardReportShellProps) {
  return (
    <article
      id="print-report-root"
      className={`standard-report print-document ${orientation === "landscape" ? "print-landscape" : "print-portrait"} ${className}`.trim()}
    >
      <div className="print-watermark" aria-hidden="true" />
      <div className="print-report-content">
        <PrintHeader title={title} subtitle={subtitle} printedAt={printedAt} userName={userName} totalRecords={totalRecords}>
          {headerExtras}
        </PrintHeader>
        {children}
        <PrintFooter generatedAt={printedAt} />
      </div>
    </article>
  );
}
