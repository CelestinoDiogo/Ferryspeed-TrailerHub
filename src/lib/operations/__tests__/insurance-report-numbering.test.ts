import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { planInsuranceDamagePdf, type InsurancePdfInput } from "@/lib/operations/insurance-damage-pdf";
import {
  INSURANCE_INCIDENT_NUMBER_MAX,
  INSURANCE_QUAY_RESPONSIBLE_MAX,
  normalizeInsuranceOptionalField,
} from "@/lib/operations/insurance-damage-report";
import {
  createInsuranceReportReference,
  insuranceReportUploadReusesStoredReference,
} from "@/lib/operations/insurance-report-reference";

const png = Uint8Array.from(Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
));

const pdfInput = (patch: Partial<InsurancePdfInput>): InsurancePdfInput => ({
  reportReference: "IDR-HISTOR01-TEST",
  trailerNumber: "EXAMPLE-01",
  vesselName: "Example Vessel",
  sailingReference: "EXAMPLE-VOYAGE",
  customer: "Example Customer",
  bookingReference: "EXAMPLE-BOOKING",
  inspectionCompletedAt: "25 Oct 2026, 09:00",
  reportCreatedAt: "25 Oct 2026, 08:30",
  completedAt: "25 Oct 2026, 09:15",
  signerName: "Example Signer",
  operator: "example.operator@example.com",
  marks: [
    { diagramView: "right", positionX: 0.25, positionY: 0.4, damageType: "Dent", severity: "minor", description: "Right side panel dent" },
  ],
  photos: [{ fileName: "example-photo.png", bytes: png, contentType: "image/png" }],
  signaturePng: png,
  logoPng: null,
  ...patch,
});

const plannedText = (input: InsurancePdfInput) => planInsuranceDamagePdf(input).boxes.map((box) => box.text ?? "");

describe("insurance report incident and quay fields", () => {
  it("keeps a blank incident number empty and accepts quay responsible", () => {
    expect(normalizeInsuranceOptionalField("   ", INSURANCE_INCIDENT_NUMBER_MAX)).toBeNull();
    expect(normalizeInsuranceOptionalField(null, INSURANCE_INCIDENT_NUMBER_MAX)).toBeNull();
    expect(normalizeInsuranceOptionalField("", INSURANCE_INCIDENT_NUMBER_MAX)).toBeNull();
    expect(normalizeInsuranceOptionalField("  Harbour Office  ", INSURANCE_QUAY_RESPONSIBLE_MAX)).toBe("Harbour Office");
    expect(() => normalizeInsuranceOptionalField("x".repeat(81), INSURANCE_INCIDENT_NUMBER_MAX)).toThrow(/80/);
    expect(() => normalizeInsuranceOptionalField("x".repeat(121), INSURANCE_QUAY_RESPONSIBLE_MAX)).toThrow(/120/);
  });
});

