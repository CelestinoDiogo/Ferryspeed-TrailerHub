import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  getFullLoadReceptionBlock,
  reduceReceptionFormState,
  type ReceptionFormState,
} from "@/app/dashboard/vessel-operations/[id]/hooks/use-vessel-reception";

const read = (relativePath: string) => readFileSync(path.resolve(process.cwd(), relativePath), "utf8");

const migration051 = read("supabase/migrations/051_allow_reception_after_mark_arrived.sql");
const migration065 = read("supabase/migrations/065_delivery_canonical_compound_presence.sql");
const migration070 = read("supabase/migrations/070_export_allocation_create_guard.sql");
const migration072 = read("supabase/migrations/072_delivery_reservation_concurrency.sql");
const migration075 = read("supabase/migrations/075_export_allocation_reservation_guard.sql");
const migration076 = read("supabase/migrations/076_confirm_vessel_trailer_full_load_for_customer.sql");
const receptionHook = read("src/app/dashboard/vessel-operations/[id]/hooks/use-vessel-reception.ts");
const receptionModal = read("src/app/dashboard/vessel-operations/[id]/components/confirm-reception-modal.tsx");
const bulkModal = read("src/app/dashboard/vessel-operations/[id]/components/bulk-confirm-reception-modal.tsx");

const functionBody = migration076.slice(
  migration076.indexOf("as $$"),
  migration076.indexOf("comment on function public.confirm_vessel_trailer_full_load_for_customer"),
);

const normalReception = receptionHook.slice(
  receptionHook.indexOf("export async function confirmVesselTrailerReception"),
  receptionHook.indexOf("export async function confirmVesselTrailerFullLoadForCustomer"),
);
const fullLoadReception = receptionHook.slice(
  receptionHook.indexOf("export async function confirmVesselTrailerFullLoadForCustomer"),
  receptionHook.indexOf("export async function confirmVesselTrailersReceptionSequentially"),
);
const bulkReception = receptionHook.slice(
  receptionHook.indexOf("export async function confirmVesselTrailersReceptionSequentially"),
  receptionHook.indexOf("export function useVesselReception"),
);

const baseForm = (): ReceptionFormState => ({
  destination: "local",
  loadStatus: "Empty",
  customer: "",
  notes: "",
  fullLoadForCustomer: false,
});

