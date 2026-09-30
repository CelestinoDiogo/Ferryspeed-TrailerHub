// @vitest-environment jsdom

import { useState } from "react";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AddVesselTrailerForm } from "@/app/dashboard/vessel-operations/[id]/components/add-vessel-trailer-form";
import {
  applyAddTrailerFieldChange,
  type TrailerFormState,
} from "@/app/dashboard/vessel-operations/[id]/hooks/use-vessel-operation";

const initialForm = (): TrailerFormState => ({
  trailerNumber: "PFC100",
  ownershipType: "company",
  trailerSource: "company",
  externalCompany: "Supplier",
  plannedDestination: "Compound",
  priorityReason: "Urgent",
  manifestChangeReason: "",
  customer: "",
  bookingReference: "BK-1",
  fullLoadForCustomer: false,
  loadStatus: "Empty",
  expectedFrontTemperature: "-18",
  expectedRearTemperature: "-18",
  expectedTemperatureUnit: "C",
  priorityLevel: "priority",
  notes: "Planning note",
});

function Harness() {
  const [formState, setFormState] = useState(initialForm);
  return (
    <AddVesselTrailerForm
      editable
      isSaving={false}
      formState={formState}
      onFieldChange={(field, value) => setFormState((current) => applyAddTrailerFieldChange(current, field, value))}
      onAddTrailer={async () => undefined}
    />
  );
}

describe("Add Trailer Full Load control", () => {
  afterEach(() => {
    cleanup();
  });

  it("keeps the existing fields and leaves Full Load unchecked", () => {
    render(<Harness />);

    expect(screen.getByPlaceholderText("Trailer Number *")).toHaveValue("PFC100");
    expect(screen.getByPlaceholderText("External Company / Supplier")).toHaveValue("Supplier");
    expect(screen.getByPlaceholderText("Customer")).toHaveValue("");
    expect(screen.getByPlaceholderText("Booking Reference")).toHaveValue("BK-1");
    expect(screen.getByPlaceholderText("Planned Destination *")).toHaveValue("Compound");
    expect(screen.getByPlaceholderText("Load Status")).toBeEnabled();
    expect(screen.getByPlaceholderText("Load Status")).toHaveValue("Empty");
    expect(screen.getByPlaceholderText("Planning Notes")).toHaveValue("Planning note");
    expect(screen.getByRole("checkbox", { name: "Full Load for Customer" })).not.toBeChecked();
    expect(screen.queryByText("Direct Trailer")).not.toBeInTheDocument();
  });

  it("forces Loaded and requires customer when Full Load is checked", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole("checkbox", { name: "Full Load for Customer" }));

    expect(screen.getByRole("checkbox", { name: "Full Load for Customer" })).toBeChecked();
    expect(screen.getByPlaceholderText("Load Status")).toBeDisabled();
    expect(screen.getByPlaceholderText("Load Status")).toHaveValue("Loaded");
    expect(screen.getByPlaceholderText("Customer *")).toHaveAttribute("aria-required", "true");
    expect(screen.getByPlaceholderText("Booking Reference")).toBeEnabled();
    expect(screen.getByPlaceholderText("Planned Destination *")).toHaveValue("Compound");
    expect(screen.getByText("Customer is required. Load Status is Loaded. Booking Reference stays optional.")).toBeInTheDocument();
  });

  it("does not submit while saving is reported by the parent", () => {
    const onAddTrailer = vi.fn();
    render(
      <AddVesselTrailerForm
        editable
        isSaving
        formState={initialForm()}
        onFieldChange={() => undefined}
        onAddTrailer={onAddTrailer}
      />,
    );

    expect(screen.getByRole("button", { name: "Saving..." })).toBeDisabled();
  });
});