describe("insurance report number allocation", () => {
  const server = readFileSync(path.resolve(process.cwd(), "src/lib/operations/insurance-report-server.ts"), "utf8");
  const signRoute = readFileSync(
    path.resolve(process.cwd(), "src/app/api/vessel-operations/[id]/insurance-damage/sign/route.ts"),
    "utf8",
  );
  const emailRoute = readFileSync(
    path.resolve(process.cwd(), "src/app/api/vessel-operations/[id]/insurance-damage/email/route.ts"),
    "utf8",
  );
  const numbering = readFileSync(path.resolve(process.cwd(), "supabase/migrations/084_insurance_report_numbering.sql"), "utf8");

  it("allocates through the database before the PDF and reuses a stored reference on retry", () => {
    const allocate = server.indexOf('rpc("allocate_insurance_report_reference"');
    const pdf = server.indexOf("await buildInsuranceDamagePdf");
    const upload = server.indexOf("INSURANCE_DAMAGE_REPORT_BUCKET).upload");
    const sign = server.indexOf('rpc("sign_insurance_damage_report"');
    const signedGuard = server.indexOf('status === "signed"');

    expect(numbering).toContain("create or replace function public.allocate_insurance_report_reference(");
    expect(numbering).toContain("p_report_id uuid");
    expect(numbering).toContain("p_vessel_operation_id uuid");
    expect(signedGuard).toBeGreaterThan(-1);
    expect(signedGuard).toBeLessThan(allocate);
    expect(allocate).toBeGreaterThan(-1);
    expect(allocate).toBeLessThan(pdf);
    expect(pdf).toBeLessThan(upload);
    expect(upload).toBeLessThan(sign);
    expect(server).toContain("p_report_id: reportResult.data.id");
    expect(server).toContain("p_vessel_operation_id: input.vesselOperationId");
    expect(server).toContain("upsert: reusesStoredReference");
    expect(server).not.toContain("createInsuranceReportReference");
    expect(server).not.toContain("FTH-DR");
    expect(insuranceReportUploadReusesStoredReference(null)).toBe(false);
    expect(insuranceReportUploadReusesStoredReference("   ")).toBe(false);
    expect(insuranceReportUploadReusesStoredReference("IDR-HISTOR01-TEST")).toBe(true);
    expect(insuranceReportUploadReusesStoredReference("FTH-DR-2026-0001")).toBe(true);
    expect(createInsuranceReportReference()).toMatch(/^IDR-[A-Z0-9]{8}-[A-Z0-9]{4}$/);
  });

  it("still requires confirmation and a signature, and leaves the insurance email route in place", () => {
    expect(signRoute).toContain("confirm: z.literal(true)");
    expect(signRoute).toContain("signaturePng");
    expect(signRoute).toContain("incidentNumber");
    expect(signRoute).toContain("quayResponsible");
    expect(signRoute).not.toContain("allocate_insurance_report_reference");
    expect(signRoute).not.toContain("sendEmail");
    expect(emailRoute).toContain("insurance");
    expect(emailRoute).not.toContain("allocate_insurance_report_reference");
    expect(emailRoute).not.toContain("claim_damage_report_send");
  });
});

describe("insurance report PDF fields", () => {
  it("prints a blank incident number, quay responsible, and an existing IDR reference", () => {
    const plan = planInsuranceDamagePdf(pdfInput({ incidentNumber: "   ", quayResponsible: null }));
    const lines = plannedText(pdfInput({ incidentNumber: "   ", quayResponsible: null }));

    expect(lines).toContain("Incident Number:");
    expect(lines).toContain("Quay Responsible:");
    expect(lines).toContain("TrailerHub Report Number: IDR-HISTOR01-TEST");
    expect(lines.some((line) => line.startsWith("Incident Number:") && line.trim() !== "Incident Number:")).toBe(false);
    expect(lines.join("\n")).toContain("Right side panel dent");
    expect(lines.join("\n")).toContain("Example Signer");
    expect(plan.markers.map((marker) => [marker.number, marker.view])).toEqual([[1, "right"]]);
    expect(plan.images.some((image) => image.id === "signature")).toBe(true);
    expect(plan.images.some((image) => image.id === "photo-0")).toBe(true);
    expect(plan.images.some((image) => image.id === "trailer-diagram")).toBe(true);
  });

  it("prints a database-supplied TrailerHub report number without creating one in the planner", () => {
    const lines = plannedText(pdfInput({
      reportReference: "FTH-DR-2026-0001",
      incidentNumber: null,
      quayResponsible: "Harbour Office",
    }));
    const planner = readFileSync(path.resolve(process.cwd(), "src/lib/operations/insurance-damage-pdf.ts"), "utf8");

    expect(lines).toContain("Incident Number:");
    expect(lines).toContain("Quay Responsible: Harbour Office");
    expect(lines).toContain("TrailerHub Report Number: FTH-DR-2026-0001");
    expect(planner).not.toContain("FTH-DR-");
    expect(planner).not.toContain("createInsuranceReportReference");
  });
});
