"use client";

import {
  INSURANCE_DAMAGE_LOCATIONS,
  type InsuranceDamageDiagramView,
  type InsuranceDamageMarkDraft,
} from "@/lib/operations/insurance-damage-report";

type InsuranceTrailerDiagramProps = {
  view: InsuranceDamageDiagramView;
  marks: InsuranceDamageMarkDraft[];
  disabled: boolean;
  onViewChange: (view: InsuranceDamageDiagramView) => void;
  onPlace: (input: { view: InsuranceDamageDiagramView; x: number; y: number }) => void;
};

export function InsuranceTrailerDiagram({ view, marks, disabled, onViewChange, onPlace }: InsuranceTrailerDiagramProps) {
  const visibleMarks = marks.filter((mark) => mark.diagramView === view);

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {INSURANCE_DAMAGE_LOCATIONS.map((location) => (
          <button
            key={location.view}
            type="button"
            disabled={disabled}
            onClick={() => {
              onViewChange(location.view);
              onPlace({ view: location.view, x: location.x, y: location.y });
            }}
            className={`rounded-2xl px-3 py-2 text-xs font-semibold disabled:opacity-60 ${view === location.view ? "bg-cyan-500 text-slate-950" : "border border-white/10 bg-slate-950/80 text-white"}`}
          >
            {location.label}
          </button>
        ))}
      </div>
      <button
        type="button"
        disabled={disabled}
        aria-label="Ferryspeed trailer diagram"
        onClick={(event) => {
          const svg = event.currentTarget.querySelector("svg");
          const bounds = svg?.getBoundingClientRect() ?? event.currentTarget.getBoundingClientRect();
          const width = bounds.width || 1;
          const height = bounds.height || 1;
          onPlace({
            view,
            x: (event.clientX - bounds.left) / width,
            y: (event.clientY - bounds.top) / height,
          });
        }}
        className="mt-3 block w-full rounded-3xl border border-cyan-400/30 bg-slate-950 p-3 text-left disabled:opacity-60"
      >
        <svg viewBox="0 0 320 150" className="h-auto w-full" role="img" aria-hidden="true">
          <rect x="8" y="18" width="304" height="112" rx="16" fill="#0f172a" stroke="#67e8f9" strokeWidth="2" />
          <rect x="28" y="36" width="70" height="58" rx="8" fill="#164e63" />
          <rect x="112" y="32" width="150" height="70" rx="6" fill="#155e75" />
          <rect x="268" y="40" width="28" height="54" rx="4" fill="#0e7490" />
          <circle cx="78" cy="112" r="12" fill="#e2e8f0" />
          <circle cx="168" cy="112" r="12" fill="#e2e8f0" />
          <circle cx="214" cy="112" r="12" fill="#e2e8f0" />
          <text x="160" y="72" textAnchor="middle" fill="#ecfeff" fontSize="13">
            Ferryspeed trailer
          </text>
          {visibleMarks.map((mark) => (
            <circle
              key={mark.clientKey}
              cx={mark.positionX * 320}
              cy={mark.positionY * 150}
              r="7"
              fill="#f59e0b"
              stroke="#fff7ed"
              strokeWidth="2"
            />
          ))}
        </svg>
      </button>
      <p className="mt-2 text-xs text-slate-300">Select a location or tap the diagram to add another damage mark. Each mark keeps its own description and photographs.</p>
    </div>
  );
}
