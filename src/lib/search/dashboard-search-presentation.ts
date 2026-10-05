export const DEPARTED_SEARCH_STATUS = "Departed";
export const DEPARTED_SEARCH_LOCATION = "Not in Compound";
export const HISTORICAL_SEARCH_GROUP_DESCRIPTION = "Departed trailers, not currently in compound";

export type DepartureDated = {
  id?: string;
  departure_date?: string | null;
  arrival_date?: string | null;
};

export function isActiveDashboardTrailer(item: { departure_date?: string | null }) {
  return item.departure_date === null || item.departure_date === undefined || item.departure_date === "";
}

export function historicalSearchHitLabel() {
  return {
    status: DEPARTED_SEARCH_STATUS,
    location: DEPARTED_SEARCH_LOCATION,
    group: "Historical movements",
    description: HISTORICAL_SEARCH_GROUP_DESCRIPTION,
  } as const;
}

export function partitionDashboardSearchTrailers<T extends { departure_date?: string | null }>(rows: T[]) {
  const active: T[] = [];
  const historical: T[] = [];

  for (const row of rows) {
    if (isActiveDashboardTrailer(row)) {
      active.push(row);
    } else {
      historical.push(row);
    }
  }

  return { active, historical };
}

export function selectCompanyFleetTrailer<T extends DepartureDated>(visits: T[]): T | null {
  const current = visits.find((visit) => isActiveDashboardTrailer(visit));
  if (current) {
    return current;
  }

  return [...visits].sort((left, right) => {
    const byDate = (right.arrival_date ?? "").localeCompare(left.arrival_date ?? "");
    if (byDate !== 0) {
      return byDate;
    }
    return (left.id ?? "").localeCompare(right.id ?? "");
  })[0] ?? null;
}
