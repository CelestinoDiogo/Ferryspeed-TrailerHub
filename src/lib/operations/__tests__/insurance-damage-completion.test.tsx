import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { renderToString } from "react-dom/server";
import { PDFDocument } from "pdf-lib";
import { EmailProviderError } from "@/lib/email/gmail-provider";
import { InsuranceReportCompletion } from "@/components/vessel/insurance-report-completion";
import { decideInsuranceEmailClaim, deliverInsurancePdfEmail } from "@/lib/operations/insurance-damage-email";
import { buildInsuranceDamagePdf, insurancePdfTextOverlaps, planInsuranceDamagePdf } from "@/lib/operations/insurance-damage-pdf";
import { filterSignedInsuranceReports } from "@/lib/operations/insurance-report-history";
import {
  createInsuranceReportReference,
  decodePngDataUrl,
  INSURANCE_DAMAGE_REPORT_BUCKET,
  INSURANCE_PDF_MAX_BYTES,
  INSURANCE_PDF_TOO_LARGE_MESSAGE,
  insurancePdfExceedsEmailLimit,
  insuranceReportStoragePrefix,
} from "@/lib/operations/insurance-report-reference";

const png = Uint8Array.from(Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
));
const jpeg = Uint8Array.from(Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAkGBxISEhUQEhIVFhUVFRUYFxgYGBcYGBgYGBgYGBcYGBgYHSggGBolHRgXITEhJSkrLi4uFx8zODMtNygtLisBCgoKDg0OGhAQGy0lHyUtLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLf/AABEIAQABAAMBIgACEQEDEQH/xAAbAAABBQEBAAAAAAAAAAAAAAAEAAIDBQYBB//EADkQAAEDAgQDBQcEAwAAAAAAAAEAAgMEEQUSIQYxQRMiUWFxgZGhscHR8CMzQuEjQlJi0uLx/8QAGQEAAgMBAAAAAAAAAAAAAAAABAABAgME/8QAHREBAAICAwEBAAAAAAAAAAAAAQARAhIhMQNBUf/aAAwDAQACEQMRAD8A+yooor8A/P/Z",
  "base64",
));

const pdfInput = {
  reportReference: "IDR-ABC12345-ZX90",
  trailerNumber: "DDF14",
  vesselName: null,
  sailingReference: "V-10",
  customer: null,
  bookingReference: null,
  inspectionCompletedAt: "24 Oct 2026, 18:00",
  reportCreatedAt: "24 Oct 2026, 17:00",
  completedAt: "25 Oct 2026, 07:40",
  signerName: "Alex Operator",
  operator: "alex@ferryspeed.example",
  marks: [
    { diagramView: "left", positionX: 0.2, positionY: 0.4, damageType: "Curtain", severity: "minor", description: "Curtain tear beside the strap" },
    { diagramView: "rear", positionX: 0.8, positionY: 0.3, damageType: "Door", severity: "major", description: "Rear door dent" },
  ],
  photos: [
    { fileName: "curtain.png", bytes: png, contentType: "image/png" },
    { fileName: "door.jpg", bytes: jpeg, contentType: "image/jpeg" },
    { fileName: "roof.webp", bytes: Uint8Array.from([1, 2, 3]), contentType: "image/webp" },
  ],
  signaturePng: png,
  logoPng: png,
};

describe("insurance report signature and PDF", () => {
  it("builds a multi-damage PDF with photographs and no overlapping text", async () => {
    const plan = planInsuranceDamagePdf(pdfInput);
    const text = plan.boxes.map((box) => box.text ?? "").join("\n");

    expect(insurancePdfTextOverlaps(plan.boxes)).toBe(false);
    expect(text).toContain("IDR-ABC12345-ZX90");
    expect(text).toContain("DDF14");
    expect(text).toContain("Curtain tear beside the strap");
    expect(text).toContain("Rear door dent");
    expect(text).toContain("Not recorded");
    expect(text).toContain("Alex Operator");
    expect(text).not.toContain("Invented Vessel");
    expect(plan.images.some((image) => image.id === "trailer-diagram")).toBe(true);
    expect(plan.markers.map((marker) => marker.view)).toEqual(["left", "rear"]);
    expect(plan.markers.map((marker) => marker.number)).toEqual([1, 2]);
    expect(plan.images.filter((image) => image.id.startsWith("photo-"))).toHaveLength(2);

    const bytes = await buildInsuranceDamagePdf(pdfInput);
    const document = await PDFDocument.load(bytes);
    expect(Buffer.from(bytes.subarray(0, 5)).toString("utf8")).toBe("%PDF-");
    expect(document.getPageCount()).toBe(plan.pageCount);
    expect(plan.pageCount).toBeGreaterThan(0);
  });

  it("creates a reference and accepts only a handwritten PNG", () => {
    const reference = createInsuranceReportReference();
    expect(reference).toMatch(/^IDR-[A-Z0-9]{8}-[A-Z0-9]{4}$/);
    const prefix = insuranceReportStoragePrefix(
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
      reference,
    );
    expect(prefix.endsWith(`${reference}/`)).toBe(true);
    expect(decodePngDataUrl(`data:image/png;base64,${Buffer.from(png).toString("base64")}`)?.byteLength).toBeGreaterThan(32);
    expect(decodePngDataUrl("data:image/jpeg;base64,AAAA")).toBeNull();
  });

  it("asks for a signature and explicit confirmation before completion", () => {
    const pending = renderToString(
      <InsuranceReportCompletion
        vesselOperationId="11111111-1111-4111-8111-111111111111"
        vesselTrailerId="22222222-2222-4222-8222-222222222222"
        trailerNumber="DDF14"
        status="pending_signature"
        canSign
        onSigned={() => undefined}
      />,
    );
    const signed = renderToString(
      <InsuranceReportCompletion
        vesselOperationId="11111111-1111-4111-8111-111111111111"
        vesselTrailerId="22222222-2222-4222-8222-222222222222"
        trailerNumber="DDF14"
        status="signed"
        canSign={false}
        onSigned={() => undefined}
      />,
    );

    expect(pending).toContain("Sign &amp; Complete");
    expect(pending).toContain("Handwritten signature");
    expect(pending).toContain("I confirm this insurance damage report is complete and ready to sign.");
    expect(pending).toContain("does not change the inspection");
    expect(pending).toContain("8 MB");
    expect(pending).toContain("stays pending");
    expect(pending).not.toContain("Send insurance report");
    expect(signed).toContain("Download PDF");
    expect(signed).toContain("I confirm this signed insurance report should be emailed.");
  });
});

