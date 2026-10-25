import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { shouldSkipTranslation } from "@/lib/ai/translation-policy";
import { parseConfiguredEmailList } from "@/lib/email/recipient-config";
import {
  assertPhotoStoragePathOwnership,
  buildDamageReportHtml,
  buildDamageReportSubject,
  buildDamageReportText,
  collectDamageReportAttachments,
  DamageAttachmentError,
  selectDamageReportPhotos,
} from "@/lib/reports/damage-report-email";
import { REPORT_FOOTER_LINE } from "@/lib/print/report-branding";

describe("damage report photo ownership", () => {
  const operationId = "11111111-1111-4111-8111-111111111111";
  const trailerId = "22222222-2222-4222-8222-222222222222";
  const otherTrailerId = "33333333-3333-4333-8333-333333333333";

  it("attaches only photos owned by the damaged trailer and prefers damage-category photos", () => {
    const selected = selectDamageReportPhotos({
      vesselOperationId: operationId,
      vesselTrailerId: trailerId,
      photos: [
        {
          id: "own-damage",
          vessel_trailer_id: trailerId,
          vessel_operation_id: operationId,
          category: "damage",
          storage_path: `vessel-inspections/${operationId}/${trailerId}/a.jpg`,
        },
        {
          id: "own-temp",
          vessel_trailer_id: trailerId,
          vessel_operation_id: operationId,
          category: "temperature",
          storage_path: `vessel-inspections/${operationId}/${trailerId}/b.jpg`,
        },
        {
          id: "other-damage",
          vessel_trailer_id: otherTrailerId,
          vessel_operation_id: operationId,
          category: "damage",
          storage_path: `vessel-inspections/${operationId}/${otherTrailerId}/c.jpg`,
        },
      ],
    });

    expect(selected.map((photo) => photo.id)).toEqual(["own-damage"]);
  });

  it("does not attach temperature photos when no damage-category photos exist", () => {
    const selected = selectDamageReportPhotos({
      vesselOperationId: operationId,
      vesselTrailerId: trailerId,
      photos: [
        {
          id: "inspection",
          vessel_trailer_id: trailerId,
          vessel_operation_id: operationId,
          category: "inspection",
          storage_path: `vessel-inspections/${operationId}/${trailerId}/d.jpg`,
        },
        {
          id: "temp",
          vessel_trailer_id: trailerId,
          vessel_operation_id: operationId,
          category: "temperature",
          storage_path: `vessel-inspections/${operationId}/${trailerId}/e.jpg`,
        },
      ],
    });

    expect(selected.map((photo) => photo.id)).toEqual(["inspection"]);
  });

  it("includes Boat Check photos when no damage-category photo exists and still rejects temperature photos", () => {
    const selected = selectDamageReportPhotos({
      vesselOperationId: operationId,
      vesselTrailerId: trailerId,
      photos: [
        {
          id: "boat-check",
          vessel_trailer_id: trailerId,
          vessel_operation_id: operationId,
          category: "Boat Check",
          storage_path: `vessel-inspections/${operationId}/${trailerId}/boat.jpg`,
        },
        {
          id: "temp",
          vessel_trailer_id: trailerId,
          vessel_operation_id: operationId,
          category: "temperature",
          storage_path: `vessel-inspections/${operationId}/${trailerId}/temp.jpg`,
        },
        {
          id: "seal",
          vessel_trailer_id: trailerId,
          vessel_operation_id: operationId,
          category: "seal",
          storage_path: `vessel-inspections/${operationId}/${trailerId}/seal.jpg`,
        },
      ],
    });

    expect(selected.map((photo) => photo.id)).toEqual(["boat-check"]);
  });

  it("sends without attachments when no damage photos were selected", async () => {
    const attachments = await collectDamageReportAttachments([], async () => null);
    expect(attachments).toEqual([]);
  });

  it("fails closed when a selected damage photo cannot be downloaded", async () => {
    await expect(
      collectDamageReportAttachments(
        [
          {
            id: "own-damage",
            vessel_trailer_id: trailerId,
            vessel_operation_id: operationId,
            category: "damage",
            storage_path: `vessel-inspections/${operationId}/${trailerId}/a.jpg`,
            file_name: "dent.jpg",
          },
        ],
        async () => null,
      ),
    ).rejects.toBeInstanceOf(DamageAttachmentError);
  });

  it("rejects storage paths that do not belong to the trailer", () => {
    expect(assertPhotoStoragePathOwnership(`vessel-inspections/${operationId}/${trailerId}/ok.jpg`, operationId, trailerId)).toBe(true);
    expect(assertPhotoStoragePathOwnership(`vessel-inspections/${operationId}/${otherTrailerId}/bad.jpg`, operationId, trailerId)).toBe(false);
    expect(assertPhotoStoragePathOwnership(`vessel-inspections/${operationId}/${trailerId}/../escape.jpg`, operationId, trailerId)).toBe(false);
  });

  it("builds a trailer-specific subject", () => {
    expect(buildDamageReportSubject({ trailerNumber: "DDF14", vesselName: "ISLANDER" })).toContain("DDF14");
    expect(buildDamageReportSubject({ trailerNumber: "DDF14", vesselName: "ISLANDER" })).not.toContain("full vessel report");
  });
});

