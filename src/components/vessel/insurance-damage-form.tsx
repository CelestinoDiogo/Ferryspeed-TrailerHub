"use client";

import { useState } from "react";
import { InsuranceTrailerDiagram } from "@/components/vessel/insurance-trailer-diagram";
import {
  LIVE_VESSEL_INSPECTION_DAMAGE_SEVERITIES,
} from "@/lib/operations/persist-inspection-damage";
import {
  clampDiagramPosition,
  INSURANCE_REPORT_SIGNED_MESSAGE,
  type InsuranceDamageDiagramView,
  type InsuranceDamageMarkDraft,
  type InsuranceDamagePhotoOption,
  type InsuranceDamageReportStatus,
} from "@/lib/operations/insurance-damage-report";

const DAMAGE_TYPES = ["Dent", "Scratch", "Broken Light", "Door Damage", "Curtain Damage", "Tyre Damage", "Tail Lift Damage", "Other"];

const SEVERITY_LABELS: Record<(typeof LIVE_VESSEL_INSPECTION_DAMAGE_SEVERITIES)[number], string> = {
  minor: "Minor",
  moderate: "Moderate",
  major: "Major",
  critical: "Critical",
};

type InsuranceDamageFormProps = {
  marks: InsuranceDamageMarkDraft[];
  photos: InsuranceDamagePhotoOption[];
  status: InsuranceDamageReportStatus | null;
  incidentNumber?: string;
  quayResponsible?: string;
  disabled?: boolean;
  saving?: boolean;
  message?: string | null;
  error?: string | null;
  onChange: (marks: InsuranceDamageMarkDraft[]) => void;
  onDetailsChange?: (details: { incidentNumber: string; quayResponsible: string }) => void;
  onSave: () => void;
};

const nextKey = () => {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }

  return `mark-${Date.now()}-${Math.random().toString(16).slice(2)}`;
};

