import { describe, expect, it } from "vitest";
import {
  assembleDirectTrailerReport,
  buildDirectTrailerCsv,
  DIRECT_TRAILER_DEPARTED,
  DIRECT_TRAILER_NOT_RECEIVED,
  DIRECT_TRAILER_NO_POSITION,
  DIRECT_TRAILER_WAITING_COMPOUND,
  directTrailerCurrentPosition,
  EMPTY_DIRECT_TRAILER_FILTERS,
  filterDirectTrailers,
  selectDirectTrailerDelivery,
  type DirectTrailerBookingInput,
  type DirectTrailerCurrentInput,
  type DirectTrailerOperationInput,
  type DirectTrailerVesselTrailerInput,
} from "@/lib/reports/direct-trailers";

const operation: DirectTrailerOperationInput = {
  id: "vo-1",
  vessel_name: "Commodore Clipper",
  sailing_reference: "CC-100",
  expected_arrival_at: "2026-10-02T06:00:00.000Z",
};

const marked = (overrides: Partial<DirectTrailerVesselTrailerInput> = {}): DirectTrailerVesselTrailerInput => ({
  id: "vot-1",
  vessel_operation_id: "vo-1",
  trailer_number: "FS100",
  customer: "Post Office",
  full_load_for_customer: true,
  load_status: "Loaded",
  discharged_at: "2026-10-02T07:00:00.000Z",
  arrival_confirmed_at: "2026-10-02T08:00:00.000Z",
  arrival_record_id: "trailer-1",
  ...overrides,
});

const trailer = (overrides: Partial<DirectTrailerCurrentInput> = {}): DirectTrailerCurrentInput => ({
  id: "trailer-1",
  compound_position: "P01",
  load_status: "Loaded",
  operational_status: "In Compound",
  departure_date: null,
  consignee: "Depot",
  customer: "Post Office",
  ...overrides,
});

const booking = (overrides: Partial<DirectTrailerBookingInput> = {}): DirectTrailerBookingInput => ({
  id: "booking-1",
  trailer_id: "trailer-1",
  status: "scheduled",
  delivery_date: "2026-10-02",
  delivery_time: null,
  consignee: "Shop",
  delivery_location: "St Peter Port",
  created_at: "2026-10-02T08:00:01.000Z",
  ...overrides,
});