describe("shared translation policy", () => {
  it("does not require an AI call when source and destination languages match", () => {
    expect(shouldSkipTranslation("en", "EN")).toBe(true);
    expect(shouldSkipTranslation("en", "pt")).toBe(false);
  });
});

describe("damage report recipient configuration", () => {
  it("fails safely when no recipient is configured", () => {
    expect(parseConfiguredEmailList(undefined, "", "  ")).toEqual([]);
  });

  it("parses configured recipients without hardcoding an address", () => {
    expect(parseConfiguredEmailList("ops@example.com, claims@example.com")).toEqual([
      "ops@example.com",
      "claims@example.com",
    ]);
  });
});

describe("damage report branding and OpenAI isolation", () => {
  const facts = {
    trailerNumber: "DDF14",
    vesselName: "ISLANDER",
    description: "Rear bumper dent.",
    notes: "Recorded during boat check.",
  };

  it("keeps the standard footer in both text and HTML bodies", () => {
    expect(buildDamageReportText(facts)).toContain(REPORT_FOOTER_LINE);
    expect(buildDamageReportHtml(facts)).toContain(REPORT_FOOTER_LINE);
    expect(buildDamageReportHtml(facts)).toContain("Damage Report");
  });

  it("does not require OpenAI to send a damage email", () => {
    const route = readFileSync(
      path.resolve(process.cwd(), "src/app/api/vessel-operations/[id]/damage-email/route.ts"),
      "utf8",
    );
    const openaiClient = readFileSync(path.resolve(process.cwd(), "src/lib/ai/openai-client.ts"), "utf8");
    const postStart = route.indexOf("export async function POST");
    const putStart = route.indexOf("export async function PUT");
    expect(postStart).toBeGreaterThan(-1);
    expect(putStart).toBeGreaterThan(postStart);
    expect(route.slice(postStart, putStart)).not.toContain("draftDamageEmailWording");
    expect(route.slice(postStart, putStart)).toContain("sendEmail");
    expect(route.slice(putStart)).toContain("draftDamageEmailWording");
    expect(route.slice(putStart)).toContain("AI wording is unavailable. Use the recorded damage notes.");
    expect(openaiClient).toContain("import \"server-only\"");
    expect(openaiClient).not.toContain("gmail");
  });
});

describe("damage email trigger", () => {
  it("exposes a manual send action and does not send from inspection save", () => {
    const boatCheck = readFileSync(
      path.resolve(process.cwd(), "src/app/dashboard/vessel-operations/[id]/boat-check/[vesselTrailerId]/page.tsx"),
      "utf8",
    );

    const sendControls = readFileSync(
      path.resolve(process.cwd(), "src/components/vessel/damage-email-send-controls.tsx"),
      "utf8",
    );
    expect(sendControls).toContain("Send Damage Email");
    expect(sendControls).toContain("beginSend");
    expect(boatCheck).toContain("DamageEmailSendControls");
    expect(boatCheck).toContain("handleSendDamageEmail");
    expect(boatCheck).toContain("setDamageEmailStatusKind(\"success\")");
    expect(boatCheck).toContain("setDamageEmailStatusKind(\"error\")");
    expect(boatCheck).toContain('resend: damageDeliveryState === "sent"');
    expect(boatCheck).toContain('acknowledgeUncertain: damageDeliveryState === "unknown"');
    const fieldsetClose = boatCheck.lastIndexOf("</fieldset>");
    const panel = boatCheck.indexOf('text-amber-200">Damage Report');
    expect(panel).toBeGreaterThan(fieldsetClose);
    expect(boatCheck).toContain('{damageChoice === "yes" || damageRecord ? (');
    expect(boatCheck.slice(panel, panel + 900)).not.toContain("disabled={isReadOnly}");
    const sendHandler = boatCheck.slice(boatCheck.indexOf("const handleSendDamageEmail"), boatCheck.indexOf("if (isLoading)"));
    expect(sendHandler).not.toContain("isReviewMode");
    expect(boatCheck).not.toContain("handleSaveInspection().then");
    const saveStart = boatCheck.indexOf("const handleSaveInspection");
    const saveEnd = boatCheck.indexOf("const requestDamageEmailApi");
    expect(saveStart).toBeGreaterThan(-1);
    expect(saveEnd).toBeGreaterThan(saveStart);
    expect(boatCheck.slice(saveStart, saveEnd)).not.toContain("damage-email");
  });
});

describe("damage email send history", () => {
  it("records trailer-scoped history and requires explicit resend", () => {
    const route = readFileSync(
      path.resolve(process.cwd(), "src/app/api/vessel-operations/[id]/damage-email/route.ts"),
      "utf8",
    );
    const migration = readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/062_operational_email_send_history.sql"),
      "utf8",
    );

    expect(migration).toContain("create table if not exists public.operational_email_send_history");
    expect(route).toContain("operational_email_send_history");
    expect(route).toContain("email_kind");
    expect(route).toContain("damage_report");
    expect(route).toContain("alreadySent: true");
    expect(route).toContain("Confirm resend to send again");
    expect(route).toContain("Inspection data was not changed");
  });
});
