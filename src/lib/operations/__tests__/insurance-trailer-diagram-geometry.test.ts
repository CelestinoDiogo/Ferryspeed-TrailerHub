import { describe, expect, it } from "vitest";
import {
  diagramMarkerPoint,
  sheetPointToViewMark,
  TRAILER_DIAGRAM_HEIGHT,
  TRAILER_DIAGRAM_REGIONS,
  TRAILER_DIAGRAM_WIDTH,
  trailerDiagramRegionsOverlap,
  viewMarkToSheetPoint,
} from "@/lib/operations/insurance-trailer-diagram-geometry";

const center = (view: (typeof TRAILER_DIAGRAM_REGIONS)[number]["view"]) => {
  const region = TRAILER_DIAGRAM_REGIONS.find((item) => item.view === view);
  if (!region) {
    throw new Error(`Missing ${view} region`);
  }

  return {
    sheetX: region.x + region.width / 2,
    sheetY: region.y + region.height / 2,
  };
};

describe("trailer diagram geometry", () => {
  it("keeps a separate hit region for each approved view", () => {
    expect(TRAILER_DIAGRAM_REGIONS.map((region) => [region.view, region.label])).toEqual([
      ["right", "Right Side"],
      ["left", "Left Side"],
      ["front", "Front"],
      ["rear", "Rear"],
      ["roof", "Top"],
    ]);
    expect(trailerDiagramRegionsOverlap()).toBe(false);
  });

  it("maps a sheet click into that view's own 0–1 coordinates", () => {
    for (const region of TRAILER_DIAGRAM_REGIONS) {
      const point = center(region.view);
      const hit = sheetPointToViewMark(point.sheetX, point.sheetY);
      const corner = sheetPointToViewMark(region.x, region.y);
      expect(hit?.view).toBe(region.view);
      expect(hit?.x).toBeCloseTo(0.5, 6);
      expect(hit?.y).toBeCloseTo(0.5, 6);
      expect(corner?.view).toBe(region.view);
      expect(corner?.x).toBeCloseTo(0, 6);
      expect(corner?.y).toBeCloseTo(0, 6);
    }

    expect(sheetPointToViewMark(0.9896, 0.9844)).toBeNull();
  });

  it("keeps a saved mark's normalized position inside its original view", () => {
    expect(viewMarkToSheetPoint("left", 0.25, 0.4)).toEqual({
      sheetX: 0.0182 + 0.25 * 0.7344,
      sheetY: 0.3887 + 0.4 * 0.3262,
    });
    expect(diagramMarkerPoint("left", 0.25, 0.4)).toEqual({
      cx: (0.0182 + 0.25 * 0.7344) * TRAILER_DIAGRAM_WIDTH,
      cy: (0.3887 + 0.4 * 0.3262) * TRAILER_DIAGRAM_HEIGHT,
    });
    expect(viewMarkToSheetPoint("roof", 0.5, 0.5)?.sheetY).toBeGreaterThan(0.75);
  });

  it("leaves undercarriage and interior marks off the approved sheet", () => {
    expect(viewMarkToSheetPoint("undercarriage", 0.58, 0.72)).toBeNull();
    expect(viewMarkToSheetPoint("interior", 0.5, 0.5)).toBeNull();
    expect(diagramMarkerPoint("undercarriage", 0.2, 0.3)).toBeNull();
  });
});
