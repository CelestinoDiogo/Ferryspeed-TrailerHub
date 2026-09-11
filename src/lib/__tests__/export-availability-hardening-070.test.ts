import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isTrailerAvailableForNewExportAllocation, isTrailerPresentInCompoundInventory } from "@/lib/export-allocation";
import {
  mapCreateExportAllocationRpcError,
  TRAILER_NO_LONGER_AVAILABLE_FOR_EXPORT_MESSAGE,
} from "@/lib/operations/create-export-allocation";
import {
  TRAILER_ACTIVE_EXPORT_ALLOCATION_MESSAGE,
  TRAILER_RESERVED_FOR_DELIVERY_MESSAGE,
  TrailerJobConflictError,
} from "@/lib/trailer-job-eligibility";

const migration070 = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/070_export_allocation_create_guard.sql"),
  "utf8",
);
const migration063 = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/063_canonical_compound_physical_presence.sql"),
  "utf8",
);
const migration064 = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/064_trailer_requests.sql"),
  "utf8",
);
const migration065 = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/065_delivery_canonical_compound_presence.sql"),
  "utf8",
);
const migration067 = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/067_waiting_compound_canonical_alignment.sql"),
  "utf8",
);
const newExportPage = readFileSync(
  path.resolve(process.cwd(), "src/app/dashboard/export-operations/new/page.tsx"),
  "utf8",
);
const persistSource = readFileSync(
  path.resolve(process.cwd(), "src/lib/imports/export-allocation-import-persist.ts"),
  "utf8",
);
const assignSource = readFileSync(
  path.resolve(process.cwd(), "src/lib/operations/assign-export-allocation-trailer.ts"),
  "utf8",
);
const trailerRequestActions = readFileSync(
  path.resolve(process.cwd(), "src/lib/operations/trailer-request-actions.ts"),
  "utf8",
);
const createRoute = readFileSync(
  path.resolve(process.cwd(), "src/app/api/export-allocations/create/route.ts"),
  "utf8",
);
const helperSource = readFileSync(
  path.resolve(process.cwd(), "src/lib/export-allocation.ts"),
  "utf8",
);

const compoundTrailer = {
  id: "fs-1",
  trailer_number: "FS1001",
  compound_position: "P01",
  departure_date: null,
  is_local: false,
  load_status: "Empty",
  operational_status: "In Compound",
};

describe("070 Export availability SQL guard", () => {
  const eligibilityStart = migration070.indexOf("create or replace function public.is_trailer_available_for_new_export_allocation");
  const eligibilitySql = migration070.slice(
    eligibilityStart,
    migration070.indexOf("$$;", eligibilityStart) + 3,
  );

  it("adds a reusable eligibility function and an atomic CREATE RPC", () => {
    expect(migration070).toContain("create or replace function public.is_trailer_available_for_new_export_allocation");
    expect(migration070).toContain("create or replace function public.assert_trailer_available_for_new_export_allocation");
    expect(migration070).toContain("create or replace function public.create_export_allocation");
    expect(migration070).toContain("for update");
    expect(migration070).toContain("perform public.assert_trailer_available_for_new_export_allocation");
    expect(migration070).toContain("when unique_violation then");
  });

  it("does not require canonical Compound presence or Local exclusion for Export CREATE", () => {
    expect(migration070).toContain("Does NOT require canonical P01–P50 presence");
    expect(migration070).toContain("Does NOT require is_local IS NOT TRUE");
    expect(eligibilitySql).not.toContain("is_canonical_compound_physical_presence");
    expect(eligibilitySql).not.toContain("is_local");
  });

  it("blocks active Delivery except collected/cancelled and requires Empty at write time", () => {
    expect(migration070).toContain("booking.status not in ('collected', 'cancelled')");
    expect(migration070).toContain("raise exception 'Trailer is reserved for Delivery.'");
    expect(migration070).toContain("raise exception 'Trailer is no longer Empty.'");
    expect(migration070).toContain("raise exception 'This trailer already has an active export allocation.'");
    expect(migration070).toContain("raise exception 'Trailer is no longer in Compound.'");
    expect(migration070).toContain("raise exception 'Trailer is no longer available for Export allocation.'");
  });

  it("aligns Trailer Request board eligibility without rewriting allocation", () => {
    expect(migration070).toContain("create or replace function public.is_trailer_assignable_on_trailer_request_board");
    expect(migration070).toContain("and public.is_trailer_available_for_new_export_allocation(t.id)");
    expect(migration070).toContain("and public.is_canonical_compound_physical_presence(");
    expect(migration064).toContain("if not public.is_trailer_assignable_on_trailer_request_board(v_trailer.id) then");
    expect(trailerRequestActions).toContain("allocate_trailer_request_line");
    expect(trailerRequestActions).not.toContain("create_export_allocation");
  });

  it("locks down search_path, grants, and the assertion helper", () => {
    expect(migration070).toContain("set search_path = pg_catalog, public");
    expect(migration070).toContain("security definer");
    expect(migration070).toContain("revoke execute on function public.assert_trailer_available_for_new_export_allocation(uuid) from anon");
    expect(migration070).toContain("revoke execute on function public.assert_trailer_available_for_new_export_allocation(uuid) from authenticated");
    expect(migration070).toContain("grant execute on function public.create_export_allocation(uuid, text, date, text, text, text, text, timestamptz, text, boolean, text, text) to authenticated");
    expect(migration070).toContain("revoke execute on function public.create_export_allocation(uuid, text, date, text, text, text, text, timestamptz, text, boolean, text, text) from anon");
    expect(migration070).toContain("grant execute on function public.is_trailer_available_for_new_export_allocation(uuid) to authenticated");
  });

  it("does not rewrite canonical Compound presence migrations", () => {
    expect(migration063).toContain("is_canonical_compound_physical_presence");
    expect(migration065).toContain("on_delivery");
    expect(migration067).toContain("waiting");
    expect(migration070).not.toContain("create or replace function public.is_canonical_compound_physical_presence");
  });
});

