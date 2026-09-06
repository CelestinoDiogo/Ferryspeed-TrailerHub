import { describe, expect, it } from "vitest";
import {
  previewDepartureImport,
  previewDepartureImportRows,
  previewDepartureSpreadsheet,
  resolveDepartureImportConfirmTrailers,
  type DepartureImportCandidate,
  type DepartureImportPreview,
} from "@/lib/imports/departure-import";
import {
  buildDeparturePresentationWorkbook,
  buildWorkbook,
} from "@/lib/imports/__tests__/spreadsheet-fixtures";

const currentPro810: DepartureImportCandidate = {
  id: "pro810-current",
  trailer_number: "PRO810",
  customer: "Acme",
  compound_position: "P12",
  operational_status: "In Compound",
  load_status: "loaded",
  departure_date: null,
  is_local: false,
};

const historicalPro810: DepartureImportCandidate = {
  id: "pro810-historical-1",
  trailer_number: "PRO810",
  customer: "Acme Historical",
  compound_position: null,
  operational_status: "Departed",
  load_status: "empty",
  departure_date: "2026-07-01T10:00:00.000Z",
  is_local: false,
};

const olderHistoricalPro810: DepartureImportCandidate = {
  id: "pro810-historical-2",
  trailer_number: "PRO810",
  customer: "Acme Older",
  compound_position: null,
  operational_status: "Departed",
  load_status: "loaded",
  departure_date: "2026-04-12T08:00:00.000Z",
  is_local: false,
};

const currentPfc102: DepartureImportCandidate = {
  id: "pfc102-current",
  trailer_number: "PFC102",
  customer: "Beta",
  departure_date: null,
  operational_status: "In Compound",
  is_local: false,
};

const localCurrent: DepartureImportCandidate = {
  id: "local-current",
  trailer_number: "LOCAL01",
  customer: "Local",
  departure_date: null,
  operational_status: "In Compound",
  is_local: true,
};

const additionalCurrent: DepartureImportCandidate = {
  id: "additional-current",
  trailer_number: "ADD100",
  customer: "Late",
  compound_position: "A04",
  departure_date: null,
  operational_status: "In Compound",
  load_status: "loaded",
  is_local: false,
};

const additionalHistorical: DepartureImportCandidate = {
  id: "additional-historical",
  trailer_number: "ADD100",
  departure_date: "2026-06-01T09:00:00.000Z",
  operational_status: "Departed",
  is_local: false,
};

const deliveryBlocked: DepartureImportCandidate = {
  id: "pro811-current",
  trailer_number: "PRO811",
  customer: "Delta",
  departure_date: null,
  operational_status: "In Compound",
  is_local: false,
  hasActiveDelivery: true,
};

const deliveryHistorical: DepartureImportCandidate = {
  id: "pro811-historical",
  trailer_number: "PRO811",
  departure_date: "2026-05-01T09:00:00.000Z",
  operational_status: "Departed",
  is_local: false,
};

const snapshot = (trailers: DepartureImportCandidate[]) => JSON.parse(JSON.stringify(trailers)) as DepartureImportCandidate[];

const operationalBuckets = (preview: DepartureImportPreview, trailerNumber: string) => {
  const buckets: string[] = [];
  if (preview.accepted.some((row) => row.trailer_number === trailerNumber)) buckets.push("accepted");
  if (preview.duplicates.some((item) => item.trailerNumber === trailerNumber)) buckets.push("duplicates");
  if (preview.alreadyDeparted.some((item) => item.trailerNumber === trailerNumber)) buckets.push("alreadyDeparted");
  if (preview.ineligible.some((item) => item.trailerNumber === trailerNumber)) buckets.push("ineligible");
  if (preview.invalid.some((item) => item.trailerNumber === trailerNumber)) buckets.push("invalid");
  if (preview.cancelled.some((item) => item.trailerNumber === trailerNumber)) buckets.push("cancelled");
  if (preview.standBy.some((item) => item.trailerNumber === trailerNumber)) buckets.push("standBy");
  if (preview.outstanding.some((item) => item.trailerNumber === trailerNumber)) buckets.push("outstanding");
  return buckets;
};

const headers = ["Trailer no.", "Length", "Cargo Description", "Priority", "Vessel", "Temp.", "Destination", "FS/PF", "Commodity", "Haz", "Unit Reg"];

const shippingWorkbook = (trailerNumbers: string[]) =>
  buildWorkbook("FERRYSPEED VPL", [
    ["Ferryspeed Voyage Presentation List"],
    [],
    headers,
    ["SHIPPING"],
    ...trailerNumbers.map((number) => [number, "13.6", "Cargo", "", "Arrow", "DRY", "Portsmouth", "FS", "Food", "", ""]),
  ]);

