// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PlanningFullLoadControl } from "@/app/dashboard/vessel-operations/[id]/components/planning-full-load-control";
import { PLANNING_FULL_LOAD_LOCKED } from "@/lib/vessel-planning-full-load";

afterEach(() => {
  cleanup();
});

describe("Planning Full Load control", () => {
  it("starts unchecked and uses the Confirm Reception wording", () => {
    render(<PlanningFullLoadControl checked={false} onChange={() => undefined} />);

    expect(screen.getByRole("checkbox", { name: "Full Load for Customer" })).not.toBeChecked();
    expect(screen.queryByText(/Direct Trailer/)).not.toBeInTheDocument();
  });

  it("can be checked and explains that customer is required", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<PlanningFullLoadControl checked={false} onChange={onChange} />);

    await user.click(screen.getByRole("checkbox", { name: "Full Load for Customer" }));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("shows the checked state and stays read-only after reception", () => {
    render(
      <PlanningFullLoadControl
        checked
        disabled
        reason={PLANNING_FULL_LOAD_LOCKED}
        onChange={() => undefined}
      />,
    );

    expect(screen.getByRole("checkbox", { name: "Full Load for Customer" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Full Load for Customer" })).toBeDisabled();
    expect(screen.getByText(PLANNING_FULL_LOAD_LOCKED)).toBeInTheDocument();
    expect(screen.getByText(/Customer is required/)).toBeInTheDocument();
  });
});
