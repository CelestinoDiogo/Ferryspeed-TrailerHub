type PlanningFullLoadControlProps = {
  checked: boolean;
  disabled?: boolean;
  reason?: string | null;
  className?: string;
  onChange: (checked: boolean) => void;
};

export function PlanningFullLoadControl({
  checked,
  disabled = false,
  reason = null,
  className,
  onChange,
}: PlanningFullLoadControlProps) {
  return (
    <div className={className}>
      <label className="flex min-h-12 items-center gap-3 rounded-2xl border border-cyan-400/30 bg-slate-950/80 px-4 py-3 text-sm text-white">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        Full Load for Customer
      </label>
      {checked ? (
        <p className="mt-2 text-sm text-slate-300">Customer is required. The trailer is received Loaded and one scheduled delivery is created.</p>
      ) : null}
      {reason ? <p className="mt-2 text-sm text-amber-100">{reason}</p> : null}
    </div>
  );
}