describe("departure Excel current vs historical matching", () => {
  it("accepts a single current trailer normally", () => {
    const preview = previewDepartureSpreadsheet(shippingWorkbook(["PRO810"]), [currentPro810]);

    expect(preview.accepted).toHaveLength(1);
    expect(preview.accepted[0].trailer.id).toBe("pro810-current");
    expect(operationalBuckets(preview, "PRO810")).toEqual(["accepted"]);
  });

  it("selects the current row when one historical departed row exists", () => {
    const preview = previewDepartureSpreadsheet(
      shippingWorkbook(["PRO810"]),
      [historicalPro810, currentPro810],
    );

    expect(preview.accepted[0].trailer.id).toBe("pro810-current");
    expect(preview.invalid).toEqual([]);
    expect(preview.alreadyDeparted).toEqual([]);
    expect(operationalBuckets(preview, "PRO810")).toEqual(["accepted"]);
  });

  it("selects the current row when several historical rows exist", () => {
    const preview = previewDepartureSpreadsheet(
      shippingWorkbook(["PRO810"]),
      [olderHistoricalPro810, historicalPro810, currentPro810],
    );

    expect(preview.accepted[0].trailer.id).toBe("pro810-current");
    expect(preview.accepted[0].trailer.compound_position).toBe("P12");
    expect(preview.accepted[0].trailer.operational_status).toBe("In Compound");
    expect(preview.accepted[0].trailer.load_status).toBe("loaded");
  });

  it("classifies zero current plus one historical departed as Already Departed", () => {
    const preview = previewDepartureSpreadsheet(shippingWorkbook(["PRO810"]), [historicalPro810]);

    expect(preview.accepted).toEqual([]);
    expect(preview.alreadyDeparted[0]?.trailerNumber).toBe("PRO810");
    expect(preview.invalid).toEqual([]);
    expect(operationalBuckets(preview, "PRO810")).toEqual(["alreadyDeparted"]);
  });

  it("classifies zero current plus several historical departed as Already Departed", () => {
    const preview = previewDepartureSpreadsheet(
      shippingWorkbook(["PRO810"]),
      [historicalPro810, olderHistoricalPro810],
    );

    expect(preview.alreadyDeparted.map((item) => item.trailerNumber)).toEqual(["PRO810"]);
    expect(preview.invalid.some((item) => /multiple/i.test(item.reason))).toBe(false);
    expect(operationalBuckets(preview, "PRO810")).toEqual(["alreadyDeparted"]);
  });

  it("classifies zero rows as Not Found", () => {
    const preview = previewDepartureSpreadsheet(shippingWorkbook(["UNKNOWN99"]), [currentPro810]);

    expect(preview.invalid[0]?.trailerNumber).toBe("UNKNOWN99");
    expect(preview.alreadyDeparted).toEqual([]);
    expect(operationalBuckets(preview, "UNKNOWN99")).toEqual(["invalid"]);
  });

  it("treats two genuine current rows as an ambiguous conflict", () => {
    const preview = previewDepartureSpreadsheet(shippingWorkbook(["PRO810"]), [
      { ...currentPro810, id: "pro810-current-a" },
      { ...currentPro810, id: "pro810-current-b" },
      historicalPro810,
    ]);

    expect(preview.accepted).toEqual([]);
    expect(preview.invalid[0]?.reason).toContain("more than one current trailer record");
    expect(operationalBuckets(preview, "PRO810")).toEqual(["invalid"]);
  });

  it("never lets a historical row override the current row", () => {
    const preview = previewDepartureImportRows(
      [{
        trailer_number: "PRO810",
        customer: "",
        booking_reference: "",
        destination: "",
        vessel_or_sailing: "",
        departure_at: "",
        load_description: "",
        haz: "",
        fs_pf: "",
        commodity: "",
        unit_reg: "",
        temperature: "",
        list_section: "shipping",
        sourceLine: "PRO810",
      }],
      [historicalPro810, olderHistoricalPro810, currentPro810],
    );

    expect(preview.accepted[0].trailer).toBe(currentPro810);
    expect(preview.accepted[0].trailer.id).not.toBe(historicalPro810.id);
  });

  it("keeps the current row bay, status and load details", () => {
    const preview = previewDepartureSpreadsheet(
      shippingWorkbook(["PRO810"]),
      [historicalPro810, currentPro810],
    );

    expect(preview.accepted[0].trailer).toMatchObject({
      id: "pro810-current",
      compound_position: "P12",
      operational_status: "In Compound",
      load_status: "loaded",
      customer: "Acme",
    });
  });

  it("still blocks an active Delivery on the current row", () => {
    const preview = previewDepartureSpreadsheet(
      shippingWorkbook(["PRO811"]),
      [deliveryHistorical, deliveryBlocked],
    );

    expect(preview.accepted).toEqual([]);
    expect(preview.ineligible[0]?.trailerNumber).toBe("PRO811");
    expect(preview.invalid).toEqual([]);
    expect(operationalBuckets(preview, "PRO811")).toEqual(["ineligible"]);
  });

  it("still applies the local trailer rule to the current row", () => {
    const preview = previewDepartureImport("LOCAL01", [
      localCurrent,
      { ...localCurrent, id: "local-historical", departure_date: "2026-03-01T00:00:00.000Z", operational_status: "Departed", is_local: false },
    ]);

    expect(preview.accepted).toEqual([]);
    expect(preview.ineligible[0]?.trailerNumber).toBe("LOCAL01");
    expect(operationalBuckets(preview, "LOCAL01")).toEqual(["ineligible"]);
  });

  it("detects duplicate Excel input separately from historical DB rows", () => {
    const preview = previewDepartureSpreadsheet(
      shippingWorkbook(["PRO810", "PRO810"]),
      [historicalPro810, olderHistoricalPro810, currentPro810],
    );

    expect(preview.accepted.map((row) => row.trailer.id)).toEqual(["pro810-current"]);
    expect(preview.duplicates[0]?.reason).toContain("appears more than once in the import");
    expect(preview.invalid.some((item) => /current trailer record/i.test(item.reason))).toBe(false);
    expect(operationalBuckets(preview, "PRO810")).toEqual(["accepted", "duplicates"]);
  });

  it("accepts an ADDITIONAL current trailer without a contradictory invalid result", () => {
    const preview = previewDepartureSpreadsheet(
      buildWorkbook("FERRYSPEED VPL", [
        ["Ferryspeed Voyage Presentation List"],
        [],
        headers,
        ["SHIPPING"],
        ["PRO810", "13.6", "Chilled goods", "", "Arrow", "+2", "Portsmouth", "FS", "Food", "YES", ""],
        ["ADDITIONAL"],
        ["ADD100", "13.6", "Late addition", "", "Arrow", "+8", "Portsmouth", "FS", "Food", "", ""],
      ]),
      [currentPro810, historicalPro810, additionalHistorical, additionalCurrent],
    );

    expect(preview.accepted.find((row) => row.trailer_number === "ADD100")?.trailer.id).toBe("additional-current");
    expect(preview.accepted.find((row) => row.trailer_number === "ADD100")?.list_section).toBe("additional");
    expect(preview.warnings.some((warning) => warning.includes("ADD100") && warning.includes("ADDITIONAL"))).toBe(true);
    expect(preview.invalid.some((item) => item.trailerNumber === "ADD100")).toBe(false);
    expect(operationalBuckets(preview, "ADD100")).toEqual(["accepted"]);
  });

  it("uses the same current trailer id for preview and confirm", () => {
    const fleet = [olderHistoricalPro810, historicalPro810, currentPro810, currentPfc102];
    const preview = previewDepartureSpreadsheet(shippingWorkbook(["PRO810"]), fleet);
    const confirmTrailers = resolveDepartureImportConfirmTrailers(preview, fleet.filter((row) => !row.departure_date));

    expect(preview.accepted[0].trailer.id).toBe("pro810-current");
    expect(confirmTrailers.map((row) => row.id)).toEqual(["pro810-current"]);
  });

  it("matches trailer numbers case-insensitively and ignores internal spaces", () => {
    const preview = previewDepartureImportRows(
      [{
        trailer_number: " pro 810 ",
        customer: "",
        booking_reference: "",
        destination: "",
        vessel_or_sailing: "",
        departure_at: "",
        load_description: "",
        haz: "",
        fs_pf: "",
        commodity: "",
        unit_reg: "",
        temperature: "",
        list_section: "shipping",
        sourceLine: " pro 810 ",
      }],
      [{ ...currentPro810, trailer_number: "PRO 810" }, historicalPro810],
    );

    expect(preview.accepted[0].trailer.id).toBe("pro810-current");
    expect(preview.accepted[0].trailer_number).toBe("PRO810");
    expect(previewDepartureImport("pro810", [currentPro810, historicalPro810]).accepted[0].trailer.id).toBe("pro810-current");
  });

  it("does not mutate historical trailer records while matching", () => {
    const fleet = [historicalPro810, olderHistoricalPro810, currentPro810];
    const before = snapshot(fleet);
    previewDepartureSpreadsheet(shippingWorkbook(["PRO810"]), fleet);
    expect(fleet).toEqual(before);
  });

  it("keeps Ferryspeed section labels on the existing workbook", () => {
    const preview = previewDepartureSpreadsheet(buildDeparturePresentationWorkbook(), [
      currentPro810,
      { id: "numeric", trailer_number: "3335066", departure_date: null, operational_status: "In Compound", is_local: false },
      { id: "mail", trailer_number: "MAIL18-10", departure_date: null, operational_status: "In Compound", is_local: false },
      { id: "local-extra", trailer_number: "LOCAL01", departure_date: null, operational_status: "In Compound", is_local: false },
      currentPfc102,
      { id: "standby", trailer_number: "CR443", departure_date: null, operational_status: "In Compound", is_local: false },
      { id: "outstanding", trailer_number: "PKD31", departure_date: null, operational_status: "In Compound", is_local: false },
    ]);

    expect(preview.accepted.map((row) => row.trailer_number)).toEqual(["PRO810", "3335066", "MAIL18-10", "LOCAL01"]);
    expect(preview.cancelled.map((item) => item.trailerNumber)).toEqual(["PFC102"]);
    expect(preview.standBy.map((item) => item.trailerNumber)).toEqual(["CR443"]);
    expect(preview.outstanding.map((item) => item.trailerNumber)).toEqual(["PKD31"]);
    expect(preview.accepted.find((row) => row.trailer_number === "LOCAL01")?.list_section).toBe("additional");
  });
});