describe("New Export CREATE path", () => {
  it("submits through the server API instead of a browser table insert", () => {
    expect(newExportPage).toContain("/api/export-allocations/create");
    expect(newExportPage).toContain("getSessionToken");
    expect(newExportPage).not.toContain("insert(insertPayload)");
    expect(createRoute).toContain("createExportAllocation");
    expect(createRoute).toContain("export_operations");
    expect(createRoute).toContain('"edit"');
  });

  it("omits reserved trailers from the selector via the canonical helper", () => {
    expect(newExportPage).toContain("isTrailerAvailableForNewExportAllocation");
    expect(newExportPage).toContain("hasActiveDelivery:");
    expect(newExportPage).toContain("activeDeliveryStatus:");
    expect(helperSource).toContain("isActiveDeliveryBookingStatus(commitment.activeDeliveryStatus)");
  });
});

describe("Assign/reassign truthful Delivery state", () => {
  it("assigns through the SQL reservation RPC instead of check-then-update", () => {
    expect(assignSource).toContain('rpc("assign_export_allocation_trailer"');
    expect(assignSource).not.toContain(".update({");
    expect(assignSource).not.toContain("hasActiveDelivery: false");
  });
});

describe("Excel persist uses the same SQL CREATE guard", () => {
  it("routes assigned rows through createExportAllocationViaRpc and keeps unassigned inserts", () => {
    expect(persistSource).toContain("createExportAllocationViaRpc");
    expect(persistSource).toContain("persistAssignedExportAllocation");
    expect(persistSource).toContain("insertUnassignedExportAllocation");
    expect(persistSource).toContain("trailerId: null");
    expect(persistSource).toContain("Row-level failures are recorded");
    expect(persistSource).toContain("fetchImportTrailerCandidates");
  });
});

describe("Export CREATE RPC error mapping", () => {
  it("maps reserved, already-allocated, and generic stale-state messages", () => {
    expect(mapCreateExportAllocationRpcError("Trailer is reserved for Delivery.")).toBeInstanceOf(TrailerJobConflictError);
    expect(mapCreateExportAllocationRpcError("Trailer is reserved for Delivery.").message).toBe(
      TRAILER_RESERVED_FOR_DELIVERY_MESSAGE,
    );
    expect(mapCreateExportAllocationRpcError("This trailer already has an active export allocation.")).toBeInstanceOf(
      TrailerJobConflictError,
    );
    expect(mapCreateExportAllocationRpcError("This trailer already has an active export allocation.").message).toBe(
      TRAILER_ACTIVE_EXPORT_ALLOCATION_MESSAGE,
    );
    expect(mapCreateExportAllocationRpcError("Trailer is no longer Empty.").message).toBe("Trailer is no longer Empty.");
    expect(mapCreateExportAllocationRpcError("Trailer is no longer in Compound.").message).toBe(
      "Trailer is no longer in Compound.",
    );
    expect(mapCreateExportAllocationRpcError(null).message).toBe(TRAILER_NO_LONGER_AVAILABLE_FOR_EXPORT_MESSAGE);
  });
});

describe("Compound presence is unchanged while Export is blocked", () => {
  it("keeps Empty + scheduled/ready physically present and unavailable for new Export", () => {
    expect(isTrailerPresentInCompoundInventory(compoundTrailer, null, "scheduled")).toBe(true);
    expect(isTrailerPresentInCompoundInventory(compoundTrailer, null, "ready")).toBe(true);
    expect(isTrailerAvailableForNewExportAllocation(compoundTrailer, { activeDeliveryStatus: "scheduled" })).toBe(false);
    expect(isTrailerAvailableForNewExportAllocation(compoundTrailer, { activeDeliveryStatus: "ready" })).toBe(false);
  });
});
