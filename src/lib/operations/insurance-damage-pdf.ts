import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { APPROVED_TRAILER_DIAGRAM_PNG_BASE64 } from "@/lib/operations/insurance-trailer-diagram-png";
import {
  TRAILER_DIAGRAM_HEIGHT,
  TRAILER_DIAGRAM_REGIONS,
  TRAILER_DIAGRAM_WIDTH,
  viewMarkToSheetPoint,
} from "@/lib/operations/insurance-trailer-diagram-geometry";

export const INSURANCE_PDF_PAGE_WIDTH = 595.28;
export const INSURANCE_PDF_PAGE_HEIGHT = 841.89;

const MARGIN = 48;
const CONTENT_BOTTOM = 64;
const CONTENT_WIDTH = INSURANCE_PDF_PAGE_WIDTH - MARGIN * 2;

export type InsurancePdfMark = {
  diagramView: string;
  positionX: number;
  positionY: number;
  damageType: string | null;
  severity: string;
  description: string;
};

export type InsurancePdfPhoto = {
  fileName: string;
  bytes: Uint8Array;
  contentType: string;
};

export type InsurancePdfInput = {
  reportReference: string;
  trailerNumber: string;
  vesselName: string | null;
  sailingReference: string | null;
  customer: string | null;
  bookingReference: string | null;
  inspectionCompletedAt: string | null;
  reportCreatedAt: string | null;
  completedAt: string;
  incidentNumber?: string | null;
  quayResponsible?: string | null;
  signerName: string;
  operator: string | null;
  marks: InsurancePdfMark[];
  photos: InsurancePdfPhoto[];
  signaturePng: Uint8Array;
  logoPng: Uint8Array | null;
};

export type InsurancePdfBox = {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  text?: string;
  diagramView?: string;
};

type PdfImage = {
  id: string;
  bytes: Uint8Array;
  kind: "png" | "jpg";
  x: number;
  y: number;
  width: number;
  height: number;
  page: number;
};

export type InsurancePdfMarker = {
  page: number;
  number: number;
  view: string;
  label: string;
  x: number;
  y: number;
  radius: number;
};

export type InsurancePdfDiagram = {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  frame: { x: number; y: number; width: number; height: number };
};

export type InsurancePdfPlan = {
  pageCount: number;
  boxes: InsurancePdfBox[];
  images: PdfImage[];
  markers: InsurancePdfMarker[];
  diagram: InsurancePdfDiagram | null;
};

const MARKER_RADIUS_PX = 28;

let approvedDiagramBytes: Uint8Array | null = null;

export const approvedTrailerDiagramPng = () => {
  if (approvedDiagramBytes) {
    return approvedDiagramBytes;
  }

  const binary = atob(APPROVED_TRAILER_DIAGRAM_PNG_BASE64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  approvedDiagramBytes = bytes;
  return bytes;
};

export const trailerDiagramViewLabel = (view: string) => {
  const region = TRAILER_DIAGRAM_REGIONS.find((item) => item.view === view);
  if (region) {
    return region.label;
  }
  if (view === "undercarriage") {
    return "Undercarriage";
  }
  if (view === "interior") {
    return "Interior";
  }
  return view;
};

const clampUnit = (value: number) => {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
};

export const insurancePdfDiagramSize = () => {
  const imageWidth = (CONTENT_WIDTH - 8) / (1 + (2 * MARKER_RADIUS_PX) / TRAILER_DIAGRAM_WIDTH);
  const imageHeight = imageWidth * (TRAILER_DIAGRAM_HEIGHT / TRAILER_DIAGRAM_WIDTH);
  const pad = (MARKER_RADIUS_PX / TRAILER_DIAGRAM_WIDTH) * imageWidth + 4;
  return { imageWidth, imageHeight, pad, radius: (MARKER_RADIUS_PX / TRAILER_DIAGRAM_WIDTH) * imageWidth };
};

export const insurancePdfDiagramMarker = (
  diagram: { x: number; y: number; width: number; height: number },
  view: string,
  positionX: number,
  positionY: number,
) => {
  const sheet = viewMarkToSheetPoint(view, clampUnit(positionX), clampUnit(positionY));
  if (!sheet) {
    return null;
  }

  return {
    x: diagram.x + sheet.sheetX * diagram.width,
    y: diagram.y + (1 - sheet.sheetY) * diagram.height,
  };
};

const recorded = (value: string | null | undefined) => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : "Not recorded";
};

const printable = (value: string) => value.replace(/[^\x20-\x7E]/g, " ").replace(/ +/g, " ").trim();

const wrap = (value: string, size: number) => {
  const maxChars = Math.max(12, Math.floor(CONTENT_WIDTH / (size * 0.56)));
  const words = printable(value).split(/\s+/).filter(Boolean).flatMap((word) => {
    if (word.length <= maxChars) {
      return [word];
    }
    const pieces: string[] = [];
    for (let index = 0; index < word.length; index += maxChars) {
      pieces.push(word.slice(index, index + maxChars));
    }
    return pieces;
  });
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length > maxChars && current) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) {
    lines.push(current);
  }
  return lines.length > 0 ? lines : ["Not recorded"];
};

