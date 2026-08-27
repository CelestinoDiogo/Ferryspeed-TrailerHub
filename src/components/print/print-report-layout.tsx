import type { ReactNode } from "react";

type PrintReportLayoutProps = {
  orientation?: "portrait" | "landscape";
  children: ReactNode;
  className?: string;
};

export function PrintReportLayout({ orientation = "portrait", children, className = "" }: PrintReportLayoutProps) {
  return (
    <section
      id="print-report-root"
      className={`print-only print-document standard-report ${orientation === "landscape" ? "print-landscape" : "print-portrait"} ${className}`.trim()}
    >
      <div className="print-watermark" aria-hidden="true" />
      <div className="print-report-content">{children}</div>
    </section>
  );
}