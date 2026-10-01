import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { formatVesselDateTime, VESSEL_OPERATION_LIST_PAGE_SIZE } from "@/lib/vessel-operations";
import { selectBoatReportTrailers } from "@/lib/reports/boat-report-trailers";
import {
  buildTrailerCheckReviewHref,
  buildVesselTrailerChecksReportRows,
  filterTrailerChecksRows,
  loadVesselTrailerChecksReport,
  summarizeTrailerChecks,
  type VesselTrailerChecksReportRow,
} from "@/lib/reports/vessel-trailer-checks-report";

const OPERATION_ID = "11111111-1111-4111-8111-111111111111";

type ChecksBuildInput = Parameters<typeof buildVesselTrailerChecksReportRows>[0];
type TrailerInput = ChecksBuildInput["trailers"][number];
type TemperatureInput = ChecksBuildInput["temperatures"][number];
type DamageInput = ChecksBuildInput["damages"][number];
type PhotoInput = ChecksBuildInput["photos"][number];
type Row = Record<string, unknown>;

const baseTrailer = (overrides: Partial<TrailerInput> = {}): TrailerInput => ({
  id: "vt-1",
  vessel_operation_id: OPERATION_ID,
  trailer_number: "FS1001",
  arrival_status: "arrived",
  arrival_record_id: null,
  assigned_position: null,
  discharged_at: "2026-08-01T08:00:00.000Z",
  status: "arrived",
  inspection_started_at: null,
  inspection_completed_at: null,
  has_damage: false,
  created_at: "2026-08-01T07:00:00.000Z",
  ...overrides,
});

const buildRows = (input: {
  trailers: TrailerInput[];
  temperatures?: TemperatureInput[];
  damages?: DamageInput[];
  photos?: PhotoInput[];
}) =>
  buildVesselTrailerChecksReportRows({
    trailers: input.trailers,
    temperatures: input.temperatures ?? [],
    damages: input.damages ?? [],
    photos: input.photos ?? [],
  });

const checkedAt = "2026-08-01T09:30:00.000Z";