describe("insurance report email protection", () => {
  const claimedAt = new Date().toISOString();

  it("does not send when the claim is refused", async () => {
    const send = vi.fn();
    const result = await deliverInsurancePdfEmail({
      claim: async () => null,
      complete: async () => "updated",
      downloadPdf: async () => png,
      send,
    });

    expect(result.status).toBe(409);
    expect(send).not.toHaveBeenCalled();
  });

  it("records an uncertain provider result without treating it as a failed send", async () => {
    const complete = vi.fn(async () => "updated" as const);
    const result = await deliverInsurancePdfEmail({
      claim: async () => claimedAt,
      complete,
      downloadPdf: async () => png,
      send: async () => {
        throw new EmailProviderError("The email outcome could not be confirmed.", 502, "provider", "provider", "uncertain");
      },
    });

    expect(complete).toHaveBeenCalledWith("unconfirmed", claimedAt, null, "provider");
    expect(result.status).toBe(502);
    expect(result.error).toContain("could not be confirmed");
  });

  it("records a definite provider rejection as failed and blocks a send outside the claim window", async () => {
    const failed = vi.fn(async () => "updated" as const);
    const rejected = await deliverInsurancePdfEmail({
      claim: async () => claimedAt,
      complete: failed,
      downloadPdf: async () => png,
      send: async () => {
        throw new EmailProviderError("Rejected", 502, "provider", "provider", "not_submitted");
      },
    });
    expect(failed).toHaveBeenCalledWith("failed", claimedAt, null, "provider");
    expect(rejected.error).toBe("The insurance report email was not sent.");

    const send = vi.fn();
    const expired = await deliverInsurancePdfEmail({
      claim: async () => new Date(Date.now() - 200_000).toISOString(),
      complete: async () => "updated",
      downloadPdf: async () => png,
      send,
    });
    expect(send).not.toHaveBeenCalled();
    expect(expired.status).toBe(502);
  });

  it("requires another confirmation before resending a sent or uncertain insurance email", () => {
    expect(decideInsuranceEmailClaim({ state: "sent", resend: false, acknowledgeUncertain: false })).toBe("require_resend");
    expect(decideInsuranceEmailClaim({ state: "unconfirmed", resend: false, acknowledgeUncertain: false })).toBe("require_acknowledgement");
    expect(decideInsuranceEmailClaim({ state: "in_progress", resend: true, acknowledgeUncertain: true })).toBe("in_progress");
    expect(decideInsuranceEmailClaim({ state: "failed", resend: false, acknowledgeUncertain: false })).toBe("send");
  });
});

