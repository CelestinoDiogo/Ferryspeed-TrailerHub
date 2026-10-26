import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { InsuranceDamageForm } from "@/components/vessel/insurance-damage-form";
import {
  clampDiagramPosition,
  damagedInspectionInsuranceGate,
  inspectionDamageClearance,
  INSURANCE_DAMAGE_CLEAR_BLOCKED_MESSAGE,
  INSURANCE_FORM_REQUIRED_MESSAGE,
  INSURANCE_REPORT_SIGNED_MESSAGE,
  validateInsuranceDamageMarks,
  type InsuranceDamageMarkDraft,
} from "@/lib/operations/insurance-damage-report";

const migration = readFileSync(path.resolve(process.cwd(), "supabase/migrations/082_insurance_damage_reports.sql"), "utf8");
const photoId = "33333333-3333-4333-8333-333333333333";

const mark = (patch: Partial<InsuranceDamageMarkDraft> = {}): InsuranceDamageMarkDraft => ({
  clientKey: "mark-1",
  diagramView: "left",
  positionX: 0.2,
  positionY: 1.4,
  damageType: "Dent",
  severity: "minor",
  description: "Curtain tear",
  photoIds: [photoId],
  ...patch,
});

describe("insurance damage form rules", () => {
  it("keeps several marks, clamps diagram positions, and links only existing photos", () => {
    const saved = validateInsuranceDamageMarks(
      [mark(), mark({ clientKey: "mark-2", diagramView: "rear", description: "Door dent", photoIds: [photoId, photoId] })],
      [photoId],
    );

    expect(saved).toHaveLength(2);
    expect(saved[0]?.position_y).toBe(1);
    expect(saved[1]?.photo_ids).toEqual([photoId]);
    expect(clampDiagramPosition(Number.NaN)).toBe(0);
  });

  it("rejects a photograph that is not already stored on the trailer", () => {
    expect(() => validateInsuranceDamageMarks([mark({ photoIds: ["other-photo"] })], [photoId])).toThrow(
      "Photo does not belong to this trailer.",
    );
  });

  it("requires a saved form before a damaged inspection and blocks clearing while a report exists", () => {
    expect(damagedInspectionInsuranceGate(null).message).toBe(INSURANCE_FORM_REQUIRED_MESSAGE);
    expect(damagedInspectionInsuranceGate("pending_signature").allowed).toBe(true);
    expect(damagedInspectionInsuranceGate("signed").allowed).toBe(true);
    expect(inspectionDamageClearance(null).allowed).toBe(true);
    expect(inspectionDamageClearance("pending_signature").message).toBe(INSURANCE_DAMAGE_CLEAR_BLOCKED_MESSAGE);
    expect(inspectionDamageClearance("signed").message).toBe(INSURANCE_DAMAGE_CLEAR_BLOCKED_MESSAGE);
  });
});

describe("insurance damage form", () => {
  const photos = [{ id: photoId, fileName: "door.jpg", category: "damage" }];

  it("shows multiple marks, existing photographs, and Save & Continue", () => {
    const html = renderToString(
      <InsuranceDamageForm
        marks={[mark(), mark({ clientKey: "mark-2", description: "Rear frame scrape" })]}
        photos={photos}
        status="pending_signature"
        onChange={() => undefined}
        onSave={() => undefined}
      />,
    );

    expect(html).toContain("Insurance Damage Form");
    expect(html).toContain("Incident Number");
    expect(html).toContain("Quay Responsible");
    expect(html).toContain("Ferryspeed trailer diagram");
    expect(html).toContain("Curtain tear");
    expect(html).toContain("Rear frame scrape");
    expect(html).toContain("door.jpg");
    expect(html).toContain("Remove mark");
    expect(html).toContain("Save &amp; Continue");
    expect(html).toContain('value=""');
    expect(html).not.toContain("Send Damage Email");
  });

  it("shows a blank incident number and the quay responsible", () => {
    const html = renderToString(
      <InsuranceDamageForm
        marks={[mark()]}
        photos={photos}
        status="pending_signature"
        incidentNumber=""
        quayResponsible="Harbour Office"
        onChange={() => undefined}
        onSave={() => undefined}
      />,
    );

    expect(html).toContain("Incident Number");
    expect(html).toContain("Quay Responsible");
    expect(html).toContain("Harbour Office");
    expect(html).toContain('value=""');
  });

  it("keeps a signed report from being edited", () => {
    const html = renderToString(
      <InsuranceDamageForm
        marks={[mark()]}
        photos={photos}
        status="signed"
        onChange={() => undefined}
        onSave={() => undefined}
      />,
    );

    expect(html).toContain(INSURANCE_REPORT_SIGNED_MESSAGE);
    expect(html).not.toContain("Save &amp; Continue");
    expect(html).not.toContain("Remove mark");
  });
});