describe("vessel trailer checks report rows", () => {
  it("returns no rows and zero counters for a vessel with zero trailers", () => {
    const rows = buildRows({ trailers: [] });
    expect(rows).toEqual([]);
    expect(summarizeTrailerChecks(rows)).toEqual({
      totalTrailers: 0,
      checked: 0,
      notChecked: 0,
      withTemperature: 0,
      withDamage: 0,
      withPhotos: 0,
    });
    expect(filterTrailerChecksRows(rows, "all")).toEqual([]);
  });

  it("keeps every trailer unchecked when none are complete", () => {
    const rows = buildRows({
      trailers: [
        baseTrailer({ id: "vt-a", trailer_number: "A" }),
        baseTrailer({ id: "vt-b", trailer_number: "B", status: "expected", arrival_status: "expected", discharged_at: null }),
      ],
    });

    expect(rows.every((row) => row.checked === false && row.checkStatusLabel === "Not Checked")).toBe(true);
    expect(summarizeTrailerChecks(rows).notChecked).toBe(2);
    expect(summarizeTrailerChecks(rows).checked).toBe(0);
  });

  it("counts a completed trailer with no damage, temperature, or photo as checked", () => {
    const rows = buildRows({
      trailers: [baseTrailer({ status: "inspected", inspection_completed_at: checkedAt })],
    });

    expect(rows[0]).toMatchObject({
      checked: true,
      checkStatusLabel: "Checked — No Damage",
      temperatureRecorded: false,
      frontTemperature: null,
      rearTemperature: null,
      hasDamage: false,
      damageCount: 0,
      photoCount: 0,
      inspectionCompletedAt: checkedAt,
    });
  });

  it("records front and rear temperatures only when the values are non-null", () => {
    const rows = buildRows({
      trailers: [baseTrailer({ status: "inspected", inspection_completed_at: checkedAt })],
      temperatures: [
        { id: "empty", vessel_trailer_id: "vt-1", reading_point: "front", temperature_value: null, recorded_at: "2026-08-01T09:00:00.000Z" },
        { id: "front", vessel_trailer_id: "vt-1", reading_point: "front", temperature_value: 2, recorded_at: "2026-08-01T09:10:00.000Z" },
        { id: "rear", vessel_trailer_id: "vt-1", reading_point: "Rear", temperature_value: -4, recorded_at: "2026-08-01T09:11:00.000Z" },
      ],
    });

    expect(rows[0]).toMatchObject({
      temperatureRecorded: true,
      frontTemperature: 2,
      rearTemperature: -4,
    });
  });

  it("ignores empty temperature rows", () => {
    const rows = buildRows({
      trailers: [baseTrailer({ status: "inspected", inspection_completed_at: checkedAt })],
      temperatures: [
        { id: "front", vessel_trailer_id: "vt-1", reading_point: "front", temperature_value: null },
        { id: "rear", vessel_trailer_id: "vt-1", reading_point: "rear", temperature_value: "" },
      ],
    });

    expect(rows[0]?.temperatureRecorded).toBe(false);
    expect(filterTrailerChecksRows(rows, "temperature")).toEqual([]);
  });

  it("marks damage from has_damage or from damage rows", () => {
    const flagged = buildRows({
      trailers: [baseTrailer({ status: "inspected", inspection_completed_at: checkedAt, has_damage: true })],
    });
    const recorded = buildRows({
      trailers: [baseTrailer({ id: "vt-2", status: "inspected", inspection_completed_at: checkedAt, has_damage: false })],
      damages: [{ id: "d1", vessel_trailer_id: "vt-2" }],
    });

    expect(flagged[0]?.checkStatusLabel).toBe("Checked — Damage Recorded");
    expect(recorded[0]).toMatchObject({ hasDamage: true, damageCount: 1, checkStatusLabel: "Checked — Damage Recorded" });
  });

  it("counts multiple damage rows on one trailer", () => {
    const rows = buildRows({
      trailers: [baseTrailer({ status: "inspected", inspection_completed_at: checkedAt })],
      damages: [
        { id: "d1", vessel_trailer_id: "vt-1" },
        { id: "d2", vessel_trailer_id: "vt-1" },
      ],
    });

    expect(rows[0]?.damageCount).toBe(2);
    expect(rows[0]?.hasDamage).toBe(true);
  });

  it("counts one photo and several photos from metadata rows only", () => {
    const one = buildRows({
      trailers: [baseTrailer({ id: "one", status: "inspected", inspection_completed_at: checkedAt })],
      photos: [{ id: "p1", vessel_trailer_id: "one" }],
    });
    const many = buildRows({
      trailers: [baseTrailer({ id: "many", status: "inspected", inspection_completed_at: checkedAt })],
      photos: [
        { id: "p1", vessel_trailer_id: "many" },
        { id: "p2", vessel_trailer_id: "many" },
        { id: "p3", vessel_trailer_id: "many" },
      ],
    });

    expect(one[0]?.photoCount).toBe(1);
    expect(many[0]?.photoCount).toBe(3);
  });

  it("keeps temperature and damage together on one checked trailer", () => {
    const rows = buildRows({
      trailers: [baseTrailer({ status: "inspected", inspection_completed_at: checkedAt, has_damage: true })],
      temperatures: [{ id: "front", vessel_trailer_id: "vt-1", reading_point: "front", temperature_value: 6 }],
      damages: [{ id: "d1", vessel_trailer_id: "vt-1" }],
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      checked: true,
      temperatureRecorded: true,
      frontTemperature: 6,
      hasDamage: true,
      damageCount: 1,
    });
  });

  it("lists every vessel trailer once, keyed by vessel trailer id", () => {
    const rows = buildRows({
      trailers: [
        baseTrailer({ id: "vt-a", trailer_number: "SAME" }),
        baseTrailer({ id: "vt-a", trailer_number: "SAME" }),
        baseTrailer({ id: "vt-b", trailer_number: "SAME", status: "inspected", inspection_completed_at: checkedAt }),
      ],
    });

    expect(rows.map((row) => row.vesselTrailerId)).toEqual(["vt-a", "vt-b"]);
    expect(new Set(rows.map((row) => row.vesselTrailerId)).size).toBe(rows.length);
  });

  it("keeps a progress-saved temperature trailer not checked and in progress", () => {
    const rows = buildRows({
      trailers: [baseTrailer({ inspection_started_at: "2026-08-01T08:30:00.000Z", status: "inspection_in_progress" })],
      temperatures: [{ id: "front", vessel_trailer_id: "vt-1", reading_point: "front", temperature_value: 3 }],
      photos: [{ id: "p1", vessel_trailer_id: "vt-1" }],
    });

    expect(rows[0]).toMatchObject({
      checked: false,
      inProgress: true,
      checkStatusLabel: "Not Checked",
      temperatureRecorded: true,
      photoCount: 1,
    });
    expect(filterTrailerChecksRows(rows, "not_checked")).toEqual(rows);
    expect(filterTrailerChecksRows(rows, "checked")).toEqual([]);
  });

  it("treats legacy positioned status as checked", () => {
    const rows = buildRows({
      trailers: [baseTrailer({ status: "positioned", inspection_completed_at: null })],
    });

    expect(rows[0]?.checked).toBe(true);
    expect(rows[0]?.checkStatusLabel).toBe("Checked — No Damage");
  });

  it("makes counters equal the filtered lists", () => {
    const rows = buildRows({
      trailers: [
        baseTrailer({ id: "open" }),
        baseTrailer({ id: "ok", status: "inspected", inspection_completed_at: checkedAt }),
        baseTrailer({ id: "temp", status: "inspected", inspection_completed_at: checkedAt }),
        baseTrailer({ id: "damage", status: "inspected", inspection_completed_at: checkedAt, has_damage: true }),
        baseTrailer({ id: "photo", inspection_started_at: "2026-08-01T08:10:00.000Z" }),
      ],
      temperatures: [{ id: "t", vessel_trailer_id: "temp", reading_point: "rear", temperature_value: 1 }],
      damages: [{ id: "d", vessel_trailer_id: "damage" }],
      photos: [
        { id: "p", vessel_trailer_id: "photo" },
        { id: "p2", vessel_trailer_id: "ok" },
      ],
    });
    const counters = summarizeTrailerChecks(rows);

    expect(counters.totalTrailers).toBe(filterTrailerChecksRows(rows, "all").length);
    expect(counters.checked).toBe(filterTrailerChecksRows(rows, "checked").length);
    expect(counters.notChecked).toBe(filterTrailerChecksRows(rows, "not_checked").length);
    expect(counters.withDamage).toBe(filterTrailerChecksRows(rows, "damage").length);
    expect(counters.withPhotos).toBe(filterTrailerChecksRows(rows, "photos").length);
    expect(counters.withTemperature).toBe(filterTrailerChecksRows(rows, "temperature").length);
    expect(counters.checked + counters.notChecked).toBe(counters.totalTrailers);
  });

  it("uses the same damage predicate for the counter and the damage filter", () => {
    const rows = buildRows({
      trailers: [
        baseTrailer({ id: "flagged", status: "inspected", inspection_completed_at: checkedAt, has_damage: true }),
        baseTrailer({ id: "rows-only", status: "inspected", inspection_completed_at: checkedAt, has_damage: false }),
        baseTrailer({ id: "clear", status: "inspected", inspection_completed_at: checkedAt, has_damage: false }),
      ],
      damages: [{ id: "d", vessel_trailer_id: "rows-only" }],
    });

    const damageRows = filterTrailerChecksRows(rows, "damage");
    expect(damageRows.map((row) => row.vesselTrailerId).sort()).toEqual(["flagged", "rows-only"]);
    expect(summarizeTrailerChecks(rows).withDamage).toBe(damageRows.length);
    expect(damageRows.every((row) => row.hasDamage)).toBe(true);
  });

  it("builds the review route for the selected vessel trailer", () => {
    expect(buildTrailerCheckReviewHref(OPERATION_ID, "vt-9")).toBe(
      `/dashboard/vessel-operations/${OPERATION_ID}/boat-check/vt-9?mode=review&returnTo=${encodeURIComponent(`/dashboard/vessel-operations/${OPERATION_ID}/trailer-checks`)}`,
    );
  });
});

