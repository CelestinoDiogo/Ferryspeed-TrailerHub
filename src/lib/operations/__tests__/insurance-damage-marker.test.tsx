// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { InsuranceDamageForm } from "@/components/vessel/insurance-damage-form";
import type { InsuranceDamageMarkDraft, InsuranceDamageReportStatus } from "@/lib/operations/insurance-damage-report";
import {
  diagramMarkerPoint,
  sheetPointToViewMark,
  TRAILER_DIAGRAM_HEIGHT,
  TRAILER_DIAGRAM_REGIONS,
  TRAILER_DIAGRAM_WIDTH,
} from "@/lib/operations/insurance-trailer-diagram-geometry";

afterEach(cleanup);

const leftMark: InsuranceDamageMarkDraft = {
  clientKey: "existing-left",
  diagramView: "left",
  positionX: 0.25,
  positionY: 0.4,
  damageType: "Dent",
  severity: "minor",
  description: "Existing left curtain mark",
  photoIds: [],
};

const interiorMark: InsuranceDamageMarkDraft = {
  clientKey: "existing-interior",
  diagramView: "interior",
  positionX: 0.5,
  positionY: 0.5,
  damageType: "Scratch",
  severity: "minor",
  description: "Existing interior scuff",
  photoIds: [],
};

function MarkerHarness({
  disabled = false,
  status = null,
  initialMarks = [],
}: {
  disabled?: boolean;
  status?: InsuranceDamageReportStatus | null;
  initialMarks?: InsuranceDamageMarkDraft[];
}) {
  const [marks, setMarks] = useState(initialMarks);
  return (
    <InsuranceDamageForm
      marks={marks}
      photos={[]}
      status={status}
      disabled={disabled}
      onChange={setMarks}
      onSave={() => undefined}
    />
  );
}

const diagramButton = () => screen.getByRole("button", { name: "Ferryspeed trailer diagram" });

const markerGroups = () => [...diagramButton().querySelectorAll("[data-diagram-view]")];

const useSvgBounds = () => {
  const svg = diagramButton().querySelector("svg");
  if (!svg) {
    throw new Error("The trailer diagram is missing.");
  }
  svg.getBoundingClientRect = () => ({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: TRAILER_DIAGRAM_WIDTH,
    bottom: TRAILER_DIAGRAM_HEIGHT,
    width: TRAILER_DIAGRAM_WIDTH,
    height: TRAILER_DIAGRAM_HEIGHT,
    toJSON() {
      return {};
    },
  });
};

const clickView = (view: (typeof TRAILER_DIAGRAM_REGIONS)[number]["view"], x = 0.5, y = 0.5) => {
  const region = TRAILER_DIAGRAM_REGIONS.find((item) => item.view === view);
  if (!region) {
    throw new Error(`Missing ${view} region`);
  }
  fireEvent.click(diagramButton(), {
    clientX: (region.x + x * region.width) * TRAILER_DIAGRAM_WIDTH,
    clientY: (region.y + y * region.height) * TRAILER_DIAGRAM_HEIGHT,
  });
};