describe("insurance damage migration", () => {
  it("adds the form tables without copying inspection rows, photos, or damage emails", () => {
    expect(migration).toContain("create table if not exists public.insurance_damage_reports");
    expect(migration).toContain("create table if not exists public.insurance_damage_marks");
    expect(migration).toContain("create table if not exists public.insurance_damage_mark_photos");
    expect(migration).toContain("vessel_trailer_id uuid not null unique");
    expect(migration).toContain("status in ('pending_signature', 'signed')");
    expect(migration).toContain("This insurance report is signed and cannot be changed.");
    expect(migration).toContain("security invoker");
    expect(migration).toContain("grant execute on function public.save_pending_insurance_damage_report(uuid, uuid, text, jsonb) to authenticated");
    expect(migration).not.toContain("security definer\nset search_path = pg_catalog, public\nas $$\ndeclare\n  v_report_id");
    expect(migration).not.toContain("insert into public.vessel_inspection");
    expect(migration).not.toContain("operational_email_send_history");
    expect(migration).not.toContain("automatic_report_send_log");
    expect(migration).not.toContain("email_kind");
  });
});

describe("insurance damage workflow wiring", () => {
  it("uses the same form on desktop and mobile and reopens a pending report without the inspection save", () => {
    const boatCheck = readFileSync(
      path.resolve(process.cwd(), "src/app/dashboard/vessel-operations/[id]/boat-check/[vesselTrailerId]/page.tsx"),
      "utf8",
    );
    const mobile = readFileSync(path.resolve(process.cwd(), "src/components/mobile/mobile-inspection-panel.tsx"), "utf8");
    const pending = readFileSync(path.resolve(process.cwd(), "src/app/dashboard/vessel-operations/pending-signatures/page.tsx"), "utf8");
    const reopen = readFileSync(
      path.resolve(process.cwd(), "src/app/dashboard/vessel-operations/[id]/insurance-damage/[vesselTrailerId]/page.tsx"),
      "utf8",
    );
    const saveStart = boatCheck.indexOf("const handleSaveInspection");
    const saveSlice = boatCheck.slice(saveStart, boatCheck.indexOf("persistVesselInspectionDamage", saveStart));

    const fieldsetClose = boatCheck.lastIndexOf("</fieldset>");
    const loader = boatCheck.indexOf("<InsuranceDamageFormLoader");
    expect(loader).toBeGreaterThan(fieldsetClose);
    expect(boatCheck.slice(0, fieldsetClose)).not.toContain("<InsuranceDamageFormLoader");
    expect(boatCheck.slice(loader, loader + 700)).toContain("disabled={isReadOnly}");
    expect(boatCheck).toContain('<fieldset disabled={isReadOnly} className="contents">');
    expect(mobile).toContain("InsuranceDamageFormLoader");
    expect(mobile).not.toContain("<fieldset");
    expect(mobile).toContain("INSURANCE_FORM_REQUIRED_MESSAGE");
    expect(saveSlice.indexOf("readInsuranceDamageReportStatus")).toBeGreaterThan(-1);
    expect(saveSlice.indexOf("readInsuranceDamageReportStatus")).toBeLessThan(saveSlice.indexOf("setIsSaving(true)"));
    expect(saveSlice).not.toContain("save_pending_insurance_damage_report");
    expect(saveSlice).not.toContain("requestAutomaticDamageReport");
    expect(pending).toContain("Pending Signature");
    expect(pending).toContain("Reopen report");
    expect(pending).toContain("pending_signature");
    expect(reopen).not.toContain("persistVesselInspectionDamage");
    expect(reopen).not.toContain("requestAutomaticDamageReport");
    expect(reopen).not.toContain("sendEmail");
    expect(reopen).toContain("does not change the original inspection");
  });
});