const boxesOverlap = (left: InsurancePdfBox, right: InsurancePdfBox) => {
  if (left.page !== right.page || left === right) {
    return false;
  }
  return left.x < right.x + right.width
    && left.x + left.width > right.x
    && left.y < right.y + right.height
    && left.y + left.height > right.y;
};

export const insurancePdfTextOverlaps = (boxes: InsurancePdfBox[]) => {
  const textBoxes = boxes.filter((box) => box.text);
  return textBoxes.some((box, index) => textBoxes.slice(index + 1).some((other) => boxesOverlap(box, other)));
};

export function planInsuranceDamagePdf(input: InsurancePdfInput): InsurancePdfPlan {
  const boxes: InsurancePdfBox[] = [];
  const images: PdfImage[] = [];
  const markers: InsurancePdfMarker[] = [];
  let diagram: InsurancePdfDiagram | null = null;
  let page = 0;
  let cursor = INSURANCE_PDF_PAGE_HEIGHT - MARGIN;

  const nextPage = () => {
    page += 1;
    cursor = INSURANCE_PDF_PAGE_HEIGHT - MARGIN;
  };

  const ensure = (height: number) => {
    if (cursor - height < CONTENT_BOTTOM) {
      nextPage();
    }
  };

  const addText = (text: string, size: number) => {
    for (const line of wrap(text, size)) {
      ensure(size + 5);
      const baseline = cursor - size;
      boxes.push({
        page,
        x: MARGIN,
        y: baseline,
        width: Math.min(CONTENT_WIDTH, Math.max(8, line.length * size * 0.56)),
        height: size,
        text: line,
      });
      cursor = baseline - 5;
    }
  };

  const addGap = (amount: number) => {
    cursor -= amount;
  };

  nextPage();
  if (input.logoPng) {
    ensure(52);
    images.push({
      id: "logo",
      bytes: input.logoPng,
      kind: "png",
      page,
      x: MARGIN,
      y: cursor - 44,
      width: 140,
      height: 44,
    });
    cursor -= 52;
  } else {
    addText("FERRYSPEED", 18);
  }

  addText("Insurance Damage Report", 16);
  addGap(6);
  addText(`Incident Number: ${input.incidentNumber?.trim() ?? ""}`, 11);
  addText(`Quay Responsible: ${input.quayResponsible?.trim() ?? ""}`, 11);
  addText(`TrailerHub Report Number: ${input.reportReference}`, 11);
  addText(`Trailer: ${recorded(input.trailerNumber)}`, 11);
  addText(`Vessel: ${recorded(input.vesselName)}`, 11);
  addText(`Voyage / sailing reference: ${recorded(input.sailingReference)}`, 11);
  addText(`Customer: ${recorded(input.customer)}`, 11);
  addText(`Booking reference: ${recorded(input.bookingReference)}`, 11);
  addText(`Inspection completed: ${recorded(input.inspectionCompletedAt)}`, 11);
  addText(`Report opened: ${recorded(input.reportCreatedAt)}`, 11);
  addText(`Report completed: ${input.completedAt}`, 11);
  addGap(8);

  addText("Trailer diagram", 13);
  const diagramSize = insurancePdfDiagramSize();
  const frameHeight = diagramSize.imageHeight + diagramSize.pad * 2;
  const frameWidth = diagramSize.imageWidth + diagramSize.pad * 2;
  ensure(frameHeight);
  const frameBottom = cursor - frameHeight;
  diagram = {
    page,
    x: MARGIN + diagramSize.pad,
    y: frameBottom + diagramSize.pad,
    width: diagramSize.imageWidth,
    height: diagramSize.imageHeight,
    frame: { x: MARGIN, y: frameBottom, width: frameWidth, height: frameHeight },
  };
  images.push({
    id: "trailer-diagram",
    bytes: approvedTrailerDiagramPng(),
    kind: "png",
    page,
    x: diagram.x,
    y: diagram.y,
    width: diagram.width,
    height: diagram.height,
  });
  cursor = frameBottom - 8;
  input.marks.forEach((mark, index) => {
    const label = trailerDiagramViewLabel(mark.diagramView);
    const point = insurancePdfDiagramMarker(diagram!, mark.diagramView, mark.positionX, mark.positionY);
    if (point) {
      markers.push({
        page: diagram!.page,
        number: index + 1,
        view: mark.diagramView,
        label,
        x: point.x,
        y: point.y,
        radius: diagramSize.radius,
      });
    }
    addText(`${index + 1}. ${label} - ${mark.severity} ${recorded(mark.damageType)} - ${mark.description}`, 11);
  });
  addGap(6);

  if (input.photos.length === 0) {
    addText("Associated photographs: none linked", 11);
  } else {
    addText("Associated photographs", 13);
    input.photos.forEach((photo, index) => {
      const kind = photo.contentType.includes("png") ? "png" : photo.contentType.includes("jpeg") || photo.contentType.includes("jpg") ? "jpg" : null;
      addText(photo.fileName || `Photograph ${index + 1}`, 11);
      if (!kind) {
        addText("This photograph is stored with the inspection and is not embedded because its format is not PNG or JPEG.", 10);
        return;
      }
      ensure(150);
      const imageBottom = cursor - 140;
      images.push({
        id: `photo-${index}`,
        bytes: photo.bytes,
        kind,
        page,
        x: MARGIN,
        y: imageBottom,
        width: 220,
        height: 140,
      });
      cursor = imageBottom - 8;
    });
  }

  addGap(8);
  addText("Signature", 13);
  ensure(70);
  images.push({
    id: "signature",
    bytes: input.signaturePng,
    kind: "png",
    page,
    x: MARGIN,
    y: cursor - 60,
    width: 180,
    height: 60,
  });
  cursor -= 68;
  addText(`Signer: ${input.signerName}`, 11);
  addText(`Operator: ${recorded(input.operator)}`, 11);
  addText(`Signed: ${input.completedAt}`, 11);

  for (let pageIndex = 0; pageIndex < page; pageIndex += 1) {
    boxes.push({
      page: pageIndex + 1,
      x: MARGIN,
      y: 24,
      width: CONTENT_WIDTH,
      height: 10,
      text: `${input.reportReference} · Page ${pageIndex + 1} of ${page}`,
    });
  }

  return { pageCount: page, boxes, images, markers, diagram };
}

