import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  convertTrailerToLocal,
  correctTrailerLoadStatus,
  normalizePhysicalLoadStatus,
  oppositePhysicalLoadStatus,
  TrailerOperationalCorrectionError,
} from "@/lib/operations/trailer-operational-corrections";

const rpcMock = vi.fn();

const supabase = {
  rpc: rpcMock,
} as never;

describe("trailer operational correction wrappers", () => {
  beforeEach(() => {
    rpcMock.mockReset();
  });

  it("normalizes Empty/Loaded and the opposite physical state", () => {
    expect(normalizePhysicalLoadStatus("empty")).toBe("Empty");
    expect(normalizePhysicalLoadStatus("LOADED")).toBe("Loaded");
    expect(oppositePhysicalLoadStatus("Empty")).toBe("Loaded");
    expect(oppositePhysicalLoadStatus("Loaded")).toBe("Empty");
  });

  it("A: Empty → Loaded", async () => {
    rpcMock.mockResolvedValue({
      data: [{
        trailer_id: "t1",
        trailer_number: "PFC123",
        previous_load_status: "Empty",
        new_load_status: "Loaded",
        already_applied: false,
        occurred_at: "2026-08-29T08:00:00.000Z",
      }],
      error: null,
    });

    const result = await correctTrailerLoadStatus(supabase, {
      trailerId: "t1",
      expectedCurrent: "Empty",
      newLoadStatus: "Loaded",
      performedBy: "Supervisor",
    });

    expect(rpcMock).toHaveBeenCalledWith("correct_trailer_load_status", {
      p_trailer_id: "t1",
      p_expected_current: "Empty",
      p_new_load_status: "Loaded",
      p_reason: null,
      p_performed_by: "Supervisor",
    });
    expect(result.new_load_status).toBe("Loaded");
    expect(result.already_applied).toBe(false);
  });

  it("B: Loaded → Empty", async () => {
    rpcMock.mockResolvedValue({
      data: [{
        trailer_id: "t1",
        trailer_number: "PFC123",
        previous_load_status: "Loaded",
        new_load_status: "Empty",
        already_applied: false,
        occurred_at: "2026-08-29T08:00:00.000Z",
      }],
      error: null,
    });

    const result = await correctTrailerLoadStatus(supabase, {
      trailerId: "t1",
      expectedCurrent: "Loaded",
      newLoadStatus: "Empty",
    });
    expect(result.new_load_status).toBe("Empty");
  });

  it("C: already target state is idempotent", async () => {
    rpcMock.mockResolvedValue({
      data: [{
        trailer_id: "t1",
        trailer_number: "PFC123",
        previous_load_status: "Empty",
        new_load_status: "Empty",
        already_applied: true,
        occurred_at: "2026-08-29T08:00:00.000Z",
      }],
      error: null,
    });

    const result = await correctTrailerLoadStatus(supabase, {
      trailerId: "t1",
      expectedCurrent: "Empty",
      newLoadStatus: "Empty",
    });
    expect(result.already_applied).toBe(true);
  });

  it.each([
    ["D", "Departed trailers cannot have load status corrected."],
    ["E-G", "Load status is currently controlled by Export."],
    ["H-J", "Load status is currently controlled by Delivery."],
    ["N", "Complete the active Stock Check before correcting load status."],
    ["S", "Trailer correction permission denied."],
  ])("%s surfaces the RPC blocker", async (_label, message) => {
    rpcMock.mockResolvedValue({ data: null, error: { message } });
    await expect(
      correctTrailerLoadStatus(supabase, {
        trailerId: "t1",
        expectedCurrent: "Empty",
        newLoadStatus: "Loaded",
      }),
    ).rejects.toBeInstanceOf(TrailerOperationalCorrectionError);
    await expect(
      correctTrailerLoadStatus(supabase, {
        trailerId: "t1",
        expectedCurrent: "Empty",
        newLoadStatus: "Loaded",
      }),
    ).rejects.toThrow(message);
  });

  it("converts Fleet Compound trailer to Local", async () => {
    rpcMock.mockResolvedValue({
      data: [{
        trailer_id: "t1",
        trailer_number: "PFC123",
        previous_is_local: false,
        new_is_local: true,
        previous_compound_position: "P20",
        new_compound_position: null,
        previous_operational_status: "In Compound",
        new_operational_status: "Local Trailer",
        waiting_list_cancelled: false,
        already_applied: false,
        occurred_at: "2026-08-29T08:00:00.000Z",
      }],
      error: null,
    });

    const result = await convertTrailerToLocal(supabase, { trailerId: "t1", performedBy: "Supervisor" });
    expect(rpcMock).toHaveBeenCalledWith("convert_trailer_to_local", {
      p_trailer_id: "t1",
      p_reason: null,
      p_performed_by: "Supervisor",
    });
    expect(result.new_is_local).toBe(true);
    expect(result.new_compound_position).toBeNull();
    expect(result.new_operational_status).toBe("Local Trailer");
  });

  it("M: already Local is idempotent", async () => {
    rpcMock.mockResolvedValue({
      data: [{
        trailer_id: "t1",
        trailer_number: "PFC123",
        previous_is_local: true,
        new_is_local: true,
        previous_compound_position: null,
        new_compound_position: null,
        previous_operational_status: "Local Trailer",
        new_operational_status: "Local Trailer",
        waiting_list_cancelled: false,
        already_applied: true,
        occurred_at: "2026-08-29T08:00:00.000Z",
      }],
      error: null,
    });

    const result = await convertTrailerToLocal(supabase, { trailerId: "t1" });
    expect(result.already_applied).toBe(true);
  });

  it.each([
    ["F", "This trailer has an active Export and cannot be converted to Local."],
    ["G", "This trailer has an active Delivery and cannot be converted to Local."],
    ["H", "This trailer has an active Trailer Request and cannot be converted to Local."],
    ["I", "This trailer is still expected on a Vessel operation and cannot be converted to Local."],
    ["J", "Complete the active Stock Check before converting this trailer to Local."],
    ["Q", "Trailer correction permission denied."],
  ])("%s surfaces conversion blocker", async (_label, message) => {
    rpcMock.mockResolvedValue({ data: null, error: { message } });
    await expect(convertTrailerToLocal(supabase, { trailerId: "t1" })).rejects.toThrow(message);
  });
});
