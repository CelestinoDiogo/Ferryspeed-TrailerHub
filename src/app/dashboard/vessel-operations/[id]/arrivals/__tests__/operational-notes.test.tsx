// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { join } from "node:path";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VesselOperationalNotesEditor } from "@/app/dashboard/vessel-operations/[id]/components/vessel-operational-notes-editor";
import { VESSEL_DISCHARGE_NOTES_HELPER } from "@/lib/vessel-operational-notes";

const arrivalsPage = readFileSync(
  join(process.cwd(), "src/app/dashboard/vessel-operations/[id]/arrivals/page.tsx"),
  "utf8",
);
const workspacePage = readFileSync(join(process.cwd(), "src/app/dashboard/vessel-operations/[id]/page.tsx"), "utf8");
const hookSource = readFileSync(
  join(process.cwd(), "src/app/dashboard/vessel-operations/[id]/hooks/use-vessel-operation.ts"),
  "utf8",
);
const helperSource = readFileSync(join(process.cwd(), "src/lib/vessel-operational-notes.ts"), "utf8");
const arrivalActionsSource = readFileSync(
  join(process.cwd(), "src/app/dashboard/vessel-operations/[id]/components/vessel-arrival-trailer-actions.tsx"),
  "utf8",
);

afterEach(() => cleanup());

describe("Discharge Operational Notes", () => {
  it("loads existing notes into the optional Discharge editor", () => {
    render(
      <VesselOperationalNotesEditor
        notes="PRO817 off - stevedore says not working"
        helperText={VESSEL_DISCHARGE_NOTES_HELPER}
        saveLabel="Save Notes"
        textareaId="vessel-discharge-operational-notes"
        onSave={vi.fn()}
      />,
    );

    expect(screen.getByLabelText("Operational Notes (optional)")).toHaveValue(
      "PRO817 off - stevedore says not working",
    );
    expect(screen.getByText(VESSEL_DISCHARGE_NOTES_HELPER)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save Notes" })).toBeEnabled();
  });

  it("saves typed notes and can clear them without making notes required", async () => {
    const onSave = vi.fn(async () => undefined);
    render(
      <VesselOperationalNotesEditor
        notes="PRO817 off - stevedore says not working"
        helperText={VESSEL_DISCHARGE_NOTES_HELPER}
        saveLabel="Save Notes"
        onSave={onSave}
      />,
    );

    await userEvent.clear(screen.getByLabelText("Operational Notes (optional)"));
    await userEvent.type(screen.getByLabelText("Operational Notes (optional)"), "1st trailer 04:25");
    await userEvent.click(screen.getByRole("button", { name: "Save Notes" }));
    expect(onSave).toHaveBeenCalledWith("1st trailer 04:25");

    await userEvent.clear(screen.getByLabelText("Operational Notes (optional)"));
    await userEvent.click(screen.getByRole("button", { name: "Save Notes" }));
    expect(onSave).toHaveBeenLastCalledWith("");
  });

  it("uses the same vessel_operations.notes source as the workspace editor", () => {
    expect(arrivalsPage).toContain("VesselOperationalNotesEditor");
    expect(arrivalsPage).toContain("saveVesselOperationNotes");
    expect(arrivalsPage).toContain("notes={operation.notes}");
    expect(arrivalsPage).toContain("Save Notes");
    expect(arrivalsPage).toContain("VESSEL_DISCHARGE_NOTES_HELPER");
    expect(workspacePage).toContain("onSaveNotes={handleSaveOperationalNotes}");
    expect(hookSource).toContain("saveVesselOperationNotes(supabase, operation.id, notes)");
    expect(helperSource).toContain('.from("vessel_operations")');
    expect(helperSource).toContain("notes: normalized");
    expect(helperSource).toContain("notes.trim() || null");
    expect(arrivalsPage).not.toContain("operational_report_notes");
    expect(hookSource).not.toContain("operational_report_notes");
  });

  it("does not add notes as a required step in the discharge trailer actions", () => {
    expect(arrivalsPage).toContain("markVesselTrailerDischarged");
    expect(arrivalsPage).toContain("VesselArrivalTrailerActions");
    expect(arrivalsPage).not.toContain("if (!operation.notes");
    expect(arrivalsPage).not.toContain("handleSaveOperationalNotes(trailer");
    expect(arrivalActionsSource).not.toContain("Operational Notes");
    expect(arrivalActionsSource).toContain("Mark Arrived");
    expect(arrivalActionsSource).toContain("Confirm Reception");
  });
});