describe("076 Full Load SQL", () => {
  it("adds one new function and does not edit 051, 065, 070, 072, or 075", () => {
    expect(migration076).toContain("create or replace function public.confirm_vessel_trailer_full_load_for_customer");
    expect(migration076).toContain("security definer");
    expect(migration076).toContain("set search_path = pg_catalog, public");
    for (const earlier of [migration051, migration065, migration070, migration072, migration075]) {
      expect(earlier).not.toContain("confirm_vessel_trailer_full_load_for_customer");
    }
  });

  it("1. Compound Full Load calls reception as Loaded then creates one scheduled delivery", () => {
    expect(functionBody).toContain("p_explicit_load_status => 'Loaded'");
    expect(functionBody).toContain("p_destination => p_destination");
    expect(functionBody).toContain("p_is_local => false");
    expect(functionBody).toContain("p_customer => v_customer");
    expect(functionBody).toContain("public.confirm_vessel_trailer_arrival(");
    expect(functionBody).toContain("public.create_delivery_booking(");
    expect(functionBody).toContain("p_status => 'scheduled'");
    expect(functionBody.indexOf("public.confirm_vessel_trailer_arrival(")).toBeLessThan(
      functionBody.indexOf("public.create_delivery_booking("),
    );
    expect(functionBody).toContain("'delivery_booking_created'");
    expect(functionBody).toContain("format('Delivery booking created for %s.', v_delivery_date)");
    expect(functionBody).toContain("'status', 'scheduled'");
    expect(functionBody).not.toMatch(/update\s+public\.trailers/i);
    expect(functionBody).not.toMatch(/insert\s+into\s+public\.delivery_bookings/i);
  });

  it("2. Waiting Compound is awaiting_position and does not require a bay", () => {
    expect(functionBody).toContain("p_destination is distinct from 'awaiting_position'");
    expect(functionBody).toContain("Full Load destination must be Compound or Waiting Compound.");
    expect(functionBody).toContain("if p_destination = 'compound' and nullif(trim(coalesce(p_compound_position, '')), '') is null");
    expect(functionBody).not.toContain("'on_delivery'");
  });

  it("3. a delivery failure rolls back because both writes share one function and no exception handler", () => {
    expect(functionBody).not.toMatch(/exception\s+when/i);
    expect(functionBody).not.toContain("commit");
    expect(functionBody.indexOf("public.create_delivery_booking(")).toBeLessThan(
      functionBody.indexOf("'delivery_booking_created'"),
    );
  });

  it("4. retry reads the one active booking id without aggregating uuid", () => {
    expect(functionBody).not.toMatch(/\bmin\s*\(/i);
    expect(functionBody).not.toMatch(/\bmax\s*\(/i);
    expect(functionBody).not.toContain("min(booking.id)");
    const countAt = functionBody.indexOf("select count(*)::integer");
    const oneAt = functionBody.indexOf("if v_active_count = 1 then");
    const idAt = functionBody.indexOf("select booking.id");
    expect(countAt).toBeGreaterThan(0);
    expect(oneAt).toBeGreaterThan(countAt);
    expect(idAt).toBeGreaterThan(oneAt);
    expect(functionBody).toContain("into v_active_count");
    expect(functionBody).toContain("into strict v_booking_id");
    const bootstrap004 = read("supabase/dev-bootstrap/004_full_load_076.sql");
    const marker = "-- Individual Full Load for Customer.";
    expect(bootstrap004.slice(bootstrap004.indexOf(marker))).toBe(migration076.slice(migration076.indexOf(marker)));
  });

  it("4. retry returns the existing booking and does not insert another delivery", () => {
    const retryAt = functionBody.indexOf("if v_row.arrival_record_id is not null then");
    const createAt = functionBody.indexOf("public.create_delivery_booking(");
    expect(retryAt).toBeGreaterThan(0);
    expect(retryAt).toBeLessThan(createAt);
    expect(functionBody).toContain("if v_active_count = 1 then");
    expect(functionBody).toContain("return query");
    expect(functionBody).toContain("select v_row.arrival_record_id, v_booking_id");
    expect(functionBody).toContain("is_reserving_delivery_booking_status(booking.status)");
  });

  it("4b. already received with no active delivery raises and does not repair", () => {
    expect(functionBody).toContain(
      "Full Load consistency error: reception is already confirmed and no active delivery exists. A delivery was not created.",
    );
    expect(functionBody).toContain("Full Load consistency error: more than one active delivery exists for this trailer.");
    const missingDeliveryAt = functionBody.indexOf("no active delivery exists");
    expect(missingDeliveryAt).toBeLessThan(functionBody.indexOf("public.create_delivery_booking("));
  });

  it("5. an active Export fails inside create_delivery_booking and is not bypassed", () => {
    expect(functionBody).toContain("public.create_delivery_booking(");
    expect(functionBody).toContain("perform public.lock_trailer_for_job_reservation");
    expect(functionBody).not.toContain("create_export_allocation");
    expect(functionBody).not.toContain("assert_trailer_available_for_new_export_allocation");
    expect(migration072).toContain("This trailer already has an active export allocation.");
    expect(migration070).toContain("lower(trim(coalesce(v_trailer.load_status, ''))) is distinct from 'empty'");
    expect(migration070).toContain("booking.status not in ('collected', 'cancelled')");
    expect(migration075).toContain("export_allocations_reservation_guard");
  });

  it("6-8. scheduled delivery keeps Compound presence and on_delivery stays on the existing lifecycle", () => {
    expect(functionBody).toContain("p_status => 'scheduled'");
    expect(functionBody).not.toContain("advance_delivery_booking_lifecycle");
    expect(functionBody).not.toContain("compound_position = null");
    expect(migration065).toContain("p_target_status in ('on_delivery', 'delivered', 'waiting_collection')");
    expect(migration065).toContain("compound_position = null");
    expect(migration065).toContain("when 'on_delivery' then 'On Delivery'");
    expect(migration072).toContain("idx_delivery_bookings_one_active_per_trailer");
  });
});

describe("Full Load client routing", () => {
  it("12. normal reception still uses confirm_vessel_trailer_arrival", () => {
    expect(normalReception).toContain('rpc("confirm_vessel_trailer_arrival"');
    expect(normalReception).toContain('p_destination: destination === "hold" ? "awaiting_position" : destination');
    expect(normalReception).toContain("p_explicit_load_status: input.loadStatus");
    expect(normalReception).not.toContain("confirm_vessel_trailer_full_load_for_customer");
  });

  it("13. Full Load uses the new RPC and does not mark the trailer On Delivery during sync", () => {
    expect(fullLoadReception).toContain('rpc("confirm_vessel_trailer_full_load_for_customer"');
    expect(fullLoadReception.indexOf("arrival_record_id")).toBeLessThan(
      fullLoadReception.indexOf("prepareVesselReceptionWrite"),
    );
    expect(fullLoadReception).not.toContain("confirm_vessel_trailer_arrival");
    expect(fullLoadReception).toContain("syncAfterVesselReception");
    expect(receptionHook).not.toContain("activeDeliveryStatus");
    expect(receptionHook).not.toContain("on_delivery");
    expect(receptionModal).toContain("Full Load for Customer");
    expect(receptionModal).toContain("Waiting Compound");
    expect(receptionModal).toContain("Local Trailer");
  });

  it("14. bulk reception still calls the normal function only", () => {
    expect(bulkReception).toContain("await confirmVesselTrailerReception");
    expect(bulkReception).not.toContain("confirmVesselTrailerFullLoadForCustomer");
    expect(bulkReception).not.toContain("confirm_vessel_trailer_full_load_for_customer");
    expect(bulkModal).not.toContain("Full Load for Customer");
    expect(bulkModal).toContain("Waiting Compound");
  });

  it("9-11. Full Load requires a customer, forces Loaded, and rejects Local", () => {
    expect(getFullLoadReceptionBlock(baseForm())).toBeNull();
    expect(getFullLoadReceptionBlock({ ...baseForm(), fullLoadForCustomer: true })).toBe(
      "Customer is required for Full Load for Customer.",
    );
    expect(getFullLoadReceptionBlock({
      ...baseForm(),
      fullLoadForCustomer: true,
      customer: "  ",
      destination: "compound",
      loadStatus: "Loaded",
    })).toBe("Customer is required for Full Load for Customer.");
    expect(getFullLoadReceptionBlock({
      ...baseForm(),
      fullLoadForCustomer: true,
      customer: "Island Fuels",
      destination: "local",
      loadStatus: "Loaded",
    })).toBe("Full Load for Customer cannot be received as a Local Trailer.");
    expect(getFullLoadReceptionBlock({
      ...baseForm(),
      fullLoadForCustomer: true,
      customer: "Island Fuels",
      destination: "compound",
      loadStatus: "Empty",
    })).toBe("Full Load for Customer must be received Loaded.");
    expect(getFullLoadReceptionBlock({
      ...baseForm(),
      fullLoadForCustomer: true,
      customer: "Island Fuels",
      destination: "hold",
      loadStatus: "Loaded",
    })).toBeNull();

    const enabled = reduceReceptionFormState(baseForm(), "fullLoadForCustomer", true);
    expect(enabled.fullLoadForCustomer).toBe(true);
    expect(enabled.loadStatus).toBe("Loaded");
    expect(enabled.destination).toBe("compound");
    expect(reduceReceptionFormState(enabled, "loadStatus", "Empty").loadStatus).toBe("Loaded");
    expect(reduceReceptionFormState(enabled, "destination", "local").destination).toBe("compound");
    expect(reduceReceptionFormState(enabled, "fullLoadForCustomer", false).loadStatus).toBe("Loaded");
    expect(reduceReceptionFormState({ ...baseForm(), destination: "compound", loadStatus: "" }, "loadStatus", "Empty").loadStatus).toBe("Empty");
  });
});
