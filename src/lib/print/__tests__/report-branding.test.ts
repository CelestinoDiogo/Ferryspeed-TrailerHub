import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FERRYSPEED_WATERMARK_PATH, REPORT_FOOTER_LINE } from "@/lib/print/report-branding";

const printSource = readFileSync(
  path.resolve(process.cwd(), "src/app/dashboard/vessel-operations/[id]/print/page.tsx"),
  "utf8",
);
const printCss = readFileSync(path.resolve(process.cwd(), "src/app/print.css"), "utf8");
const headerSource = readFileSync(path.resolve(process.cwd(), "src/components/print/print-header.tsx"), "utf8");
const footerSource = readFileSync(path.resolve(process.cwd(), "src/components/print/print-footer.tsx"), "utf8");
const sidebarSource = readFileSync(path.resolve(process.cwd(), "src/components/layout/sidebar.tsx"), "utf8");
const openaiClient = readFileSync(path.resolve(process.cwd(), "src/lib/ai/openai-client.ts"), "utf8");
const gmailProvider = readFileSync(path.resolve(process.cwd(), "src/lib/email/gmail-provider.ts"), "utf8");

describe("standard report branding", () => {
  it("migrates the Vessel Report onto the shared shell with watermark and footer", () => {
    expect(printSource).toContain("StandardReportShell");
    expect(printSource).toContain("Vessel Operations Report");
    expect(printCss).toContain(FERRYSPEED_WATERMARK_PATH);
    expect(printCss).toContain("print-watermark");
    expect(printCss).toContain("print-page-number");
    expect(printCss).toContain("counter(page)");
    expect(headerSource).toContain("print-header-grid");
    expect(headerSource).not.toContain("flex items-start justify-between");
    expect(footerSource).toContain("REPORT_FOOTER_LINE");
    expect(REPORT_FOOTER_LINE).toContain("Developed by Diogo Ferreira");
  });

  it("adds subtle developer attribution in the application sidebar", () => {
    expect(sidebarSource).toContain("Enterprise Logistics Platform");
    expect(sidebarSource).toContain("Developed by");
    expect(sidebarSource).toContain("Diogo Ferreira");
    expect(sidebarSource).toContain("Sign Out");
  });

  it("keeps Gmail and OpenAI secrets server-side only", () => {
    expect(openaiClient).toContain("import \"server-only\"");
    expect(openaiClient).toContain("process.env.OPENAI_API_KEY");
    expect(openaiClient).not.toContain("NEXT_PUBLIC_OPENAI");
    expect(gmailProvider).toContain("import \"server-only\"");
    expect(gmailProvider).toContain("GMAIL_REFRESH_TOKEN");
    expect(gmailProvider).not.toContain("NEXT_PUBLIC_GMAIL");
    expect(gmailProvider).toContain("DAMAGE_REPORT_TO_EMAIL");
  });
});
