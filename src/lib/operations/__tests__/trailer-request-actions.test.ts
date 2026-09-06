import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/database.types";
import {
  allocateTrailerRequestLine,
  cancelTrailerRequestLine,
  createTrailerRequestLines,
  unassignTrailerRequestLine,
} from "@/lib/operations/trailer-request-actions";

const payload = {
  customer: "STATES",
  weekCommencing: "2026-08-24",
  collectionDate: "2026-08-24",
  collectionAddress: "North Quay",
  loadType: "General",
  requestedTrailerType: "Dry",
  priority: "normal" as const,
  quantity: 5,
};

const createdLine = {
  id: "line-1",
  customer: "STATES",
  week_commencing: "2026-08-24",
  collection_date: "2026-08-24",
  collection_address: "North Quay",
  load_type: "General",
  requested_trailer_type: "Dry",
  priority: "normal",
  booking_reference: null,
  expected_return_at: null,
  notes: null,
  status: "outstanding",
  export_allocation_id: null,
  created_by: "Operator",
  created_at: "2026-08-24T08:00:00.000Z",
  updated_at: "2026-08-24T08:00:00.000Z",
};

describe("Trailer Request RPC wrappers", () => {
  it("creates N lines through create_trailer_request_lines and never writes Export rows from the client", async () => {
    const rpc = vi.fn(async () => ({
      data: Array.from({ length: 5 }, (_, index) => ({ ...createdLine, id: `line-${index + 1}` })),
      error: null,
    }));
    const from = vi.fn();
    const supabase = { rpc, from } as unknown as SupabaseClient<Database>;

    const lines = await createTrailerRequestLines({
      supabase,
      payload,
      createdBy: "Operator",
    });

    expect(lines).toHaveLength(5);
    expect(rpc).toHaveBeenCalledWith("create_trailer_request_lines", expect.objectContaining({
      p_customer: "STATES",
      p_quantity: 5,
      p_priority: "normal",
    }));
    expect(from).not.toHaveBeenCalled();
  });

  it("converts an outstanding line through allocate_trailer_request_line", async () => {
    const rpc = vi.fn(async () => ({
      data: [{
        request_line_id: "line-1",
        export_allocation_id: "alloc-1",
        trailer_id: "trailer-1",
        trailer_number: "PFC33",
        request_status: "allocated",
      }],
      error: null,
    }));
    const from = vi.fn();
    const supabase = { rpc, from } as unknown as SupabaseClient<Database>;

    const result = await allocateTrailerRequestLine({
      supabase,
      requestLineId: "line-1",
      trailerId: "trailer-1",
      performedBy: "Operator",
    });

    expect(result).toEqual({
      requestLineId: "line-1",
      exportAllocationId: "alloc-1",
      trailerId: "trailer-1",
      trailerNumber: "PFC33",
      requestStatus: "allocated",
    });
    expect(rpc).toHaveBeenCalledWith("allocate_trailer_request_line", {
      p_request_line_id: "line-1",
      p_trailer_id: "trailer-1",
      p_performed_by: "Operator",
    });
    expect(from).not.toHaveBeenCalled();
  });

  it("does not write compound_position from the allocate wrapper", async () => {
    const actionsSource = readFileSync(new URL("../trailer-request-actions.ts", import.meta.url), "utf8");
    expect(actionsSource).toContain("allocate_trailer_request_line");
    expect(actionsSource).not.toContain("compound_position");
    expect(actionsSource).not.toContain("from(\"trailers\")");
  });

  it("leaves request outstanding when allocation RPC fails and does not insert an orphan Export", async () => {
    const rpc = vi.fn(async () => ({
      data: null,
      error: { message: "This trailer is no longer available for allocation." },
    }));
    const from = vi.fn();
    const supabase = { rpc, from } as unknown as SupabaseClient<Database>;

    await expect(allocateTrailerRequestLine({
      supabase,
      requestLineId: "line-1",
      trailerId: "trailer-1",
      performedBy: "Operator",
    })).rejects.toThrow("This trailer is no longer available for allocation.");
    expect(from).not.toHaveBeenCalled();
  });

  it("unassigns and cancels through RPCs only", async () => {
    const rpc = vi.fn(async (name: string) => {
      if (name === "unassign_trailer_request_line") {
        return {
          data: [{ request_line_id: "line-1", request_status: "outstanding", cancelled_allocation_id: "alloc-1" }],
          error: null,
        };
      }
      return {
        data: [{ request_line_id: "line-1", request_status: "cancelled" }],
        error: null,
      };
    });
    const from = vi.fn();
    const supabase = { rpc, from } as unknown as SupabaseClient<Database>;

    await expect(unassignTrailerRequestLine({
      supabase,
      requestLineId: "line-1",
      performedBy: "Operator",
    })).resolves.toMatchObject({ requestStatus: "outstanding" });
    await expect(cancelTrailerRequestLine({
      supabase,
      requestLineId: "line-1",
      performedBy: "Operator",
    })).resolves.toMatchObject({ requestStatus: "cancelled" });
    expect(from).not.toHaveBeenCalled();
  });
});
