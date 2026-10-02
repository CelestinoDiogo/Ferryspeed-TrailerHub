import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { resolveAddTrailerWrite } from "@/app/dashboard/vessel-operations/[id]/hooks/use-vessel-operation";
import { buildInitialReceptionFormState, getFullLoadReceptionBlock } from "@/app/dashboard/vessel-operations/[id]/hooks/use-vessel-reception";
import { previewVesselTrailerImport } from "@/lib/imports/vessel-trailer-list-import";
import {
  canBulkConfirmVesselTrailerReception,
  canConfirmVesselTrailerReception,
  validateTrailerPlanning,
  type VesselOperationTrailerRecord,
} from "@/lib/vessel-operations";
import {
  BULK_RECEPTION_FULL_LOAD_REASON,
  getPlanningFullLoadBlock,
  isPersistedLocalFullLoad,
  planningFullLoadColumnWrite,
  PLANNING_FULL_LOAD_CUSTOMER_REQUIRED,
  PLANNING_FULL_LOAD_LOCAL_BLOCK,
  readPlanningFullLoad,
  setPlanningFullLoad,
} from "@/lib/vessel-planning-full-load";

const read = (relativePath: string) => readFileSync(path.resolve(process.cwd(), relativePath), "utf8");

const migration076 = read("supabase/migrations/076_confirm_vessel_trailer_full_load_for_customer.sql");
const prearrivalMigration = read("supabase/migrations/077_vessel_full_load_prearrival_flag.sql");
const planningPage = read("src/app/dashboard/vessel-operations/[id]/planning/page.tsx");
const addTrailerForm = read("src/app/dashboard/vessel-operations/[id]/components/add-vessel-trailer-form.tsx");
const operationHook = read("src/app/dashboard/vessel-operations/[id]/hooks/use-vessel-operation.ts");
const importSource = read("src/lib/imports/vessel-trailer-list-import.ts");
const receptionHook = read("src/app/dashboard/vessel-operations/[id]/hooks/use-vessel-reception.ts");
const arrivalsPage = read("src/app/dashboard/vessel-operations/[id]/arrivals/page.tsx");
const trailerChecks = read("src/lib/reports/vessel-trailer-checks-report.ts");
const inspectionPhotos = read("src/app/dashboard/vessel-operations/[id]/boat-check/[vesselTrailerId]/page.tsx");

const bulkReception = receptionHook.slice(
  receptionHook.indexOf("export async function confirmVesselTrailersReceptionSequentially"),
  receptionHook.indexOf("export function useVesselReception"),
);
const fullLoadReception = receptionHook.slice(
  receptionHook.indexOf("export async function confirmVesselTrailerFullLoadForCustomer"),
  receptionHook.indexOf("export async function confirmVesselTrailersReceptionSequentially"),
);
const normalReception = receptionHook.slice(
  receptionHook.indexOf("export async function confirmVesselTrailerReception"),
  receptionHook.indexOf("export async function confirmVesselTrailerFullLoadForCustomer"),
);

const planningTrailer = (
  overrides: Partial<VesselOperationTrailerRecord> = {},
): VesselOperationTrailerRecord => ({
  id: "planning-row",
  vessel_operation_id: "operation",
  trailer_number: "4335001",
  customer: "POST OFFICE",
  booking_reference: "BK-1",
  priority_level: "normal",
  planned_destination: "Compound",
  ownership_type: "company",
  trailer_source: "company",
  external_company: null,
  planning_notes: "Keep frozen",
  status: "expected",
  arrival_status: "expected",
  full_load_for_customer: false,
  ...overrides,
});

