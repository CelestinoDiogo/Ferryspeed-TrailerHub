"use client";

import type { InsuranceDamageDiagramView, InsuranceDamageMarkDraft } from "@/lib/operations/insurance-damage-report";
import {
  diagramMarkerPoint,
  sheetPointToViewMark,
  TRAILER_DIAGRAM_ASSET,
  TRAILER_DIAGRAM_HEIGHT,
  TRAILER_DIAGRAM_WIDTH,
} from "@/lib/operations/insurance-trailer-diagram-geometry";

type InsuranceTrailerDiagramProps = {
  view: InsuranceDamageDiagramView;
  marks: InsuranceDamageMarkDraft[];
  disabled: boolean;
  onViewChange: (view: InsuranceDamageDiagramView) => void;
  onPlace: (input: { view: InsuranceDamageDiagramView; x: number; y: number }) => void;
};

export function InsuranceTrailerDiagram({ view, marks, disabled, onViewChange, onPlace }: InsuranceTrailerDiagramProps) {
  return (
    <div>
      <button
        type="button"
        disabled={disabled}
        aria-label="Ferryspeed trailer diagram"
        onClick={(event) => {
          if (disabled) {
            return;
          }

          const svg = event.currentTarget.querySelector("svg");
          const bounds = svg?.getBoundingClientRect() ?? event.currentTarget.getBoundingClientRect();
          const width = bounds.width || 1;
          const height = bounds.height || 1;
          const hit = sheetPointToViewMark(
            (event.clientX - bounds.left) / width,
            (event.clientY - bounds.top) / height,
          );
          if (!hit) {
            return;
          }

          onViewChange(hit.view);
          onPlace(hit);
        }}
        className="block w-full rounded-3xl border border-cyan-400/30 bg-white p-3 text-left disabled:opacity-60"
      >
        <svg viewBox={`0 0 ${TRAILER_DIAGRAM_WIDTH} ${TRAILER_DIAGRAM_HEIGHT}`} className="h-auto w-full" data-active-view={view} role="img">
          <image href={TRAILER_DIAGRAM_ASSET} x="0" y="0" width={TRAILER_DIAGRAM_WIDTH} height={TRAILER_DIAGRAM_HEIGHT} />
          {marks.map((mark, index) => {
            const point = diagramMarkerPoint(mark.diagramView, mark.positionX, mark.positionY);
            if (!point) {
              return null;
            }

            return (
              <g key={mark.clientKey} data-diagram-view={mark.diagramView} data-mark-number={index + 1}>
                <circle cx={point.cx} cy={point.cy} r="28" fill="#d52828" />
                <text
                  x={point.cx}
                  y={point.cy}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fill="#ffffff"
                  fontSize="26"
                  fontWeight="700"
                >
                  {index + 1}
                </text>
              </g>
            );
          })}
        </svg>
      </button>
      <p className="mt-2 text-xs text-slate-300">Tap a trailer view to add a damage mark. Each mark keeps its own description and photographs.</p>
    </div>
  );
}
