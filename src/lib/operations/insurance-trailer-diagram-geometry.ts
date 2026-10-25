import type { InsuranceDamageDiagramView } from "@/lib/operations/insurance-damage-report";

export const TRAILER_DIAGRAM_ASSET = "/insurance/ferryspeed-trailer-diagram.png";
export const TRAILER_DIAGRAM_WIDTH = 1536;
export const TRAILER_DIAGRAM_HEIGHT = 1024;

/** Drawing bounds on ferryspeed-trailer-diagram.png. Top is stored as roof. */
export const TRAILER_DIAGRAM_REGIONS: ReadonlyArray<{
  view: Extract<InsuranceDamageDiagramView, "right" | "left" | "front" | "rear" | "roof">;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}> = [
  { view: "right", label: "Right Side", x: 0.0156, y: 0.0234, width: 0.7331, height: 0.3262 },
  { view: "left", label: "Left Side", x: 0.0182, y: 0.3887, width: 0.7344, height: 0.3262 },
  { view: "front", label: "Front", x: 0.7962, y: 0.0059, width: 0.168, height: 0.3379 },
  { view: "rear", label: "Rear", x: 0.7936, y: 0.3887, width: 0.1751, height: 0.3398 },
  { view: "roof", label: "Top", x: 0.0436, y: 0.7568, width: 0.7051, height: 0.1924 },
];

const regionsOverlap = (
  left: (typeof TRAILER_DIAGRAM_REGIONS)[number],
  right: (typeof TRAILER_DIAGRAM_REGIONS)[number],
) =>
  left.x < right.x + right.width
  && left.x + left.width > right.x
  && left.y < right.y + right.height
  && left.y + left.height > right.y;

export const trailerDiagramRegionsOverlap = () =>
  TRAILER_DIAGRAM_REGIONS.some((region, index) =>
    TRAILER_DIAGRAM_REGIONS.slice(index + 1).some((other) => regionsOverlap(region, other)),
  );

export const sheetPointToViewMark = (sheetX: number, sheetY: number) => {
  if (!Number.isFinite(sheetX) || !Number.isFinite(sheetY)) {
    return null;
  }

  const region = TRAILER_DIAGRAM_REGIONS.find((item) =>
    sheetX >= item.x
    && sheetX <= item.x + item.width
    && sheetY >= item.y
    && sheetY <= item.y + item.height,
  );
  if (!region) {
    return null;
  }

  return {
    view: region.view,
    x: (sheetX - region.x) / region.width,
    y: (sheetY - region.y) / region.height,
  };
};

export const viewMarkToSheetPoint = (view: string, x: number, y: number) => {
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return null;
  }

  const region = TRAILER_DIAGRAM_REGIONS.find((item) => item.view === view);
  if (!region) {
    return null;
  }

  return {
    sheetX: region.x + x * region.width,
    sheetY: region.y + y * region.height,
  };
};

export const diagramMarkerPoint = (view: string, x: number, y: number) => {
  const sheet = viewMarkToSheetPoint(view, x, y);
  if (!sheet) {
    return null;
  }

  return {
    cx: sheet.sheetX * TRAILER_DIAGRAM_WIDTH,
    cy: sheet.sheetY * TRAILER_DIAGRAM_HEIGHT,
  };
};
