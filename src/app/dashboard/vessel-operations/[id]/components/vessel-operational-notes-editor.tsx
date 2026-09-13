"use client";

import { useEffect, useState } from "react";
import { VESSEL_OPERATIONAL_NOTES_LABEL } from "@/lib/vessel-operational-notes";

type VesselOperationalNotesEditorProps = {
  notes?: string | null;
  helperText: string;
  saveLabel?: string;
  textareaId?: string;
  isSaving?: boolean;
  onSave: (notes: string) => Promise<void> | void;
};

export function VesselOperationalNotesEditor({
  notes,
  helperText,
  saveLabel = "Save Notes",
  textareaId = "vessel-operational-notes",
  isSaving = false,
  onSave,
}: VesselOperationalNotesEditorProps) {
  const [notesValue, setNotesValue] = useState(notes ?? "");

  useEffect(() => {
    setNotesValue(notes ?? "");
  }, [notes]);

  return (
    <div>
      <label className="block text-sm font-semibold text-slate-200" htmlFor={textareaId}>
        {VESSEL_OPERATIONAL_NOTES_LABEL}
      </label>
      <p className="mt-1 text-sm text-slate-400">{helperText}</p>
      <textarea
        id={textareaId}
        rows={4}
        value={notesValue}
        onChange={(event) => setNotesValue(event.target.value)}
        disabled={isSaving}
        className="mt-3 w-full rounded-2xl border border-white/10 bg-slate-950/80 px-4 py-3 text-sm text-white outline-none disabled:cursor-not-allowed disabled:opacity-60"
      />
      <button
        type="button"
        onClick={() => void onSave(notesValue)}
        disabled={isSaving}
        className="mt-3 rounded-2xl bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {isSaving ? "Saving..." : saveLabel}
      </button>
    </div>
  );
}
