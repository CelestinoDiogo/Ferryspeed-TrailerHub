// @vitest-environment jsdom

import { useState } from "react";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfirmReceptionModal } from "@/app/dashboard/vessel-operations/[id]/components/confirm-reception-modal";
import {
  reduceReceptionFormState,
  type ReceptionFormState,
} from "@/app/dashboard/vessel-operations/[id]/hooks/use-vessel-reception";
import type { VesselOperationTrailerRecord } from "@/lib/vessel-operations";

const trailer = {
  id: "trailer-1",
  vessel_operation_id: "operation-1",
  trailer_number: "PFC100",
  status: "arrived",
  priority_level: "normal",
  arrival_status: "arrived",
  arrived_at: "2026-09-29T10:00:00.000Z",
  inspection_completed_at: "2026-09-29T11:00:00.000Z",
} as VesselOperationTrailerRecord;

function ReceptionHarness({
  initial,
  onConfirm,
}: {
  initial: ReceptionFormState;
  onConfirm: () => Promise<unknown>;
}) {
  const [formState, setFormState] = useState(initial);

  return (
    <ConfirmReceptionModal
      error={null}
      formState={formState}
      isLoadingOptions={false}
      isOpen
      isSubmitting={false}
      nextAvailablePosition="P12"
      onClose={vi.fn()}
      onConfirm={onConfirm}
      onFieldChange={(field, value) => setFormState((current) => reduceReceptionFormState(current, field, value))}
      trailer={trailer}
    />
  );
}

const normalForm = (): ReceptionFormState => ({
  destination: "compound",
  loadStatus: "",
  customer: "",
  notes: "",
  fullLoadForCustomer: false,
});

describe("Confirm Reception Full Load control", () => {
  afterEach(() => {
    cleanup();
  });

  it("keeps Empty, Loaded, and Local available when Full Load is off", () => {
    render(<ReceptionHarness initial={normalForm()} onConfirm={vi.fn()} />);

    expect(screen.getByRole("checkbox", { name: "Full Load for Customer" })).not.toBeChecked();
    expect(screen.getByRole("option", { name: "Local Trailer" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Empty" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Loaded" })).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Optional customer")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm Reception" })).toBeEnabled();
  });

  it("requires a customer, forces Loaded, and hides Local when Full Load is on", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn(async () => undefined);
    render(<ReceptionHarness initial={{ ...normalForm(), destination: "local", loadStatus: "Empty" }} onConfirm={onConfirm} />);

    await user.click(screen.getByRole("checkbox", { name: "Full Load for Customer" }));

    expect(screen.queryByRole("option", { name: "Local Trailer" })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Empty" })).not.toBeInTheDocument();
    expect(screen.getByText("Loaded")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Compound" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Waiting Compound" })).toBeInTheDocument();
    expect(screen.getByRole("combobox")).toHaveValue("compound");
    expect(screen.getByRole("button", { name: "Confirm Full Load" })).toBeDisabled();

    await user.type(screen.getByPlaceholderText("Customer required"), "Island Fuels");
    expect(screen.getByRole("button", { name: "Confirm Full Load" })).toBeEnabled();

    await user.selectOptions(screen.getByRole("combobox"), "hold");
    expect(screen.getByText("Waiting Compound. The trailer stays Awaiting Position with no bay until delivery goes out.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Confirm Full Load" }));
    expect(onConfirm).toHaveBeenCalledOnce();
  });
});
