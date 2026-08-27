import { REPORT_FOOTER_LINE } from "@/lib/print/report-branding";

type PrintFooterProps = {
  notice?: string;
  generatedAt?: string;
};

export function PrintFooter({
  notice = REPORT_FOOTER_LINE,
  generatedAt,
}: PrintFooterProps) {
  return (
    <footer className="print-footer">
      <p className="print-footer-brand">{notice}</p>
      <p className="print-page-number" />
      {generatedAt ? <p className="print-footer-generated">Generated {generatedAt}</p> : null}
    </footer>
  );
}
