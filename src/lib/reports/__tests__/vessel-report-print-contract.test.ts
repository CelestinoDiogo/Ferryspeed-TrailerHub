import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const printSource = readFileSync(
  path.resolve(process.cwd(), "src/app/dashboard/vessel-operations/[id]/print/page.tsx"),
  "utf8",
);
const printStylesSource = readFileSync(
  path.resolve(process.cwd(), "src/app/dashboard/vessel-operations/[id]/print/print-styles.tsx"),
  "utf8",
);
const consolidatedTable = printSource.match(/Consolidated Trailer Report[\s\S]*?<h2[^>]*>Damage Details/)?.[0] ?? "";
const inspectionPhotos = printSource.match(/Inspection Photos[\s\S]*?Operation Notes/)?.[0] ?? "";
const printPhotoRule = printStylesSource.match(
  /#print-report-root\.vessel-print-report \.print-photo-frame img \{[\s\S]*?\}/,
)?.[0] ?? "";
const printPhotoFrameRule = printStylesSource.match(
  /#print-report-root\.vessel-print-report \.print-photo-frame \{[\s\S]*?\}/,
)?.[0] ?? "";

describe("Vessel Report consolidated print contract", () => {
  it("shows total listed separately from expected", () => {
    expect(printSource).toContain(">Total Listed</p>");
    expect(printSource).toContain("reportData.statistics.totalTrailers");
    expect(printSource).toContain(">Expected</p>");
    expect(printSource).toContain("reportData.statistics.expectedTrailers");
  });

  it("keeps the approved operation-scoped columns", () => {
    for (const heading of ["Trailer", "Discharged Time", "Front Temp", "Rear Temp", "Damage", "Priority", "Notes"]) {
      expect(consolidatedTable).toContain(`>${heading}</th>`);
    }

    expect(printSource).toContain("formatVesselDateTime(trailer.dischargedAt)");
    expect(consolidatedTable).not.toContain("formatVesselDateTime(trailer.arrivedAt)");
    expect(consolidatedTable).not.toContain("formatVesselDateTime(trailer.arrivalTime)");
  });

  it("limits the consolidated table to temperature-required or damaged trailers", () => {
    expect(printSource).toContain("selectBoatReportTrailers");
    expect(printSource).toContain("Temperature-required and damaged trailers only.");
    expect(printSource).toContain("{boatReportTrailers.map((trailer) => (");
    expect(printSource).not.toContain("{reportData.trailers.map((trailer) => (");
  });
});

describe("Vessel Report inspection photo print layout", () => {
  it("returns each print photo to normal flow inside a bounded contain box", () => {
    expect(printPhotoRule).toContain("#print-report-root.vessel-print-report .print-photo-frame img");
    expect(printPhotoRule).toContain("position: static;");
    expect(printPhotoRule).toContain("height: 60mm !important;");
    expect(printPhotoRule).toContain("max-height: 60mm;");
    expect(printPhotoRule).toContain("object-fit: contain;");
    expect(printPhotoRule).toContain("object-position: center;");
    expect(printStylesSource).not.toContain("max-height: 95mm");
  });

  it("resets the print photo frame so it no longer reserves a shorter 4:3 box", () => {
    expect(printPhotoFrameRule).toContain("aspect-ratio: auto;");
    expect(printPhotoFrameRule).toContain("height: auto;");
    expect(printPhotoFrameRule).toContain("min-height: 0;");
    expect(printPhotoFrameRule).toContain("max-height: none;");
  });

  it("keeps two columns and keeps each photo card from splitting", () => {
    expect(printStylesSource).toContain("grid-template-columns: repeat(2, minmax(0, 1fr)) !important;");
    expect(printStylesSource).toContain(".vessel-print-report .print-photo-card");
    expect(printStylesSource).toContain("break-inside: avoid !important;");
  });

  it("keeps metadata in normal flow and leaves the screen card unchanged", () => {
    const frameIndex = inspectionPhotos.indexOf("print-photo-frame");
    const metadataIndex = inspectionPhotos.indexOf("Trailer: {photo.trailerNumber || trailer.trailerNumber}");
    expect(frameIndex).toBeGreaterThan(-1);
    expect(metadataIndex).toBeGreaterThan(frameIndex);
    expect(inspectionPhotos).toContain("Category: {photo.category ?? \"General\"}");
    expect(inspectionPhotos).toContain("Description: {photo.description?.trim() ? photo.description : \"-\"}");
    expect(inspectionPhotos).toContain("Uploaded by: {photo.uploadedBy?.trim() ? photo.uploadedBy : \"Unknown\"}");
    expect(inspectionPhotos).toContain("Uploaded: {formatVesselDateTime(photo.recordedAt)}");
    expect(inspectionPhotos).toContain("aspect-[4/3]");
    expect(inspectionPhotos).toContain("object-contain");
    expect(inspectionPhotos).toContain('className="detail-print-card print-photo-card overflow-hidden rounded-2xl border border-slate-200 bg-white"');
    expect(inspectionPhotos).toContain('className="rounded-3xl border border-slate-200 bg-slate-50 p-4"');
    expect(inspectionPhotos).not.toContain('className="detail-print-card rounded-3xl border border-slate-200 bg-slate-50 p-4"');
  });
});