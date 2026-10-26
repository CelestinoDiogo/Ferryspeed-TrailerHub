import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import {
  approvedTrailerDiagramPng,
  buildInsuranceDamagePdf,
  insurancePdfDiagramCollides,
  insurancePdfDiagramMarker,
  insurancePdfMarkersFitDiagram,
  insurancePdfTextOverlaps,
  planInsuranceDamagePdf,
  type InsurancePdfInput,
} from "@/lib/operations/insurance-damage-pdf";
import {
  TRAILER_DIAGRAM_HEIGHT,
  TRAILER_DIAGRAM_WIDTH,
  viewMarkToSheetPoint,
} from "@/lib/operations/insurance-trailer-diagram-geometry";

const png = Uint8Array.from(Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
));

const marks = [
  { diagramView: "right", positionX: 0.25, positionY: 0.4, damageType: "Dent", severity: "minor", description: "Right side panel dent" },
  { diagramView: "left", positionX: 0.62, positionY: 0.55, damageType: "Scratch", severity: "moderate", description: "Left side scratch" },
  { diagramView: "front", positionX: 0.5, positionY: 0.35, damageType: "Broken Light", severity: "major", description: "Front lamp damage" },
  { diagramView: "rear", positionX: 0.3, positionY: 0.7, damageType: "Door Damage", severity: "minor", description: "Rear door scuff" },
  { diagramView: "roof", positionX: 0.8, positionY: 0.45, damageType: "Dent", severity: "minor", description: "Top panel dent" },
  { diagramView: "undercarriage", positionX: 0.4, positionY: 0.5, damageType: "Other", severity: "moderate", description: "Undercarriage note remains" },
  { diagramView: "interior", positionX: 0.5, positionY: 0.5, damageType: "Scratch", severity: "minor", description: "Interior note remains" },
];

const pdfInput: InsurancePdfInput = {
  reportReference: "IDR-EXAMPLE1-DEMO",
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
  marks,
  photos: [{ fileName: "example-photo.png", bytes: png, contentType: "image/png" }],
  signaturePng: png,
  logoPng: png,
};

describe("insurance PDF trailer diagram", () => {
  it("embeds the approved artwork and places each view's marker on that drawing", async () => {
    const artwork = readFileSync(path.resolve(process.cwd(), "public/insurance/ferryspeed-trailer-diagram.png"));
    const embedded = approvedTrailerDiagramPng();
    expect(createHash("sha256").update(embedded).digest("hex")).toBe(createHash("sha256").update(artwork).digest("hex"));

    const plan = planInsuranceDamagePdf(pdfInput);
    const diagram = plan.diagram;
    const text = plan.boxes.map((box) => box.text ?? "").join("\n");
    if (!diagram) {
      throw new Error("The trailer diagram was not planned.");
    }

    expect(diagram.width / diagram.height).toBeCloseTo(TRAILER_DIAGRAM_WIDTH / TRAILER_DIAGRAM_HEIGHT, 5);
    expect(plan.images.find((image) => image.id === "trailer-diagram")?.bytes).toBe(embedded);
    expect(plan.markers.map((marker) => [marker.number, marker.view, marker.label])).toEqual([
      [1, "right", "Right Side"],
      [2, "left", "Left Side"],
      [3, "front", "Front"],
      [4, "rear", "Rear"],
      [5, "roof", "Top"],
    ]);
    expect(text).toContain("6. Undercarriage - moderate Other - Undercarriage note remains");
    expect(text).toContain("7. Interior - minor Scratch - Interior note remains");
    expect(text).toContain("Top panel dent");
    expect(text).toContain("Signature");
    expect(text).toContain("Example Signer");
    expect(text).toContain("example-photo.png");
    expect(plan.images.map((image) => image.id)).toEqual(["logo", "trailer-diagram", "photo-0", "signature"]);
    expect(insurancePdfTextOverlaps(plan.boxes)).toBe(false);
    expect(insurancePdfDiagramCollides(plan)).toBe(false);
    expect(insurancePdfMarkersFitDiagram(plan)).toBe(true);

    for (const marker of plan.markers) {
      const mark = marks[marker.number - 1];
      const expected = insurancePdfDiagramMarker(diagram, marker.view, mark?.positionX ?? 0, mark?.positionY ?? 0);
      const sheet = viewMarkToSheetPoint(marker.view, mark?.positionX ?? 0, mark?.positionY ?? 0);
      expect(expected).not.toBeNull();
      expect(marker.x).toBeCloseTo(expected?.x ?? 0, 4);
      expect(marker.y).toBeCloseTo(expected?.y ?? 0, 4);
      expect((marker.x - diagram.x) / diagram.width).toBeCloseTo(sheet?.sheetX ?? -1, 4);
      expect(1 - (marker.y - diagram.y) / diagram.height).toBeCloseTo(sheet?.sheetY ?? -1, 4);
    }

    const front = plan.markers.find((marker) => marker.view === "front");
    expect(Math.abs((front?.x ?? 0) - (diagram.x + diagram.width / 2))).toBeGreaterThan(diagram.width * 0.2);
    const top = plan.markers.find((marker) => marker.view === "roof");
    const right = plan.markers.find((marker) => marker.view === "right");
    expect(top?.y ?? 0).toBeLessThan(right?.y ?? 0);

    const scaled = { x: 12, y: 30, width: diagram.width * 2, height: diagram.height * 2 };
    const originalPoint = insurancePdfDiagramMarker(diagram, "left", 0.62, 0.55);
    const scaledPoint = insurancePdfDiagramMarker(scaled, "left", 0.62, 0.55);
    expect(((originalPoint?.x ?? 0) - diagram.x) / diagram.width).toBeCloseTo(((scaledPoint?.x ?? 0) - scaled.x) / scaled.width, 6);
    expect(((originalPoint?.y ?? 0) - diagram.y) / diagram.height).toBeCloseTo(((scaledPoint?.y ?? 0) - scaled.y) / scaled.height, 6);

    const bytes = await buildInsuranceDamagePdf(pdfInput);
    const raw = Buffer.from(bytes);
    const document = await PDFDocument.load(bytes);
    expect(raw.subarray(0, 5).toString("utf8")).toBe("%PDF-");
    const pdfText = raw.toString("latin1");
    expect(pdfText).toContain("/Width 1536");
    expect(pdfText).toContain("/Height 1024");
    expect(pdfText.match(/\/Subtype\s*\/Image/g)?.length ?? 0).toBeGreaterThanOrEqual(plan.images.length);
    expect(document.getPageCount()).toBe(plan.pageCount);
  });

  it("downloads the stored signed PDF instead of generating a new one", () => {
    const pdfRoute = readFileSync(
      path.resolve(process.cwd(), "src/app/api/vessel-operations/[id]/insurance-damage/pdf/route.ts"),
      "utf8",
    );
    const server = readFileSync(path.resolve(process.cwd(), "src/lib/operations/insurance-report-server.ts"), "utf8");

    expect(pdfRoute).toContain("downloadInsuranceDamagePdf");
    expect(pdfRoute).not.toContain("buildInsuranceDamagePdf");
    const allocated = server.indexOf('rpc("allocate_insurance_report_reference"');
    const generated = server.indexOf("await buildInsuranceDamagePdf");
    const signed = server.indexOf('rpc("sign_insurance_damage_report"');
    expect(allocated).toBeGreaterThan(-1);
    expect(allocated).toBeLessThan(generated);
    expect(generated).toBeLessThan(signed);
    expect(server).not.toContain("createInsuranceReportReference");
    expect(server).not.toContain("update(");
  });
});
