// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { InsuranceDamageForm } from "@/components/vessel/insurance-damage-form";
import type { InsuranceDamageMarkDraft, InsuranceDamageReportStatus } from "@/lib/operations/insurance-damage-report";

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

const amberCircles = () => [...diagramButton().querySelectorAll("circle")].filter((circle) => circle.getAttribute("fill") === "#f59e0b");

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
    right: 320,
    bottom: 150,
    width: 320,
    height: 150,
    toJSON() {
      return {};
    },
  });
};

describe("insurance damage markers", () => {
  it("creates a numbered marker on the selected trailer view", () => {
    render(<MarkerHarness />);
    useSvgBounds();

    fireEvent.click(diagramButton(), { clientX: 64, clientY: 30 });

    expect(screen.getByText("Mark 1")).toBeInTheDocument();
    expect(amberCircles().map((circle) => [circle.getAttribute("cx"), circle.getAttribute("cy")])).toEqual([["64", "30"]]);

    fireEvent.click(screen.getByRole("button", { name: "Rear" }));

    expect(screen.getByText("Mark 2")).toBeInTheDocument();
    expect(amberCircles().map((circle) => circle.getAttribute("cx"))).not.toContain("64");
    expect(amberCircles().map((circle) => [circle.getAttribute("cx"), circle.getAttribute("cy")])).toEqual([["160", "67.5"]]);
  });

  it("keeps an existing mark visible and blocks new marks when the inspection is read-only", () => {
    render(<MarkerHarness disabled initialMarks={[leftMark]} />);

    expect(screen.getByText("Mark 1")).toBeInTheDocument();
    expect(screen.getByText("Existing left curtain mark")).toBeInTheDocument();
    expect(amberCircles().map((circle) => [circle.getAttribute("cx"), circle.getAttribute("cy")])).toEqual([["80", "60"]]);
    expect(diagramButton()).toBeDisabled();

    fireEvent.click(diagramButton(), { clientX: 64, clientY: 30 });

    expect(screen.getAllByText(/Mark /)).toHaveLength(1);
    expect(amberCircles()).toHaveLength(1);
  });

  it("keeps an existing mark visible and blocks new marks on a signed report", () => {
    render(<MarkerHarness status="signed" initialMarks={[leftMark]} />);

    expect(screen.getByText("Mark 1")).toBeInTheDocument();
    expect(amberCircles()).toHaveLength(1);
    expect(diagramButton()).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save & Continue" })).not.toBeInTheDocument();

    fireEvent.click(diagramButton(), { clientX: 200, clientY: 40 });

    expect(screen.getAllByText(/Mark /)).toHaveLength(1);
    expect(amberCircles().map((circle) => circle.getAttribute("cx"))).toEqual(["80"]);
  });
});
