import { describe, expect, it } from "vitest";
import { normalizeVesselOperationalNotes, saveVesselOperationNotes } from "@/lib/vessel-operational-notes";

describe("vessel operational notes save helper", () => {
  it("normalizes blank notes to null and keeps typed notes", () => {
    expect(normalizeVesselOperationalNotes("")).toBeNull();
    expect(normalizeVesselOperationalNotes("   ")).toBeNull();
    expect(normalizeVesselOperationalNotes("PRO817 off - stevedore says not working")).toBe(
      "PRO817 off - stevedore says not working",
    );
  });

  it("updates only vessel_operations.notes for the operation id", async () => {
    const calls: Array<{ table: string; payload: Record<string, unknown>; id: string }> = [];
    const supabase = {
      from(table: string) {
        return {
          update(payload: Record<string, unknown>) {
            return {
              eq(_column: string, id: string) {
                calls.push({ table, payload, id });
                return { error: null };
              },
            };
          },
        };
      },
    };

    const saved = await saveVesselOperationNotes(supabase as never, "op-1", "  1st trailer 04:25  ");

    expect(saved).toBe("1st trailer 04:25");
    expect(calls).toEqual([
      {
        table: "vessel_operations",
        payload: {
          notes: "1st trailer 04:25",
          updated_at: expect.any(String),
        },
        id: "op-1",
      },
    ]);
  });

  it("clears notes back to null", async () => {
    const calls: Array<Record<string, unknown>> = [];
    const supabase = {
      from() {
        return {
          update(payload: Record<string, unknown>) {
            calls.push(payload);
            return {
              eq() {
                return { error: null };
              },
            };
          },
        };
      },
    };

    expect(await saveVesselOperationNotes(supabase as never, "op-1", "")).toBeNull();
    expect(calls[0]).toMatchObject({ notes: null });
  });
});