describe("planning full load on the live production base", () => {
  it("does not add a second migration and keeps migration 076 untouched as the delivery path", () => {
    expect(existsSync(path.resolve(process.cwd(), "supabase/migrations/077_vessel_operation_trailers_full_load_for_customer.sql"))).toBe(false);
    expect(prearrivalMigration).toContain("add column if not exists full_load_for_customer boolean not null default false");
    expect(migration076).toContain("create or replace function public.confirm_vessel_trailer_full_load_for_customer");
    expect(migration076).not.toContain("add column if not exists full_load_for_customer");
    expect(planningPage).not.toContain("create_delivery_booking");
    expect(planningPage).not.toContain("confirm_vessel_trailer_full_load_for_customer");
  });

  it("keeps the live Add Trailer Full Load checkbox and its customer rule", () => {
    expect(addTrailerForm).toContain("Full Load for Customer");
    expect(operationHook).toContain("full_load_for_customer: resolvedWrite.write.full_load_for_customer");
    expect(resolveAddTrailerWrite({
      fullLoadForCustomer: true,
      customer: "",
      bookingReference: "",
      loadStatus: "",
    })).toEqual({
      ok: false,
      error: "Customer is required for Full Load for Customer.",
    });
    expect(resolveAddTrailerWrite({
      fullLoadForCustomer: true,
      customer: "POST OFFICE",
      bookingReference: "BK-9",
      loadStatus: "Empty",
    })).toEqual({
      ok: true,
      write: {
        full_load_for_customer: true,
        customer: "POST OFFICE",
        booking_reference: "BK-9",
        load_status: "Loaded",
      },
    });
  });

  it("lets an imported planning row be marked, requires customer, and persists true without touching other fields", () => {
    expect(getPlanningFullLoadBlock({
      full_load_for_customer: true,
      customer: "",
      trailer_source: "company",
    })).toBe(PLANNING_FULL_LOAD_CUSTOMER_REQUIRED);
    expect(validateTrailerPlanning(planningTrailer({ full_load_for_customer: true, customer: "" })).issues
      .map((issue) => issue.message)).toContain(PLANNING_FULL_LOAD_CUSTOMER_REQUIRED);

    const checked = setPlanningFullLoad({
      full_load_for_customer: false,
      customer: "POST OFFICE",
      booking_reference: "BK-1",
      planning_notes: "Keep frozen",
    }, true);
    expect(checked.full_load_for_customer).toBe(true);
    expect(checked.customer).toBe("POST OFFICE");
    expect(checked.booking_reference).toBe("BK-1");
    expect(checked.planning_notes).toBe("Keep frozen");
    expect(planningFullLoadColumnWrite({ fullLoadForCustomer: true, arrivalRecordId: null })).toEqual({
      full_load_for_customer: true,
    });
    expect(readPlanningFullLoad({ full_load_for_customer: true })).toBe(true);
    expect(planningPage).toContain("full_load_for_customer: readPlanningFullLoad(row)");
    expect(planningPage).toContain("...planningFullLoadColumnWrite(");
  });

  it("persists false when unchecked and leaves a normal trailer normal", () => {
    const unchecked = setPlanningFullLoad({
      full_load_for_customer: true,
      customer: "WAITROSE",
      planned_destination: "Compound",
    }, false);
    expect(unchecked.full_load_for_customer).toBe(false);
    expect(unchecked.customer).toBe("WAITROSE");
    expect(unchecked.planned_destination).toBe("Compound");
    expect(planningFullLoadColumnWrite({ fullLoadForCustomer: false, arrivalRecordId: null })).toEqual({
      full_load_for_customer: false,
    });
    expect(getPlanningFullLoadBlock({
      full_load_for_customer: false,
      customer: "",
      trailer_source: "company",
    })).toBeNull();
    expect(validateTrailerPlanning(planningTrailer()).issues.map((issue) => issue.field)).not.toContain("full_load_for_customer");
  });

  it("blocks a newly checked Local Full Load and a source change to Local", () => {
    expect(getPlanningFullLoadBlock({
      full_load_for_customer: true,
      customer: "POST OFFICE",
      trailer_source: "local",
      persistedFullLoad: false,
      persistedTrailerSource: "local",
    })).toBe(PLANNING_FULL_LOAD_LOCAL_BLOCK);
    expect(getPlanningFullLoadBlock({
      full_load_for_customer: true,
      customer: "POST OFFICE",
      trailer_source: "local",
      persistedFullLoad: true,
      persistedTrailerSource: "company",
    })).toBe(PLANNING_FULL_LOAD_LOCAL_BLOCK);
    expect(planningPage).toContain("PLANNING_FULL_LOAD_LOCAL_BLOCK");
    expect(planningPage).toContain('disabled={!isEditable || (isLocalSource(newDraft.trailer_source) && !newDraft.full_load_for_customer)}');
  });

  it("lets a stored Local Full Load row save without clearing the flag or blocking other rows", () => {
    expect(isPersistedLocalFullLoad({
      full_load_for_customer: true,
      trailer_source: "local",
      persistedFullLoad: true,
      persistedTrailerSource: "local",
    })).toBe(true);
    expect(getPlanningFullLoadBlock({
      full_load_for_customer: true,
      customer: "POST OFFICE",
      trailer_source: "local",
      persistedFullLoad: true,
      persistedTrailerSource: "local",
    })).toBeNull();
    expect(validateTrailerPlanning({
      ...planningTrailer({
        full_load_for_customer: true,
        trailer_source: "local",
        customer: "POST OFFICE",
        planning_notes: "Edited note",
      }),
      persisted_full_load_for_customer: true,
      persisted_trailer_source: "local",
    }).issues.map((issue) => issue.field)).not.toContain("full_load_for_customer");
    expect(planningFullLoadColumnWrite({ fullLoadForCustomer: true, arrivalRecordId: null })).toEqual({
      full_load_for_customer: true,
    });
    expect(planningPage).toContain("persistedFullLoad: trailer.persisted_full_load_for_customer");
  });

  it("still allows unchecking Full Load before reception and keeps a normal Local trailer valid", () => {
    expect(getPlanningFullLoadBlock({
      full_load_for_customer: false,
      customer: "",
      trailer_source: "local",
      persistedFullLoad: true,
      persistedTrailerSource: "local",
    })).toBeNull();
    expect(planningFullLoadColumnWrite({ fullLoadForCustomer: false, arrivalRecordId: null })).toEqual({
      full_load_for_customer: false,
    });
    expect(validateTrailerPlanning(planningTrailer({
      full_load_for_customer: false,
      trailer_source: "local",
      customer: "",
    })).issues.map((issue) => issue.field)).not.toContain("full_load_for_customer");
    expect(validateTrailerPlanning(planningTrailer({
      full_load_for_customer: true,
      trailer_source: "company",
      customer: "WAITROSE",
    })).issues.map((issue) => issue.field)).not.toContain("full_load_for_customer");
  });

  it("does not let Add Trailer create Local plus Full Load, and keeps reception and bulk protection", () => {
    expect(addTrailerForm).not.toContain('value="local"');
    expect(operationHook).toContain('trailerSource: "company" | "outsourced" | "unknown"');
    expect(getFullLoadReceptionBlock({
      fullLoadForCustomer: true,
      customer: "POST OFFICE",
      destination: "local",
      loadStatus: "Loaded",
    })).toBe("Full Load for Customer cannot be received as a Local Trailer.");
    expect(planningFullLoadColumnWrite({
      fullLoadForCustomer: false,
      arrivalRecordId: "already-received",
    })).toEqual({});
    expect(planningPage).toContain("isPlanningFullLoadLocked(trailer.arrival_record_id)");
  });

  it("prefills the existing reception form and still uses the 076 RPC for delivery", () => {
    const prefilled = buildInitialReceptionFormState({
      trailer: { customer: "POST OFFICE", load_status: null, full_load_for_customer: true },
      activeTrailer: { customer: "Other", load_status: "Empty", is_local: false },
    });
    expect(prefilled.fullLoadForCustomer).toBe(true);
    expect(prefilled.customer).toBe("POST OFFICE");
    expect(prefilled.loadStatus).toBe("Loaded");
    expect(prefilled.destination).toBe("compound");

    const normal = buildInitialReceptionFormState({
      trailer: { customer: "WAITROSE", load_status: "Empty", full_load_for_customer: false },
      activeTrailer: null,
    });
    expect(normal.fullLoadForCustomer).toBe(false);
    expect(normal.loadStatus).toBe("Empty");

    expect(receptionHook).toContain("setFormState(buildInitialReceptionFormState({ trailer, activeTrailer }))");
    expect(fullLoadReception).toContain('rpc("confirm_vessel_trailer_full_load_for_customer"');
    expect(fullLoadReception).not.toContain("confirm_vessel_trailer_arrival");
    expect(normalReception).toContain('rpc("confirm_vessel_trailer_arrival"');
    expect(normalReception).not.toContain("confirm_vessel_trailer_full_load_for_customer");
  });

  it("keeps planned Full Load trailers out of normal bulk reception", () => {
    const eligible = {
      arrival_status: "arrived" as const,
      arrival_record_id: null,
      status: "arrived" as const,
      full_load_for_customer: false,
    };
    const plannedFullLoad = { ...eligible, full_load_for_customer: true };
    expect(canConfirmVesselTrailerReception(plannedFullLoad)).toBe(true);
    expect(canBulkConfirmVesselTrailerReception(plannedFullLoad)).toBe(false);
    expect(canBulkConfirmVesselTrailerReception(eligible)).toBe(true);
    expect(arrivalsPage).toContain("canBulkConfirmVesselTrailerReception(trailer, operation)");
    expect(arrivalsPage).toContain("{BULK_RECEPTION_FULL_LOAD_REASON}");
    expect(BULK_RECEPTION_FULL_LOAD_REASON).toBe("Full Load for Customer requires individual Confirm Reception.");
    expect(arrivalsPage).toContain("onConfirmReception={() => void reception.openReception(trailer)}");
    expect(bulkReception).toContain("isPlannedFullLoadForCustomer(trailer)");
    expect(bulkReception).toContain("await confirmVesselTrailerReception");
    expect(bulkReception).not.toContain("confirm_vessel_trailer_full_load_for_customer");
  });

  it("leaves Excel import without a Full Load column and starts imported drafts unchecked", () => {
    expect(importSource).not.toContain("full_load");
    expect(importSource).not.toContain("Full Load");
    expect(importSource).not.toContain("Direct Trailer");
    const preview = previewVesselTrailerImport([
      "Trailer Number,Customer,Booking Reference",
      "4335001,POST OFFICE,BKG-1",
    ].join("\n"));
    expect(preview.accepted[0]).not.toHaveProperty("full_load_for_customer");
    expect(preview.accepted[0]).toMatchObject({
      trailer_number: "4335001",
      customer: "POST OFFICE",
      booking_reference: "BKG-1",
    });
    const applyImported = planningPage.slice(
      planningPage.indexOf("const applyImportedRows"),
      planningPage.indexOf("const importTrailers"),
    );
    expect(applyImported).toContain("...emptyDraft()");
    expect(applyImported).not.toContain("full_load_for_customer:");
    expect(planningPage).toContain("full_load_for_customer: false");
  });

  it("still contains Trailer Checks and the inspection photo hotfix", () => {
    expect(trailerChecks).toContain("export function buildVesselTrailerChecksReportRows");
    expect(existsSync(path.resolve(process.cwd(), "src/app/dashboard/vessel-operations/[id]/trailer-checks/page.tsx"))).toBe(true);
    expect(inspectionPhotos).toContain("resolveInspectionPhotoPreviewUrl");
    expect(inspectionPhotos).toContain("<img src={photo.previewUrl}");
  });
});
