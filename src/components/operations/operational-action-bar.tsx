"use client";

import type { ReactNode } from "react";

type ActionBarOption = {
  value: string;
  label: string;
};

type OperationalActionBarProps = {
  moduleLabel: string;
  searchValue: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder?: string;
  prefixOptions?: ActionBarOption[];
  prefixValue?: string;
  onPrefixChange?: (value: string) => void;
  statusOptions?: ActionBarOption[];
  statusValue?: string;
  onStatusChange?: (value: string) => void;
  escortOptions?: ActionBarOption[];
  escortValue?: string;
  onEscortChange?: (value: string) => void;
  sortOptions?: ActionBarOption[];
  sortValue?: string;
  onSortChange?: (value: string) => void;
  selectedCount?: number;
  primaryActions?: ReactNode;
  secondaryActions?: ReactNode;
  customerOptions?: ActionBarOption[];
  customerValue?: string;
  onCustomerChange?: (value: string) => void;
  filterLayout?: "fixed" | "wrap";
  actionsLayout?: "inline" | "stack";
  className?: string;
};

export function OperationalActionBar({
  moduleLabel,
  searchValue,
  onSearchChange,
  searchPlaceholder = "Search trailer",
  prefixOptions,
  prefixValue,
  onPrefixChange,
  statusOptions,
  statusValue,
  onStatusChange,
  escortOptions,
  escortValue,
  onEscortChange,
  sortOptions,
  sortValue,
  onSortChange,
  selectedCount = 0,
  primaryActions,
  secondaryActions,
  customerOptions,
  customerValue,
  onCustomerChange,
  filterLayout = "fixed",
  actionsLayout = "inline",
  className = "",
}: OperationalActionBarProps) {
  const showCustomer = Boolean(customerOptions && onCustomerChange);
  return (
    <section className={`sticky top-3 z-40 rounded-3xl border border-white/10 bg-slate-900/95 p-4 shadow-2xl shadow-black/30 backdrop-blur ${className}`.trim()}>
      <div className="flex flex-col gap-3">
        <div className={actionsLayout === "stack" ? "flex min-w-0 flex-col gap-3" : "flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"}>
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span className="rounded-full border border-cyan-500/40 bg-cyan-500/15 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-cyan-100">
              {moduleLabel}
            </span>
            <input
              type="search"
              value={searchValue}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder={searchPlaceholder}
              className="h-11 w-full max-w-2xl rounded-2xl border border-white/10 bg-slate-950/85 px-3 text-sm text-slate-100 outline-none placeholder:text-slate-500 focus:border-cyan-400/50"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-white/10 bg-slate-950/70 px-3 py-1.5 text-xs font-semibold text-slate-300">
              {selectedCount} selected
            </span>
            {primaryActions}
          </div>
        </div>

        <div className={filterLayout === "wrap" ? "flex min-w-0 flex-col gap-3" : "flex flex-col gap-2 xl:flex-row xl:items-center xl:justify-between"}>
          <div className={filterLayout === "wrap" ? "grid w-full min-w-0 grid-cols-[repeat(auto-fit,minmax(11.5rem,1fr))] gap-3" : "grid gap-2 sm:grid-cols-2 lg:grid-cols-4"}>
            {prefixOptions && onPrefixChange ? (
              <label className={filterLayout === "wrap" ? "flex min-w-0 flex-col gap-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-slate-400" : "text-xs uppercase tracking-[0.18em] text-slate-500"}>
                <span className={filterLayout === "wrap" ? "block" : undefined}>Prefix</span>
                <select
                  value={prefixValue ?? "all"}
                  onChange={(event) => onPrefixChange(event.target.value)}
                  className={filterLayout === "wrap" ? "h-11 w-full min-w-0 rounded-xl border border-white/10 bg-slate-950/85 px-3 text-sm font-medium normal-case tracking-normal text-slate-100" : "mt-1.5 h-10 w-full rounded-xl border border-white/10 bg-slate-950/85 px-3 text-sm text-slate-100"}
                >
                  {prefixOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

            {statusOptions && onStatusChange ? (
              <label className={filterLayout === "wrap" ? "flex min-w-0 flex-col gap-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-slate-400" : "text-xs uppercase tracking-[0.18em] text-slate-500"}>
                <span className={filterLayout === "wrap" ? "block" : undefined}>Status</span>
                <select
                  value={statusValue ?? "all"}
                  onChange={(event) => onStatusChange(event.target.value)}
                  className={filterLayout === "wrap" ? "h-11 w-full min-w-0 rounded-xl border border-white/10 bg-slate-950/85 px-3 text-sm font-medium normal-case tracking-normal text-slate-100" : "mt-1.5 h-10 w-full rounded-xl border border-white/10 bg-slate-950/85 px-3 text-sm text-slate-100"}
                >
                  {statusOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

            {escortOptions && onEscortChange ? (
              <label className={filterLayout === "wrap" ? "flex min-w-0 flex-col gap-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-slate-400" : "text-xs uppercase tracking-[0.18em] text-slate-500"}>
                <span className={filterLayout === "wrap" ? "block" : undefined}>Escort</span>
                <select
                  value={escortValue ?? "all"}
                  onChange={(event) => onEscortChange(event.target.value)}
                  className={filterLayout === "wrap" ? "h-11 w-full min-w-0 rounded-xl border border-white/10 bg-slate-950/85 px-3 text-sm font-medium normal-case tracking-normal text-slate-100" : "mt-1.5 h-10 w-full rounded-xl border border-white/10 bg-slate-950/85 px-3 text-sm text-slate-100"}
                >
                  {escortOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

            {showCustomer ? (
              <label className={filterLayout === "wrap" ? "flex min-w-0 flex-col gap-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-slate-400" : "text-xs uppercase tracking-[0.18em] text-slate-500"}>
                <span className={filterLayout === "wrap" ? "block" : undefined}>Customer</span>
                <select
                  value={customerValue ?? "all"}
                  onChange={(event) => onCustomerChange?.(event.target.value)}
                  className={filterLayout === "wrap" ? "h-11 w-full min-w-0 rounded-xl border border-white/10 bg-slate-950/85 px-3 text-sm font-medium normal-case tracking-normal text-slate-100" : "mt-1.5 h-10 w-full rounded-xl border border-white/10 bg-slate-950/85 px-3 text-sm text-slate-100"}
                >
                  {customerOptions?.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

            {sortOptions && onSortChange ? (
              <label className={filterLayout === "wrap" ? "flex min-w-0 flex-col gap-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-slate-400" : "text-xs uppercase tracking-[0.18em] text-slate-500"}>
                <span className={filterLayout === "wrap" ? "block" : undefined}>Sort</span>
                <select
                  value={sortValue ?? ""}
                  onChange={(event) => onSortChange(event.target.value)}
                  className={filterLayout === "wrap" ? "h-11 w-full min-w-0 rounded-xl border border-white/10 bg-slate-950/85 px-3 text-sm font-medium normal-case tracking-normal text-slate-100" : "mt-1.5 h-10 w-full rounded-xl border border-white/10 bg-slate-950/85 px-3 text-sm text-slate-100"}
                >
                  {sortOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>

          {secondaryActions ? <div className="flex flex-wrap items-center gap-2">{secondaryActions}</div> : null}
        </div>
      </div>
    </section>
  );
}