describe("trailer checks discharge time", () => {
  const dischargedAt = "2026-08-01T08:15:00.000Z";

  it("maps discharged_at to dischargedAt", () => {
    const rows = buildRows({
      trailers: [baseTrailer({ discharged_at: dischargedAt, inspection_completed_at: null, status: "arrived" })],
    });

    expect(rows[0]?.dischargedAt).toBe(dischargedAt);
    expect(formatVesselDateTime(rows[0]?.dischargedAt)).not.toBe("—");
  });

  it("does not invent a discharge time when discharged_at is null", () => {
    const rows = buildRows({
      trailers: [baseTrailer({
        discharged_at: null,
        arrival_status: "expected",
        arrival_record_id: "arrival-1",
        status: "expected",
        inspection_completed_at: checkedAt,
        created_at: "2026-08-01T07:00:00.000Z",
      })],
    });

    expect(rows[0]?.dischargedAt).toBeNull();
    expect(formatVesselDateTime(rows[0]?.dischargedAt)).toBe("—");
    expect(rows[0]?.inspectionCompletedAt).toBe(checkedAt);
  });

  it("keeps discharge time when the trailer has not been checked", () => {
    const rows = buildRows({
      trailers: [baseTrailer({ discharged_at: dischargedAt, inspection_completed_at: null, status: "arrived" })],
    });

    expect(rows[0]).toMatchObject({
      dischargedAt,
      inspectionCompletedAt: null,
      checked: false,
    });
  });

  it("keeps discharge time and check time independent when both exist", () => {
    const rows = buildRows({
      trailers: [baseTrailer({
        discharged_at: dischargedAt,
        inspection_completed_at: checkedAt,
        status: "inspected",
      })],
    });

    expect(rows[0]?.dischargedAt).toBe(dischargedAt);
    expect(rows[0]?.inspectionCompletedAt).toBe(checkedAt);
    expect(rows[0]?.dischargedAt).not.toBe(rows[0]?.inspectionCompletedAt);
    expect(rows[0]?.checked).toBe(true);
  });
});