export const insurancePdfDiagramCollides = (plan: InsurancePdfPlan) => {
  if (!plan.diagram) {
    return false;
  }

  const frame = {
    page: plan.diagram.page,
    x: plan.diagram.frame.x,
    y: plan.diagram.frame.y,
    width: plan.diagram.frame.width,
    height: plan.diagram.frame.height,
  };
  return plan.boxes.some((box) => Boolean(box.text) && boxesOverlap(frame, box));
};

export const insurancePdfMarkersFitDiagram = (plan: InsurancePdfPlan) => {
  if (!plan.diagram) {
    return plan.markers.length === 0;
  }

  const frame = plan.diagram.frame;
  return plan.markers.every((marker) =>
    marker.page === plan.diagram?.page
    && marker.x - marker.radius >= frame.x - 0.05
    && marker.x + marker.radius <= frame.x + frame.width + 0.05
    && marker.y - marker.radius >= frame.y - 0.05
    && marker.y + marker.radius <= frame.y + frame.height + 0.05,
  );
};

export async function buildInsuranceDamagePdf(input: InsurancePdfInput) {
  const plan = planInsuranceDamagePdf(input);
  if (insurancePdfTextOverlaps(plan.boxes)) {
    throw new Error("The insurance PDF layout overlapped.");
  }

  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const markerFont = await document.embedFont(StandardFonts.HelveticaBold);
  const pages = Array.from({ length: plan.pageCount }, () => document.addPage([INSURANCE_PDF_PAGE_WIDTH, INSURANCE_PDF_PAGE_HEIGHT]));
  const embedded = new Map<string, Awaited<ReturnType<PDFDocument["embedPng"]>>>();

  for (const image of plan.images) {
    const embeddedImage = image.kind === "png"
      ? await document.embedPng(image.bytes)
      : await document.embedJpg(image.bytes);
    embedded.set(image.id, embeddedImage);
    pages[image.page - 1]?.drawImage(embeddedImage, {
      x: image.x,
      y: image.y,
      width: image.width,
      height: image.height,
    });
  }

  for (const box of plan.boxes) {
    if (!box.text) {
      continue;
    }

    pages[box.page - 1]?.drawText(box.text, {
      x: box.x,
      y: box.y,
      size: box.height,
      font,
      color: rgb(0.06, 0.09, 0.16),
    });
  }

  for (const marker of plan.markers) {
    const markerPage = pages[marker.page - 1];
    markerPage?.drawCircle({
      x: marker.x,
      y: marker.y,
      size: marker.radius,
      color: rgb(213 / 255, 40 / 255, 40 / 255),
    });
    const label = String(marker.number);
    const fontSize = marker.radius * (label.length > 1 ? 0.8 : 1);
    const labelWidth = markerFont.widthOfTextAtSize(label, fontSize);
    markerPage?.drawText(label, {
      x: marker.x - labelWidth / 2,
      y: marker.y - fontSize * 0.35,
      size: fontSize,
      font: markerFont,
      color: rgb(1, 1, 1),
    });
  }

  return document.save({ useObjectStreams: false });
}