export function InsuranceDamageForm({
  marks,
  photos,
  status,
  incidentNumber = "",
  quayResponsible = "",
  disabled = false,
  saving = false,
  message = null,
  error = null,
  onChange,
  onDetailsChange,
  onSave,
}: InsuranceDamageFormProps) {
  const [view, setView] = useState<InsuranceDamageDiagramView>("left");
  const signed = status === "signed";
  const locked = signed || disabled || saving;

  const addMark = (input: { view: InsuranceDamageDiagramView; x: number; y: number }) => {
    if (locked) {
      return;
    }

    setView(input.view);
    onChange([
      ...marks,
      {
        clientKey: nextKey(),
        diagramView: input.view,
        positionX: clampDiagramPosition(input.x),
        positionY: clampDiagramPosition(input.y),
        damageType: "",
        severity: "minor",
        description: "",
        photoIds: [],
      },
    ]);
  };

  const updateMark = (clientKey: string, patch: Partial<InsuranceDamageMarkDraft>) => {
    if (locked) {
      return;
    }

    onChange(marks.map((mark) => (mark.clientKey === clientKey ? { ...mark, ...patch } : mark)));
  };

  return (
    <section className="mt-4 rounded-3xl border border-cyan-400/30 bg-slate-950/50 p-4" aria-label="Insurance Damage Form">
      <p className="text-sm font-semibold uppercase tracking-[0.3em] text-cyan-300">Insurance Damage Form</p>
      <p className="mt-2 text-sm text-slate-300">
        {signed
          ? INSURANCE_REPORT_SIGNED_MESSAGE
          : "Save & Continue keeps this report under Pending Signature. It does not sign the report, create a PDF, or send an email."}
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-sm text-slate-200">
          Incident Number
          <input
            value={incidentNumber}
            maxLength={80}
            disabled={locked}
            onChange={(event) => onDetailsChange?.({ incidentNumber: event.target.value, quayResponsible })}
            className="mt-1 w-full rounded-2xl border border-white/10 bg-slate-950 px-3 py-2 text-sm"
          />
        </label>
        <label className="text-sm text-slate-200">
          Quay Responsible
          <input
            value={quayResponsible}
            maxLength={120}
            disabled={locked}
            onChange={(event) => onDetailsChange?.({ incidentNumber, quayResponsible: event.target.value })}
            className="mt-1 w-full rounded-2xl border border-white/10 bg-slate-950 px-3 py-2 text-sm"
          />
        </label>
      </div>
      <div className="mt-4">
        <InsuranceTrailerDiagram view={view} marks={marks} disabled={locked} onViewChange={setView} onPlace={addMark} />
      </div>
      <div className="mt-4 space-y-3">
        {marks.length === 0 ? <p className="text-sm text-slate-400">No damage marks yet.</p> : null}
        {marks.map((mark, index) => (
          <article key={mark.clientKey} className="rounded-2xl border border-white/10 bg-slate-900/80 p-3">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-semibold text-white">Mark {index + 1}</p>
              {locked ? null : (
                <button
                  type="button"
                  onClick={() => onChange(marks.filter((item) => item.clientKey !== mark.clientKey))}
                  className="rounded-xl border border-rose-400/40 px-3 py-1 text-xs font-semibold text-rose-100"
                >
                  Remove mark
                </button>
              )}
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="text-sm text-slate-200">
                Damage type
                <select
                  value={mark.damageType}
                  disabled={locked}
                  onChange={(event) => updateMark(mark.clientKey, { damageType: event.target.value })}
                  className="mt-1 w-full rounded-2xl border border-white/10 bg-slate-950 px-3 py-2 text-sm"
                >
                  <option value="">Select type</option>
                  {DAMAGE_TYPES.map((item) => (
                    <option key={item} value={item}>{item}</option>
                  ))}
                </select>
              </label>
              <label className="text-sm text-slate-200">
                Severity
                <select
                  value={mark.severity}
                  disabled={locked}
                  onChange={(event) => updateMark(mark.clientKey, { severity: event.target.value as InsuranceDamageMarkDraft["severity"] })}
                  className="mt-1 w-full rounded-2xl border border-white/10 bg-slate-950 px-3 py-2 text-sm"
                >
                  {LIVE_VESSEL_INSPECTION_DAMAGE_SEVERITIES.map((item) => (
                    <option key={item} value={item}>{SEVERITY_LABELS[item]}</option>
                  ))}
                </select>
              </label>
              <label className="text-sm text-slate-200 sm:col-span-2">
                Description
                <textarea
                  rows={2}
                  value={mark.description}
                  disabled={locked}
                  onChange={(event) => updateMark(mark.clientKey, { description: event.target.value })}
                  className="mt-1 w-full rounded-2xl border border-white/10 bg-slate-950 px-3 py-2 text-sm"
                />
              </label>
            </div>
            <fieldset className="mt-3" disabled={locked}>
              <legend className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-400">Existing photographs</legend>
              {photos.length === 0 ? <p className="mt-2 text-sm text-slate-400">No saved inspection photos yet.</p> : null}
              <div className="mt-2 space-y-2">
                {photos.map((photo) => {
                  const checked = mark.photoIds.includes(photo.id);
                  return (
                    <label key={photo.id} className="flex items-center gap-2 text-sm text-slate-200">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(event) => {
                          const photoIds = event.target.checked
                            ? [...mark.photoIds, photo.id]
                            : mark.photoIds.filter((id) => id !== photo.id);
                          updateMark(mark.clientKey, { photoIds });
                        }}
                      />
                      {photo.fileName?.trim() || photo.category || "Inspection photo"}
                    </label>
                  );
                })}
              </div>
            </fieldset>
          </article>
        ))}
      </div>
      {message ? <p className="mt-3 text-sm text-emerald-200">{message}</p> : null}
      {error ? <p className="mt-3 text-sm text-rose-200">{error}</p> : null}
      {signed ? null : (
        <button
          type="button"
          onClick={onSave}
          disabled={locked}
          className="mt-4 w-full rounded-2xl bg-cyan-500 px-4 py-3 text-sm font-semibold text-slate-950 disabled:opacity-60"
        >
          {saving ? "Saving..." : "Save & Continue"}
        </button>
      )}
    </section>
  );
}
