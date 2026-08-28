/**
 * Presentation-only Compound Loaded highlighting.
 * Does not change presence, occupancy, availability, or lifecycle rules.
 */

export const COMPOUND_LOADED_BADGE_LABEL = "LOADED";

export type CompoundOccupiedVisualPriority = "critical" | "operational" | "loaded" | "normal";

export type CompoundLoadedVisualInput = {
  loadStatus?: string | null;
  operationalStatus?: string | null;
  readiness?: "ready" | "needs_preparation" | "action_required" | null;
  bookingStatus?: string | null;
};

const normalizeVisualValue = (value?: string | null) => (value ?? "").trim().toLowerCase();

export function isTrailerLoadStatusLoaded(loadStatus?: string | null): boolean {
  return normalizeVisualValue(loadStatus) === "loaded";
}

export function isTrailerLoadStatusEmpty(loadStatus?: string | null): boolean {
  return normalizeVisualValue(loadStatus) === "empty";
}

export function getCompoundSafetyCriticalLabel(operationalStatus?: string | null): string | null {
  const status = normalizeVisualValue(operationalStatus);
  if (!status) {
    return null;
  }

  if (status.includes("maintenance")) {
    return "Maintenance";
  }

  if (status.includes("damage")) {
    return "Damage";
  }

  if (status.includes("hold")) {
    return "Hold";
  }

  if (status === "blocked") {
    return "Blocked";
  }

  return null;
}

export function hasCompoundSafetyCriticalVisualState(input: CompoundLoadedVisualInput): boolean {
  if (input.readiness === "action_required") {
    return true;
  }

  return getCompoundSafetyCriticalLabel(input.operationalStatus) !== null;
}

export function resolveCompoundOccupiedVisualPriority(
  input: CompoundLoadedVisualInput,
): CompoundOccupiedVisualPriority {
  if (hasCompoundSafetyCriticalVisualState(input)) {
    return "critical";
  }

  const bookingStatus = normalizeVisualValue(input.bookingStatus);
  if (
    bookingStatus === "on_delivery" ||
    bookingStatus === "waiting_collection" ||
    input.readiness === "needs_preparation"
  ) {
    return "operational";
  }

  if (isTrailerLoadStatusLoaded(input.loadStatus)) {
    return "loaded";
  }

  return "normal";
}

export function shouldApplyCompoundLoadedHighlight(input: CompoundLoadedVisualInput): boolean {
  return resolveCompoundOccupiedVisualPriority(input) === "loaded";
}

export const compoundLoadedCardClassNames = {
  desktop: {
    border: "border-blue-400/80",
    bg: "bg-blue-600/25",
    headerText: "text-blue-200",
    badge: "bg-blue-500/90 text-white",
  },
  mobile: "border-blue-400 bg-blue-50",
} as const;

export const compoundCriticalCardClassNames = {
  desktop: {
    border: "border-rose-500/50",
    bg: "bg-rose-500/10",
    headerText: "text-rose-300",
    badge: "bg-rose-500/20 text-rose-200",
  },
  mobile: "border-rose-400 bg-rose-50",
} as const;

export const compoundLoadedBadgeClassNames = {
  desktop:
    "inline-flex rounded-full bg-blue-500 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white",
  mobile:
    "inline-flex rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white",
} as const;

export const compoundCriticalBadgeClassNames = {
  desktop:
    "inline-flex rounded-full bg-rose-500/90 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white",
  mobile:
    "inline-flex rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-rose-700",
} as const;