describe("insurance damage markers", () => {
  it("creates a numbered marker on each approved trailer view", () => {
    render(<MarkerHarness />);
    useSvgBounds();

    for (const region of TRAILER_DIAGRAM_REGIONS) {
      clickView(region.view);
    }

    expect(screen.getByText("Mark 5")).toBeInTheDocument();
    expect(markerGroups().map((group) => group.getAttribute("data-diagram-view"))).toEqual([
      "right",
      "left",
      "front",
      "rear",
      "roof",
    ]);
    expect(markerGroups().map((group) => group.getAttribute("data-mark-number"))).toEqual(["1", "2", "3", "4", "5"]);
    expect(markerGroups().map((group) => group.querySelector("text")?.textContent)).toEqual(["1", "2", "3", "4", "5"]);
    expect(markerGroups().map((group) => group.querySelector("circle")?.getAttribute("fill"))).toEqual([
      "#d52828",
      "#d52828",
      "#d52828",
      "#d52828",
      "#d52828",
    ]);

    const rightCenter = diagramMarkerPoint("right", 0.5, 0.5);
    const rightCircle = markerGroups()[0]?.querySelector("circle");
    expect(Number(rightCircle?.getAttribute("cx"))).toBeCloseTo(rightCenter?.cx ?? 0, 4);
    expect(Number(rightCircle?.getAttribute("cy"))).toBeCloseTo(rightCenter?.cy ?? 0, 4);
    expect(diagramButton().querySelector("image")?.getAttribute("href")).toBe("/insurance/ferryspeed-trailer-diagram.png");
  });

  it("stores a click relative to the drawing that was hit", () => {
    render(<MarkerHarness />);
    useSvgBounds();
    clickView("left", 0.25, 0.4);

    const point = diagramMarkerPoint("left", 0.25, 0.4);
    const circle = markerGroups()[0]?.querySelector("circle");
    expect(markerGroups()[0]?.getAttribute("data-diagram-view")).toBe("left");
    expect(Number(circle?.getAttribute("cx"))).toBeCloseTo(point?.cx ?? 0, 4);
    expect(Number(circle?.getAttribute("cy"))).toBeCloseTo(point?.cy ?? 0, 4);
    const roundTrip = sheetPointToViewMark((point?.cx ?? 0) / TRAILER_DIAGRAM_WIDTH, (point?.cy ?? 0) / TRAILER_DIAGRAM_HEIGHT);
    expect(roundTrip?.view).toBe("left");
    expect(roundTrip?.x).toBeCloseTo(0.25, 6);
    expect(roundTrip?.y).toBeCloseTo(0.4, 6);
  });

  it("ignores a click that misses every trailer view", () => {
    render(<MarkerHarness />);
    useSvgBounds();

    fireEvent.click(diagramButton(), {
      clientX: 0.9896 * TRAILER_DIAGRAM_WIDTH,
      clientY: 0.9844 * TRAILER_DIAGRAM_HEIGHT,
    });

    expect(screen.queryByText("Mark 1")).not.toBeInTheDocument();
    expect(markerGroups()).toHaveLength(0);
  });

  it("keeps an existing mark on its saved position and still shows an interior mark", () => {
    render(<MarkerHarness initialMarks={[leftMark, interiorMark]} />);

    const point = diagramMarkerPoint("left", 0.25, 0.4);
    const circle = markerGroups()[0]?.querySelector("circle");
    expect(screen.getByText("Mark 1")).toBeInTheDocument();
    expect(screen.getByText("Mark 2")).toBeInTheDocument();
    expect(screen.getByText("Existing left curtain mark")).toBeInTheDocument();
    expect(screen.getByText("Existing interior scuff")).toBeInTheDocument();
    expect(markerGroups()).toHaveLength(1);
    expect(markerGroups()[0]?.getAttribute("data-diagram-view")).toBe("left");
    expect(markerGroups()[0]?.getAttribute("data-mark-number")).toBe("1");
    expect(Number(circle?.getAttribute("cx"))).toBeCloseTo(point?.cx ?? 0, 4);
    expect(Number(circle?.getAttribute("cy"))).toBeCloseTo(point?.cy ?? 0, 4);
    expect(diagramButton().querySelector("[data-diagram-view='interior']")).toBeNull();
  });

  it("keeps an existing mark visible and blocks new marks when the inspection is read-only", () => {
    render(<MarkerHarness disabled initialMarks={[leftMark]} />);
    useSvgBounds();

    expect(screen.getByText("Existing left curtain mark")).toBeInTheDocument();
    expect(markerGroups()).toHaveLength(1);
    expect(diagramButton()).toBeDisabled();

    clickView("right");

    expect(screen.getAllByText(/Mark /)).toHaveLength(1);
    expect(markerGroups()).toHaveLength(1);
    expect(markerGroups()[0]?.getAttribute("data-diagram-view")).toBe("left");
  });

  it("keeps an existing mark visible and blocks new marks on a signed report", () => {
    render(<MarkerHarness status="signed" initialMarks={[leftMark]} />);
    useSvgBounds();

    expect(markerGroups()).toHaveLength(1);
    expect(diagramButton()).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save & Continue" })).not.toBeInTheDocument();

    clickView("rear", 0.8, 0.3);

    expect(screen.getAllByText(/Mark /)).toHaveLength(1);
    expect(markerGroups()[0]?.getAttribute("data-diagram-view")).toBe("left");
  });
});
