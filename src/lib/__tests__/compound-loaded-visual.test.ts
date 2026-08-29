import { describe, expect, it } from "vitest";
import {
  COMPOUND_LOADED_BADGE_LABEL,
  getCompoundSafetyCriticalLabel,
  hasCompoundSafetyCriticalVisualState,
  isTrailerLoadStatusEmpty,
  isTrailerLoadStatusLoaded,
  resolveCompoundOccupiedVisualPriority,
  shouldApplyCompoundLoadedHighlight,
} from "@/lib/compound-loaded-visual";
import { isTrailerEligibleForCompoundViews } from "@/lib/export-allocation";

describe("Compound Loaded visual semantics", () => {
  it("treats only normalized load_status Loaded as Loaded", () => {
    expect(isTrailerLoadStatusLoaded("Loaded")).toBe(true);
    expect(isTrailerLoadStatusLoaded("LOADED")).toBe(true);
    expect(isTrailerLoadStatusLoaded(" loaded ")).toBe(true);
    expect(isTrailerLoadStatusLoaded("Empty")).toBe(false);
    expect(isTrailerLoadStatusLoaded("empty")).toBe(false);
    expect(isTrailerLoadStatusLoaded(null)).toBe(false);
    expect(isTrailerLoadStatusLoaded("STATES")).toBe(false);
    expect(isTrailerLoadStatusLoaded("allocated")).toBe(false);
    expect(isTrailerLoadStatusEmpty("Empty")).toBe(true);
    expect(COMPOUND_LOADED_BADGE_LABEL).toBe("LOADED");
  });

  it("applies Loaded highlight for a normal occupied Loaded trailer", () => {
    expect(
      shouldApplyCompoundLoadedHighlight({
        loadStatus: "Loaded",
        operationalStatus: "In Compound",
        readiness: null,
        bookingStatus: null,
      }),
    ).toBe(true);
    expect(resolveCompoundOccupiedVisualPriority({ loadStatus: "Loaded" })).toBe("loaded");
  });

  it("does not apply Loaded highlight to Empty trailers", () => {
    expect(
      shouldApplyCompoundLoadedHighlight({
        loadStatus: "Empty",
        operationalStatus: "In Compound",
        readiness: "ready",
        bookingStatus: null,
      }),
    ).toBe(false);
    expect(resolveCompoundOccupiedVisualPriority({ loadStatus: "Empty" })).toBe("normal");
  });

  it("keeps safety-critical visual state above Loaded highlight", () => {
    expect(getCompoundSafetyCriticalLabel("Maintenance")).toBe("Maintenance");
    expect(getCompoundSafetyCriticalLabel("Damaged")).toBe("Damage");
    expect(
      hasCompoundSafetyCriticalVisualState({
        loadStatus: "Loaded",
        operationalStatus: "Maintenance",
      }),
    ).toBe(true);
    expect(
      shouldApplyCompoundLoadedHighlight({
        loadStatus: "Loaded",
        operationalStatus: "Maintenance",
      }),
    ).toBe(false);
    expect(
      resolveCompoundOccupiedVisualPriority({
        loadStatus: "Loaded",
        operationalStatus: "Maintenance",
      }),
    ).toBe("critical");
    expect(
      resolveCompoundOccupiedVisualPriority({
        loadStatus: "Loaded",
        readiness: "action_required",
      }),
    ).toBe("critical");
  });

  it("keeps existing operational delivery/prep colours above Loaded highlight", () => {
    expect(
      resolveCompoundOccupiedVisualPriority({
        loadStatus: "Loaded",
        bookingStatus: "on_delivery",
      }),
    ).toBe("operational");
    expect(
      resolveCompoundOccupiedVisualPriority({
        loadStatus: "Loaded",
        bookingStatus: "waiting_collection",
      }),
    ).toBe("operational");
    expect(
      resolveCompoundOccupiedVisualPriority({
        loadStatus: "Loaded",
        readiness: "needs_preparation",
      }),
    ).toBe("operational");
    expect(
      shouldApplyCompoundLoadedHighlight({
        loadStatus: "Loaded",
        bookingStatus: "on_delivery",
      }),
    ).toBe(false);
  });

  it("does not change canonical Compound presence filtering", () => {
    const present = {
      id: "fs-1",
      compound_position: "P01",
      departure_date: null,
      is_local: false,
    };

    expect(isTrailerEligibleForCompoundViews(present, "allocated")).toBe(true);
    expect(isTrailerEligibleForCompoundViews(present, "delivered_empty")).toBe(false);
    expect(isTrailerEligibleForCompoundViews(present, null, "delivered")).toBe(false);
    expect(isTrailerEligibleForCompoundViews(present, null, "on_delivery")).toBe(false);
    expect(isTrailerLoadStatusLoaded("Loaded")).toBe(true);
    expect(
      isTrailerEligibleForCompoundViews(
        { ...present, load_status: "Loaded" },
        null,
        "delivered",
      ),
    ).toBe(false);
  });
});
