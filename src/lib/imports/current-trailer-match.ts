export type CurrentOperationalTrailerCandidate = {
  departure_date?: string | null;
  operational_status?: string | null;
};

export type CurrentOperationalTrailerMatch<T extends CurrentOperationalTrailerCandidate> =
  | { status: "match"; trailer: T }
  | { status: "conflict" }
  | { status: "none" };

const statusKey = (value?: string | null) => (value ?? "").trim().toLowerCase();

export function isCurrentOperationalTrailer(trailer: CurrentOperationalTrailerCandidate) {
  const status = statusKey(trailer.operational_status);
  if (status === "departed" || status === "cancelled") {
    return false;
  }

  return !(trailer.departure_date ?? "").trim();
}

export function isDepartedHistoricalTrailer(trailer: CurrentOperationalTrailerCandidate) {
  const status = statusKey(trailer.operational_status);
  return Boolean((trailer.departure_date ?? "").trim()) || status === "departed";
}

export function resolveCurrentOperationalTrailerMatch<T extends CurrentOperationalTrailerCandidate>(
  matches: T[],
): CurrentOperationalTrailerMatch<T> {
  const current = matches.filter(isCurrentOperationalTrailer);

  if (current.length === 1) {
    return { status: "match", trailer: current[0] };
  }

  if (current.length > 1) {
    return { status: "conflict" };
  }

  return { status: "none" };
}
