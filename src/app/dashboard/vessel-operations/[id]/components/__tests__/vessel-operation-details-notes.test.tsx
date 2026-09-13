// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { join } from "node:path";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VesselOperationDetails } from "@/app/dashboard/vessel-operations/[id]/components/vessel-operation-details";
import type { VesselOperationRecord } from "@/lib/vessel-operations";

const detailsSource = readFileSync(
  join(process.cwd(), "src/app/dashboard/vessel-operations/[id]/components/vessel-operation-details.tsx"),
  "utf8",
);
const pageSource = readFileSync(join(process.cwd(), "src/app/dashboard/vessel-operations/[id]/page.tsx"), "utf8");
const hookSource = readFileSync(
  join(process.cwd(), "src/app/dashboard/vessel-operations/[id]/hooks/use-vessel-operation.ts"),
  "utf8",
);
const createPageSource = readFileSync(join(process.cwd(), "src/app/dashboard/vessel-operations/new/page.tsx"), "utf8");

afterEach(() => cleanup());

const operation = (overrides: Partial<VesselOperationRecord> = {}): VesselOperationRecord => ({
  id: "op-1",
  vessel_name: "MV Test",
  sailing_reference: "VY-1",
  origin_port: "Dover",
  berth: "4",
  expected_arrival_at: "2026-07-25T08:00:00.000Z",
  actual_arrival_at: "2026-07-25T08:12:00.000Z",
  status: "completed",
  list_status: "confirmed",
  notes: "PRO817 off - stevedore says not working",
  completed_at: "2026-07-25T10:00:00.000Z",
  final_locked_at: "2026-07-25T10:00:00.000Z",
  ...overrides,
});

describe("Vessel Operational Notes editor", () => {
  it("shows the optional editor after completion without depending on trailer editable state", async () => {
    const onSaveNotes = vi.fn(async () => undefined);
    render(
      <VesselOperationDetails
        operation={operation()}
        isSavingNotes={false}
        onSaveNotes={onSaveNotes}
      />,
    );

    expect(screen.getByLabelText("Operational Notes (optional)")).toHaveValue(
      "PRO817 off - stevedore says not working",
    );
    expect(
      screen.getByText("Add any operational facts, timings or events you want included in the final AI report."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();

    await userEvent.clear(screen.getByLabelText("Operational Notes (optional)"));
    await userEvent.type(screen.getByLabelText("Operational Notes (optional)"), "1st trailer 04:25");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(onSaveNotes).toHaveBeenCalledWith("1st trailer 04:25");
  });

  it("lets the operator clear notes back to empty", async () => {
    const onSaveNotes = vi.fn(async () => undefined);
    render(<VesselOperationDetails operation={operation()} onSaveNotes={onSaveNotes} />);

    await userEvent.clear(screen.getByLabelText("Operational Notes (optional)"));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(onSaveNotes).toHaveBeenCalledWith("");
  });

  it("keeps the workspace notes save path independent of trailer editability", () => {
    expect(pageSource).toContain("onSaveNotes={handleSaveOperationalNotes}");
    expect(pageSource).toContain("<VesselOperationDetails");
    expect(pageSource).not.toContain("onSaveNotes={editable");
    const saveFn = hookSource.slice(
      hookSource.indexOf("const handleSaveOperationalNotes"),
      hookSource.indexOf("const dismissSuccess"),
    );
    expect(saveFn).toContain("saveVesselOperationNotes(supabase, operation.id, notes)");
    expect(saveFn).not.toContain("editable");
    expect(saveFn).not.toContain("isReadOnly");
    expect(saveFn).not.toContain("operationStatus");
    expect(detailsSource).not.toContain("editable");
    expect(detailsSource).toContain("VesselOperationalNotesEditor");
    expect(detailsSource).toContain("VESSEL_WORKSPACE_NOTES_HELPER");
    expect(createPageSource).toContain("Operational Notes (optional)");
    expect(createPageSource).toContain(
      "Add any operational facts, timings or events you want included in the final AI report.",
    );
  });
});