describe("direct trailers report assembly", () => {
  it("includes only full_load_for_customer rows and one row per vessel trailer", () => {
    const rows = assembleDirectTrailerReport({
      vesselTrailers: [
        marked(),
        marked({ id: "vot-1" }),
        marked({ id: "vot-2", trailer_number: "FS200", full_load_for_customer: false, arrival_record_id: null }),
      ],
      operations: [operation],
      trailers: [trailer()],
      bookings: [booking()],
    });

    expect(rows.map((row) => row.id)).toEqual(["vot-1"]);
    expect(rows[0]?.trailerNumber).toBe("FS100");
  });

  it("joins the vessel and the current trailer only through arrival_record_id", () => {
    const rows = assembleDirectTrailerReport({
      vesselTrailers: [marked()],
      operations: [operation, { ...operation, id: "other", vessel_name: "Other Vessel", sailing_reference: "XX" }],
      trailers: [
        trailer({ id: "decoy", compound_position: "P80", load_status: "Empty", customer: "Wrong" }),
        trailer({ compound_position: "p7", load_status: "Loaded" }),
      ],
      bookings: [booking()],
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      vesselName: "Commodore Clipper",
      sailingReference: "CC-100",
      currentPosition: "P07",
      loadStatus: "Loaded",
      customer: "Post Office",
    });
  });

  it("prefers the current reserving delivery over a newer collected booking", () => {
    const selected = selectDirectTrailerDelivery([
      booking({ id: "old-scheduled", status: "scheduled", created_at: "2026-10-01T08:00:00.000Z" }),
      booking({ id: "new-collected", status: "collected", created_at: "2026-10-03T08:00:00.000Z", consignee: "Later" }),
      booking({ id: "cancelled", status: "cancelled", created_at: "2026-10-04T08:00:00.000Z" }),
    ]);

    expect(selected?.id).toBe("old-scheduled");

    const rows = assembleDirectTrailerReport({
      vesselTrailers: [marked()],
      operations: [operation],
      trailers: [trailer()],
      bookings: [
        booking({ id: "old-scheduled", status: "scheduled", created_at: "2026-10-01T08:00:00.000Z", delivery_location: "Town" }),
        booking({ id: "new-collected", status: "collected", created_at: "2026-10-03T08:00:00.000Z", delivery_location: "Later" }),
      ],
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]?.deliveryStatus).toBe("scheduled");
    expect(rows[0]?.deliveryLocation).toBe("Town");
  });

  it("falls back to the latest historical booking when none are reserving", () => {
    const selected = selectDirectTrailerDelivery([
      booking({ id: "cancelled-old", status: "cancelled", created_at: "2026-09-01T00:00:00.000Z" }),
      booking({ id: "collected-new", status: "Collected", created_at: "2026-10-01T00:00:00.000Z", consignee: "Archive" }),
    ]);

    expect(selected?.id).toBe("collected-new");
  });

  it("does not duplicate a vessel trailer when delivery history has many rows", () => {
    const rows = assembleDirectTrailerReport({
      vesselTrailers: [marked()],
      operations: [operation],
      trailers: [trailer()],
      bookings: [
        booking({ id: "a", status: "cancelled", created_at: "2026-09-01T00:00:00.000Z" }),
        booking({ id: "b", status: "collected", created_at: "2026-09-02T00:00:00.000Z" }),
        booking({ id: "c", status: "scheduled", created_at: "2026-10-02T00:00:00.000Z" }),
      ],
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]?.deliveryStatus).toBe("scheduled");
  });

  it("labels current position by departed, waiting compound, bay, not received, then fallback", () => {
    expect(directTrailerCurrentPosition({
      arrivalRecordId: "trailer-1",
      compoundPosition: null,
      operationalStatus: "In Compound",
      departureDate: "2026-10-02",
    })).toBe(DIRECT_TRAILER_DEPARTED);
    expect(directTrailerCurrentPosition({
      arrivalRecordId: "trailer-1",
      compoundPosition: "P02",
      operationalStatus: "Departed",
      departureDate: null,
    })).toBe(DIRECT_TRAILER_DEPARTED);

    expect(directTrailerCurrentPosition({
      arrivalRecordId: "trailer-1",
      compoundPosition: null,
      operationalStatus: "Awaiting Position",
      departureDate: null,
    })).toBe(DIRECT_TRAILER_WAITING_COMPOUND);
    expect(directTrailerCurrentPosition({
      arrivalRecordId: "trailer-1",
      compoundPosition: "P12",
      operationalStatus: "waiting_for_compound",
      departureDate: null,
    })).toBe(DIRECT_TRAILER_WAITING_COMPOUND);

    expect(directTrailerCurrentPosition({
      arrivalRecordId: "trailer-1",
      compoundPosition: "p2",
      operationalStatus: "In Compound",
      departureDate: null,
    })).toBe("P02");
    expect(directTrailerCurrentPosition({
      arrivalRecordId: "trailer-1",
      compoundPosition: "P50",
      operationalStatus: "In Compound",
      departureDate: null,
    })).toBe("P50");
    expect(directTrailerCurrentPosition({
      arrivalRecordId: "trailer-1",
      compoundPosition: "p80",
      operationalStatus: "In Compound",
      departureDate: null,
    })).toBe("P80");

    expect(directTrailerCurrentPosition({
      arrivalRecordId: null,
      compoundPosition: null,
      operationalStatus: null,
      departureDate: null,
    })).toBe(DIRECT_TRAILER_NOT_RECEIVED);

    expect(directTrailerCurrentPosition({
      arrivalRecordId: "trailer-1",
      compoundPosition: null,
      operationalStatus: "On Delivery",
      departureDate: null,
    })).toBe(DIRECT_TRAILER_NO_POSITION);
  });

  it("shows a marked trailer that has not been received", () => {
    const rows = assembleDirectTrailerReport({
      vesselTrailers: [marked({
        id: "vot-expected",
        trailer_number: "FS300",
        arrival_record_id: null,
        arrival_confirmed_at: null,
        discharged_at: null,
        load_status: "Loaded",
      })],
      operations: [operation],
      trailers: [trailer({ id: "should-not-attach", compound_position: "P02" })],
      bookings: [booking({ trailer_id: "should-not-attach" })],
    });

    expect(rows[0]).toMatchObject({
      receptionStatus: DIRECT_TRAILER_NOT_RECEIVED,
      currentPosition: DIRECT_TRAILER_NOT_RECEIVED,
      receptionAt: null,
      deliveryStatus: null,
      loadStatus: "Loaded",
      vesselName: "Commodore Clipper",
    });
  });

  it("shows Departed for a received trailer that has left, and keeps the stored load status", () => {
    const rows = assembleDirectTrailerReport({
      vesselTrailers: [marked({ load_status: "Empty" })],
      operations: [operation],
      trailers: [trailer({
        compound_position: null,
        load_status: "Loaded",
        operational_status: "Departed",
        departure_date: "2026-10-02",
      })],
      bookings: [],
    });

    expect(rows[0]).toMatchObject({
      currentPosition: DIRECT_TRAILER_DEPARTED,
      loadStatus: "Loaded",
      receptionStatus: "Received",
    });
  });
});

