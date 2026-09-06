import { describe, expect, it } from "vitest";
import {
  isCurrentOperationalTrailer,
  isDepartedHistoricalTrailer,
  resolveCurrentOperationalTrailerMatch,
} from "@/lib/imports/current-trailer-match";
import { isCurrentExportFleetTrailer, resolveExportFleetMatch } from "@/lib/imports/export-allocation-import";

const current = {
  id: "current",
  trailer_number: "PRO810",
  departure_date: null,
  operational_status: "In Compound",
};

const historical = {
  id: "historical",
  trailer_number: "PRO810",
  departure_date: "2026-07-01T10:00:00.000Z",
  operational_status: "Departed",
};

describe("current operational trailer matching", () => {
  it("selects the single current row when historical departed rows also exist", () => {
    expect(resolveCurrentOperationalTrailerMatch([historical, current])).toEqual({
      status: "match",
      trailer: current,
    });
  });

  it("reports a conflict only when two current rows share the number", () => {
    expect(resolveCurrentOperationalTrailerMatch([
      { ...current, id: "a" },
      { ...current, id: "b" },
      historical,
    ]).status).toBe("conflict");
  });

  it("treats departed and cancelled rows as non-current", () => {
    expect(isCurrentOperationalTrailer(historical)).toBe(false);
    expect(isCurrentOperationalTrailer({
      departure_date: null,
      operational_status: "Cancelled",
    })).toBe(false);
    expect(isDepartedHistoricalTrailer(historical)).toBe(true);
    expect(isDepartedHistoricalTrailer(current)).toBe(false);
  });

  it("keeps export fleet matching on the same current-row predicate", () => {
    expect(isCurrentExportFleetTrailer(current)).toBe(isCurrentOperationalTrailer(current));
    expect(isCurrentExportFleetTrailer(historical)).toBe(isCurrentOperationalTrailer(historical));
    expect(resolveExportFleetMatch([historical, current])).toEqual(resolveCurrentOperationalTrailerMatch([historical, current]));
  });
});
