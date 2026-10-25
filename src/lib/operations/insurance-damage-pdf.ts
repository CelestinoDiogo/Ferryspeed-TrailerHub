import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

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

export type InsurancePdfPlan = {
  pageCount: number;
  boxes: InsurancePdfBox[];
  images: PdfImage[];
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
  addText(`Report reference: ${input.reportReference}`, 11);
  addText(`Trailer: ${recorded(input.trailerNumber)}`, 11);
  addText(`Vessel: ${recorded(input.vesselName)}`, 11);
  addText(`Voyage / sailing reference: ${recorded(input.sailingReference)}`, 11);
  addText(`Customer: ${recorded(input.customer)}`, 11);
  addText(`Booking reference: ${recorded(input.bookingReference)}`, 11);
  addText(`Inspection completed: ${recorded(input.inspectionCompletedAt)}`, 11);
  addText(`Report opened: ${recorded(input.reportCreatedAt)}`, 11);
  addText(`Report completed: ${input.completedAt}`, 11);
  addGap(8);

  const views = [...new Set(input.marks.map((mark) => mark.diagramView))];
  for (const view of views) {
    addText(`Diagram: ${view}`, 13);
    ensure(96);
    const diagramBottom = cursor - 90;
    boxes.push({ page, x: MARGIN, y: diagramBottom, width: 280, height: 90, diagramView: view });
    cursor = diagramBottom - 8;
    for (const mark of input.marks.filter((item) => item.diagramView === view)) {
      addText(`${mark.severity} ${recorded(mark.damageType)} - ${mark.description}`, 11);
    }
    addGap(6);
  }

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

  return { pageCount: page, boxes, images };
}

export async function buildInsuranceDamagePdf(input: InsurancePdfInput) {
  const plan = planInsuranceDamagePdf(input);
  if (insurancePdfTextOverlaps(plan.boxes)) {
    throw new Error("The insurance PDF layout overlapped.");
  }

  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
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
      if (box.height === 90) {
        pages[box.page - 1]?.drawRectangle({
          x: box.x,
          y: box.y,
          width: box.width,
          height: box.height,
          borderColor: rgb(0.05, 0.15, 0.28),
          borderWidth: 1,
        });
      }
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

  for (const box of plan.boxes.filter((item) => item.diagramView)) {
    const marks = input.marks.filter((mark) => mark.diagramView === box.diagramView);
    for (const mark of marks) {
      pages[box.page - 1]?.drawCircle({
        x: box.x + 16 + Math.min(1, Math.max(0, mark.positionX)) * (box.width - 32),
        y: box.y + 12 + (1 - Math.min(1, Math.max(0, mark.positionY))) * (box.height - 24),
        size: 5,
        color: rgb(0.85, 0.45, 0.08),
      });
    }
  }

  return document.save({ useObjectStreams: false });
}