describe("vessel trailer checks report loader", () => {
  it("loads a vessel with zero trailers without querying child evidence", async () => {
    const queried = new Set<string>();
    const report = await loadVesselTrailerChecksReport(createClient({
      vessel_operations: [{ id: OPERATION_ID, vessel_name: "MV Test", status: "confirmed" }],
      vessel_operation_trailers: [],
    }, queried), OPERATION_ID);

    expect(report.rows).toEqual([]);
    expect(report.counters.totalTrailers).toBe(0);
    expect(queried.has("vessel_inspection_temperatures")).toBe(false);
    expect(queried.has("vessel_inspection_damages")).toBe(false);
    expect(queried.has("vessel_inspection_photos")).toBe(false);
  });

  it("does not truncate more than 1000 vessel trailers or their evidence", async () => {
    const ranges: Array<{ table: string; from: number; to: number }> = [];
    const trailers = Array.from({ length: VESSEL_OPERATION_LIST_PAGE_SIZE + 1 }, (_, index) =>
      baseTrailer({
        id: `vt-${index}`,
        trailer_number: `T${index}`,
        created_at: `2026-08-01T07:${String(index % 60).padStart(2, "0")}:00.000Z`,
        status: index === VESSEL_OPERATION_LIST_PAGE_SIZE ? "inspected" : "arrived",
        inspection_completed_at: index === VESSEL_OPERATION_LIST_PAGE_SIZE ? checkedAt : null,
      }),
    );
    const temperatures = [{
      id: "temp-last",
      vessel_trailer_id: `vt-${VESSEL_OPERATION_LIST_PAGE_SIZE}`,
      reading_point: "front",
      temperature_value: 7,
      recorded_at: checkedAt,
    }];

    const report = await loadVesselTrailerChecksReport(createClient({
      vessel_operations: [{ id: OPERATION_ID, vessel_name: "MV Large", status: "confirmed" }],
      vessel_operation_trailers: trailers,
      vessel_inspection_temperatures: temperatures,
      vessel_inspection_damages: [],
      vessel_inspection_photos: [],
    }, new Set(), ranges), OPERATION_ID);

    expect(report.rows).toHaveLength(VESSEL_OPERATION_LIST_PAGE_SIZE + 1);
    expect(report.rows.at(-1)).toMatchObject({
      vesselTrailerId: `vt-${VESSEL_OPERATION_LIST_PAGE_SIZE}`,
      checked: true,
      temperatureRecorded: true,
      frontTemperature: 7,
    } satisfies Partial<VesselTrailerChecksReportRow>);
    expect(ranges.some((range) => range.table === "vessel_operation_trailers" && range.from === VESSEL_OPERATION_LIST_PAGE_SIZE)).toBe(true);
    expect(new Set(report.rows.map((row) => row.vesselTrailerId)).size).toBe(report.rows.length);
  });
});