describe("direct trailers filters and csv", () => {
  const rows = assembleDirectTrailerReport({
    vesselTrailers: [
      marked({ id: "vot-a", trailer_number: "FS100", customer: "Post Office", arrival_record_id: "trailer-a" }),
      marked({
        id: "vot-b",
        trailer_number: "FS200",
        customer: "Waitrose",
        vessel_operation_id: "vo-2",
        arrival_record_id: null,
        arrival_confirmed_at: null,
        load_status: "Loaded",
      }),
    ],
    operations: [
      operation,
      { id: "vo-2", vessel_name: "Commodore Goodwill", sailing_reference: "CG-9", expected_arrival_at: "2026-09-01T06:00:00.000Z" },
    ],
    trailers: [trailer({ id: "trailer-a", compound_position: null, operational_status: "Awaiting Position" })],
    bookings: [booking({ trailer_id: "trailer-a", status: "scheduled" })],
  });

  it("filters by date, customer, vessel, reception, delivery status and trailer number", () => {
    expect(filterDirectTrailers(rows, EMPTY_DIRECT_TRAILER_FILTERS)).toHaveLength(2);
    expect(filterDirectTrailers(rows, { ...EMPTY_DIRECT_TRAILER_FILTERS, customer: "wait" }).map((row) => row.trailerNumber)).toEqual(["FS200"]);
    expect(filterDirectTrailers(rows, { ...EMPTY_DIRECT_TRAILER_FILTERS, vessel: "goodwill" }).map((row) => row.id)).toEqual(["vot-b"]);
    expect(filterDirectTrailers(rows, { ...EMPTY_DIRECT_TRAILER_FILTERS, vessel: "CC-100" }).map((row) => row.id)).toEqual(["vot-a"]);
    expect(filterDirectTrailers(rows, { ...EMPTY_DIRECT_TRAILER_FILTERS, reception: "not_received" }).map((row) => row.id)).toEqual(["vot-b"]);
    expect(filterDirectTrailers(rows, { ...EMPTY_DIRECT_TRAILER_FILTERS, deliveryStatus: "scheduled" }).map((row) => row.id)).toEqual(["vot-a"]);
    expect(filterDirectTrailers(rows, { ...EMPTY_DIRECT_TRAILER_FILTERS, deliveryStatus: "none" }).map((row) => row.id)).toEqual(["vot-b"]);
    expect(filterDirectTrailers(rows, { ...EMPTY_DIRECT_TRAILER_FILTERS, search: "fs 200" }).map((row) => row.id)).toEqual(["vot-b"]);
    expect(filterDirectTrailers(rows, { ...EMPTY_DIRECT_TRAILER_FILTERS, startDate: "2026-10-01", endDate: "2026-10-03" }).map((row) => row.id)).toEqual(["vot-a"]);
    expect(rows.find((row) => row.id === "vot-a")?.currentPosition).toBe(DIRECT_TRAILER_WAITING_COMPOUND);
  });

  it("exports csv for the filtered rows only", () => {
    const filtered = filterDirectTrailers(rows, { ...EMPTY_DIRECT_TRAILER_FILTERS, search: "FS100" });
    const csv = buildDirectTrailerCsv(filtered);

    expect(csv).toContain("Trailer Number");
    expect(csv).toContain("Consignee / Delivery Destination");
    expect(csv).toContain("FS100");
    expect(csv).toContain("Waiting Compound");
    expect(csv).toContain("Scheduled");
    expect(csv).not.toContain("FS200");
    expect(csv).not.toContain("Waitrose");
  });
});
