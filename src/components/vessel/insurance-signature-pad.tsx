"use client";

import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";

type InsuranceSignaturePadProps = {
  disabled?: boolean;
  onChange: (signaturePng: string | null) => void;
};

export function InsuranceSignaturePad({ disabled = false, onChange }: InsuranceSignaturePadProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    const rect = canvas.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.floor(rect.width * ratio));
    canvas.height = Math.max(1, Math.floor(rect.height * ratio));
    const context = canvas.getContext("2d");
    if (!context) {
      return;
    }

    context.scale(ratio, ratio);
    context.lineWidth = 2.5;
    context.lineCap = "round";
    context.strokeStyle = "#0f172a";
  }, []);

  const point = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  };

  return (
    <div>
      <canvas
        ref={canvasRef}
        aria-label="Handwritten signature"
        className="h-36 w-full touch-none rounded-2xl border border-slate-300 bg-white"
        onPointerDown={(event) => {
          if (disabled) {
            return;
          }
          const canvas = canvasRef.current;
          const context = canvas?.getContext("2d");
          if (!context) {
            return;
          }
          drawingRef.current = true;
          canvas?.setPointerCapture(event.pointerId);
          const start = point(event);
          context.beginPath();
          context.moveTo(start.x, start.y);
        }}
        onPointerMove={(event) => {
          if (!drawingRef.current || disabled) {
            return;
          }
          const context = canvasRef.current?.getContext("2d");
          if (!context) {
            return;
          }
          const next = point(event);
          context.lineTo(next.x, next.y);
          context.stroke();
        }}
        onPointerUp={(event) => {
          if (!drawingRef.current) {
            return;
          }
          drawingRef.current = false;
          onChange(event.currentTarget.toDataURL("image/png"));
        }}
      />
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          const canvas = canvasRef.current;
          const context = canvas?.getContext("2d");
          if (!canvas || !context) {
            return;
          }
          context.clearRect(0, 0, canvas.width, canvas.height);
          onChange(null);
        }}
        className="mt-2 rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 disabled:opacity-60"
      >
        Clear signature
      </button>
    </div>
  );
}