describe("trailer checks report contracts", () => {
  const reportPage = readFileSync(path.resolve(process.cwd(), "src/app/dashboard/vessel-operations/[id]/trailer-checks/page.tsx"), "utf8");
  const printPage = readFileSync(path.resolve(process.cwd(), "src/app/dashboard/vessel-operations/[id]/trailer-checks/print/page.tsx"), "utf8");
  const inspectionPage = readFileSync(path.resolve(process.cwd(), "src/app/dashboard/vessel-operations/[id]/boat-check/[vesselTrailerId]/page.tsx"), "utf8");
  const summaryPage = readFileSync(path.resolve(process.cwd(), "src/app/dashboard/vessel-operations/[id]/summary/page.tsx"), "utf8");
  const summaryPrintPage = readFileSync(path.resolve(process.cwd(), "src/app/dashboard/vessel-operations/[id]/print/page.tsx"), "utf8");
  const loaderSource = readFileSync(path.resolve(process.cwd(), "src/lib/reports/vessel-trailer-checks-report.ts"), "utf8");
  const header = readFileSync(path.resolve(process.cwd(), "src/app/dashboard/vessel-operations/[id]/components/vessel-operation-header.tsx"), "utf8");
  const arrivalsPage = readFileSync(path.resolve(process.cwd(), "src/app/dashboard/vessel-operations/[id]/arrivals/page.tsx"), "utf8");

  it("opens view check for the row vessel trailer in review mode", () => {
    expect(reportPage).toContain("buildTrailerCheckReviewHref(operation.id, row.vesselTrailerId)");
    expect(reportPage).toContain("View Check");
    expect(reportPage).toContain(">Discharge Time</th>");
    expect(reportPage).toContain("formatVesselDateTime(row.dischargedAt)");
  });

  it("keeps review mode read-only and hides mutation actions", () => {
    expect(inspectionPage).toContain('searchParams.get("mode") === "review"');
    expect(inspectionPage).toContain("isReviewMode || operation?.status === \"completed\" || operation?.status === \"cancelled\"");
    expect(inspectionPage).toContain("if (isReviewMode)");
    expect(inspectionPage).toContain("if (canStartInspectionNow && !trailerRow.inspection_started_at && !isReviewMode)");
    expect(inspectionPage).toContain("{isReviewMode ? null : (");
    expect(inspectionPage).toContain("Inspection Review");
    expect(inspectionPage).toContain("Save Inspection");
    expect(inspectionPage).toContain("Saved Photos");
    expect(inspectionPage).toContain("photos.map((photo) => (");
  });

  it("prints every trailer and does not print the photo grid", () => {
    expect(printPage).toContain("report.rows.map((row) => (");
    expect(printPage).toContain(">Trailer</th>");
    expect(printPage).toContain(">Discharge Time</th>");
    expect(printPage).toContain("formatVesselDateTime(row.dischargedAt)");
    expect(printPage).toContain(">Reception</th>");
    expect(printPage).toContain(">Check</th>");
    expect(printPage).toContain(">Temperature</th>");
    expect(printPage).toContain(">Damage</th>");
    expect(printPage).toContain(">Photos</th>");
    expect(printPage).toContain(">Check Time</th>");
    expect(printPage).toContain("PrintButton");
    expect(printPage).toContain("StandardReportShell");
    expect(printPage).toContain("VesselPrintStyles");
    expect(printPage).not.toContain("data-print-photo");
    expect(printPage).not.toContain("createSignedUrl");
    expect(printPage).not.toContain("<img");
  });

  it("does not sign photo urls or use service role in the list loader", () => {
    expect(loaderSource).toContain("fetchAllVesselPagedRows");
    expect(loaderSource).toContain("isVesselTrailerInspectionComplete");
    expect(loaderSource).toContain("dischargedAt: trailer.discharged_at ?? null");
    expect(loaderSource).not.toContain("createSignedUrl");
    expect(loaderSource).not.toContain("service_role");
    expect(loaderSource).not.toContain("storage_path");
  });

  it("leaves the existing temperature and damage summary selection unchanged", () => {
    expect(summaryPage).toContain("selectBoatReportTrailers");
    expect(summaryPage).toContain("temperature-required or damaged");
    expect(summaryPrintPage).toContain("selectBoatReportTrailers");
    expect(summaryPrintPage).toContain("Temperature-required and damaged trailers only.");
    expect(summaryPrintPage).toContain(">Discharged Time</th>");
    expect(summaryPrintPage).toContain("formatVesselDateTime(trailer.dischargedAt)");
    expect(selectBoatReportTrailers([
      { id: "neither", temperatureRequired: false, hasDamage: false },
      { id: "temp", temperatureRequired: true, hasDamage: false },
    ]).map((row) => row.id)).toEqual(["temp"]);
  });

  it("exposes both reports from the vessel header and discharge arrivals", () => {
    expect(header).toContain("Temperature Report");
    expect(header).toContain("Trailer Checks Report");
    expect(header).toContain("/summary");
    expect(header).toContain("/trailer-checks");
    expect(header).toContain("checks: `/dashboard/vessel-operations/${operationId}/boat-check`");
    expect(arrivalsPage).toContain("Temperature Report");
    expect(arrivalsPage).toContain("Trailer Checks Report");
    expect(arrivalsPage).toContain("/boat-check/${trailer.id}?returnTo=");
    expect(summaryPage).toContain("Trailer Checks Report");
  });
});

function createClient(
  tables: Record<string, Row[]>,
  queried: Set<string> = new Set(),
  ranges: Array<{ table: string; from: number; to: number }> = [],
) {
  return {
    from(table: string) {
      queried.add(table);
      const filters: Array<(row: Row) => boolean> = [];
      const builder = {
        select() {
          return builder;
        },
        eq(column: string, value: string) {
          filters.push((row) => row[column] === value);
          return builder;
        },
        in(column: string, values: readonly string[]) {
          const allowed = new Set(values);
          filters.push((row) => allowed.has(String(row[column] ?? "")));
          return builder;
        },
        order() {
          return builder;
        },
        range(from: number, to: number) {
          ranges.push({ table, from, to });
          const matched = (tables[table] ?? []).filter((row) => filters.every((filter) => filter(row)));
          return Promise.resolve({ data: matched.slice(from, to + 1), error: null });
        },
        single() {
          const matched = (tables[table] ?? []).filter((row) => filters.every((filter) => filter(row)));
          return Promise.resolve({
            data: matched[0] ?? null,
            error: matched[0] ? null : { message: "not found" },
          });
        },
      };
      return builder;
    },
  } as unknown as SupabaseClient<Database>;
}