describe("insurance completion migration and routes", () => {
  const migration = readFileSync(path.resolve(process.cwd(), "supabase/migrations/083_insurance_damage_report_completion.sql"), "utf8");
  const earlierClaim = readFileSync(path.resolve(process.cwd(), "supabase/migrations/081_claim_damage_report_send.sql"), "utf8");
  const formMigration = readFileSync(path.resolve(process.cwd(), "supabase/migrations/082_insurance_damage_reports.sql"), "utf8");
  const signRoute = readFileSync(path.resolve(process.cwd(), "src/app/api/vessel-operations/[id]/insurance-damage/sign/route.ts"), "utf8");
  const emailRoute = readFileSync(path.resolve(process.cwd(), "src/app/api/vessel-operations/[id]/insurance-damage/email/route.ts"), "utf8");
  const history = readFileSync(path.resolve(process.cwd(), "src/app/dashboard/vessel-operations/damage-reports/page.tsx"), "utf8");
  const loader = readFileSync(path.resolve(process.cwd(), "src/components/vessel/insurance-damage-form-loader.tsx"), "utf8");

  it("keeps signing and insurance email separate from operational damage email", () => {
    expect(migration).toContain("security definer");
    expect(migration).toContain("insurance_damage_report");
    expect(migration).toContain("grant execute on function public.sign_insurance_damage_report(uuid, uuid, text, text, boolean, text, text, text) to service_role");
    expect(migration).not.toContain("to authenticated");
    expect(migration).toContain("does not call claim_damage_report_send");
    expect(migration).not.toContain("public.claim_damage_report_send");
    expect(migration).not.toContain("insert into public.vessel_inspection");
    expect(migration).toContain("status = 'pending_signature'");
    expect(migration).toContain("'insurance-damage-reports'");
    expect(migration).toContain("'application/pdf'");
    expect(migration).not.toContain("vessel-inspection-photos");
    expect(migration).not.toContain("create policy");
    expect(earlierClaim).toContain("claim_damage_report_send");
    expect(formMigration).toContain("save_pending_insurance_damage_report");
    expect(signRoute).not.toContain("sendEmail");
    expect(signRoute).not.toContain("claim_damage_report_send");
    expect(signRoute).not.toContain("persistVesselInspectionDamage");
    expect(emailRoute).not.toContain("claim_damage_report_send");
    expect(emailRoute).not.toContain("automatic_report_send_log");
    expect(emailRoute).toContain("confirm: z.literal(true)");
    expect(loader).toContain("InsuranceReportCompletion");
    expect(history).toContain("status\", \"signed\"");
    expect(history).toContain("Pending Signature");
    expect(history).not.toContain("persistVesselInspectionDamage");
    expect(history).not.toContain("sendEmail");
  });

  it("keeps insurance documents in a private bucket and rejects an oversized PDF before signing", () => {
    const server = readFileSync(path.resolve(process.cwd(), "src/lib/operations/insurance-report-server.ts"), "utf8");
    const pdfRoute = readFileSync(path.resolve(process.cwd(), "src/app/api/vessel-operations/[id]/insurance-damage/pdf/route.ts"), "utf8");
    const photoBucket = readFileSync(path.resolve(process.cwd(), "supabase/migrations/026_fix_vessel_inspection_photo_storage.sql"), "utf8");
    const completion = readFileSync(path.resolve(process.cwd(), "src/components/vessel/insurance-report-completion.tsx"), "utf8");
    const generatedAt = server.indexOf("await buildInsuranceDamagePdf");
    const sizeCheck = server.indexOf("if (insurancePdfExceedsEmailLimit");
    const signatureUpload = server.indexOf("INSURANCE_DAMAGE_REPORT_BUCKET).upload(signaturePath");
    const signed = server.indexOf('rpc("sign_insurance_damage_report"');

    expect(INSURANCE_DAMAGE_REPORT_BUCKET).toBe("insurance-damage-reports");
    expect(INSURANCE_PDF_MAX_BYTES).toBe(8 * 1024 * 1024);
    expect(insurancePdfExceedsEmailLimit(INSURANCE_PDF_MAX_BYTES)).toBe(false);
    expect(insurancePdfExceedsEmailLimit(INSURANCE_PDF_MAX_BYTES + 1)).toBe(true);
    expect(INSURANCE_PDF_TOO_LARGE_MESSAGE).toContain("8 MB");
    expect(generatedAt).toBeGreaterThan(-1);
    expect(generatedAt).toBeLessThan(sizeCheck);
    expect(sizeCheck).toBeLessThan(signatureUpload);
    expect(signatureUpload).toBeLessThan(signed);
    expect(server).toContain("VESSEL_INSPECTION_PHOTO_BUCKET).download");
    expect(server).not.toContain("VESSEL_INSPECTION_PHOTO_BUCKET).upload");
    expect(server).toContain("INSURANCE_DAMAGE_REPORT_BUCKET).download");
    expect(server).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    expect(signRoute).toContain('"vessel_operations", "edit"');
    expect(pdfRoute).toContain('"vessel_operations", "view"');
    expect(completion).not.toContain("insurance-report-server");
    expect(completion).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    expect(photoBucket).toContain("Authenticated can read vessel inspection photos");
    expect(photoBucket).not.toContain("insurance-damage-reports");
  });

  it("searches signed reports and keeps pending reports off this list", () => {
    const reports = [
      { trailerNumber: "DDF14", vesselName: "ISLANDER", reportReference: "IDR-ABC12345-ZX90", signedAt: "2026-10-25T07:40:00.000Z" },
      { trailerNumber: "AB12", vesselName: "COMMODOR", reportReference: "IDR-ZZZZZZZZ-1111", signedAt: "2026-10-24T07:40:00.000Z" },
    ];

    expect(filterSignedInsuranceReports(reports, { trailer: "ddf", vessel: "", date: "", status: "signed" })).toHaveLength(1);
    expect(filterSignedInsuranceReports(reports, { trailer: "", vessel: "commodor", date: "2026-10-24", status: "signed" })).toHaveLength(1);
    expect(filterSignedInsuranceReports(reports, { trailer: "", vessel: "", date: "", status: "pending_signature" })).toEqual([]);
  });
});
