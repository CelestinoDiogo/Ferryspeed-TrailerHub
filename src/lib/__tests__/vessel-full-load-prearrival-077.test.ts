import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  applyAddTrailerFieldChange,
  resolveAddTrailerWrite,
  vesselTrailerFullLoadColumn,
  type TrailerFormState,
} from "@/app/dashboard/vessel-operations/[id]/hooks/use-vessel-operation";
import { buildInitialReceptionFormState } from "@/app/dashboard/vessel-operations/[id]/hooks/use-vessel-reception";

const read = (relativePath: string) => readFileSync(path.resolve(process.cwd(), relativePath), "utf8");

const migration077 = read("supabase/migrations/077_vessel_full_load_prearrival_flag.sql");
const migration076 = read("supabase/migrations/076_confirm_vessel_trailer_full_load_for_customer.sql");
const databaseTypes = read("src/lib/database.types.ts");
const operationHook = read("src/app/dashboard/vessel-operations/[id]/hooks/use-vessel-operation.ts");
const arrivalsReport = read("src/lib/reports/report-data.ts");
const receptionHook = read("src/app/dashboard/vessel-operations/[id]/hooks/use-vessel-reception.ts");

const baseForm = (overrides: Partial<TrailerFormState> = {}): TrailerFormState => ({
  trailerNumber: "PFC100",
  ownershipType: "company",
  trailerSource: "company",
  externalCompany: "",
  plannedDestination: "Compound",
  priorityReason: "",
  manifestChangeReason: "",
  customer: "",
  bookingReference: "",
  fullLoadForCustomer: false,
  loadStatus: "",
  expectedFrontTemperature: "",
  expectedRearTemperature: "",
  expectedTemperatureUnit: "C",
  priorityLevel: "normal",
  notes: "",
  ...overrides,
});

describe("077 Full Load pre-arrival flag", () => {
  it("adds only a non-null boolean defaulting to false and does not edit 076", () => {
    expect(migration077).toContain("alter table public.vessel_operation_trailers");
    expect(migration077).toContain("add column if not exists full_load_for_customer boolean not null default false");
    expect(migration077).not.toContain("confirm_vessel_trailer_full_load_for_customer");
    expect(migration077).not.toContain("drop column");
    expect(migration076).not.toContain("add column if not exists full_load_for_customer");
    expect(migration076).toContain("create or replace function public.confirm_vessel_trailer_full_load_for_customer");
  });

  it("exposes full_load_for_customer as boolean on vessel_operation_trailers", () => {
    const tableStart = databaseTypes.indexOf("vessel_operation_trailers:");
    const tableSlice = databaseTypes.slice(tableStart, databaseTypes.indexOf("vessel_inspection_damages:"));
    expect(tableSlice).toContain("full_load_for_customer: boolean;");
  });

  it("A. keeps a normal Add Trailer write on the default false flag", () => {
    const write = resolveAddTrailerWrite(baseForm({
      customer: "Optional Customer",
      bookingReference: "  BR-1  ",
      loadStatus: " Empty ",
    }));
    expect(write).toEqual({
      ok: true,
      write: {
        full_load_for_customer: false,
        customer: "Optional Customer",
        booking_reference: "BR-1",
        load_status: "Empty",
      },
    });
    expect(vesselTrailerFullLoadColumn({})).toBe(false);
    expect(vesselTrailerFullLoadColumn({ full_load_for_customer: false })).toBe(false);
    expect(operationHook).toContain("full_load_for_customer: vesselTrailerFullLoadColumn(row)");
  });

  it("B. persists Full Load, requires customer, forces Loaded, and keeps booking reference optional", () => {
    expect(resolveAddTrailerWrite(baseForm({ fullLoadForCustomer: true, bookingReference: "" }))).toEqual({
      ok: false,
      error: "Customer is required for Full Load for Customer.",
    });
    expect(resolveAddTrailerWrite(baseForm({ fullLoadForCustomer: true, customer: "   " }))).toEqual({
      ok: false,
      error: "Customer is required for Full Load for Customer.",
    });

    const write = resolveAddTrailerWrite(baseForm({
      fullLoadForCustomer: true,
      customer: " Island Fuels ",
      bookingReference: "",
      loadStatus: "Empty",
    }));
    expect(write).toEqual({
      ok: true,
      write: {
        full_load_for_customer: true,
        customer: "Island Fuels",
        booking_reference: null,
        load_status: "Loaded",
      },
    });

    const withBooking = resolveAddTrailerWrite(baseForm({
      fullLoadForCustomer: true,
      customer: "Island Fuels",
      bookingReference: " BK-9 ",
      loadStatus: "",
    }));
    expect(withBooking).toMatchObject({
      ok: true,
      write: { booking_reference: "BK-9", load_status: "Loaded", full_load_for_customer: true },
    });

    const checked = applyAddTrailerFieldChange(baseForm({ loadStatus: "Empty" }), "fullLoadForCustomer", true);
    expect(checked.fullLoadForCustomer).toBe(true);
    expect(checked.loadStatus).toBe("Loaded");
    expect(applyAddTrailerFieldChange(checked, "loadStatus", "Empty").loadStatus).toBe("Loaded");
    expect(applyAddTrailerFieldChange(checked, "plannedDestination", "Portsmouth").plannedDestination).toBe("Portsmouth");
  });

  it("C. opens stored Full Load with the checkbox selected, vessel customer, Loaded, and Local rejected", () => {
    const form = buildInitialReceptionFormState({
      trailer: {
        full_load_for_customer: true,
        customer: " Island Fuels ",
        load_status: "Empty",
      },
      activeTrailer: {
        customer: "Other Customer",
        load_status: "Empty",
        is_local: true,
      },
    });

    expect(form.fullLoadForCustomer).toBe(true);
    expect(form.customer).toBe("Island Fuels");
    expect(form.loadStatus).toBe("Loaded");
    expect(form.destination).toBe("compound");
    expect(receptionHook).toContain("setFormState(buildInitialReceptionFormState({ trailer, activeTrailer }))");
    expect(arrivalsReport).toContain("full_load_for_customer");
    expect(operationHook).toContain("full_load_for_customer");
  });

  it("D. opens a stored false row as normal reception", () => {
    const form = buildInitialReceptionFormState({
      trailer: {
        full_load_for_customer: false,
        customer: "Vessel Customer",
        load_status: "Empty",
      },
      activeTrailer: {
        customer: "Active Customer",
        load_status: "Loaded",
        is_local: true,
      },
    });

    expect(form.fullLoadForCustomer).toBe(false);
    expect(form.customer).toBe("Active Customer");
    expect(form.loadStatus).toBe("Empty");
    expect(form.destination).toBe("local");

    const missingFlag = buildInitialReceptionFormState({
      trailer: { customer: null, load_status: null },
    });
    expect(missingFlag.fullLoadForCustomer).toBe(false);
    expect(missingFlag.destination).toBe("compound");
    expect(missingFlag.loadStatus).toBe("");
  });
});
