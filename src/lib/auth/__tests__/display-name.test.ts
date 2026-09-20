import { describe, expect, it } from "vitest";
import { resolveTrailerHubDisplayName } from "@/lib/auth/display-name";

describe("resolveTrailerHubDisplayName", () => {
  it("prefers app_user_roles display_name over metadata and email", () => {
    expect(
      resolveTrailerHubDisplayName({
        displayName: "Diogo Ferreira",
        metadataFullName: "Metadata Name",
        metadataName: "Short Name",
        email: "diogo@example.com",
      }),
    ).toBe("Diogo Ferreira");
  });

  it("falls back to email for a legacy user without display_name", () => {
    expect(
      resolveTrailerHubDisplayName({
        displayName: "  ",
        metadataFullName: null,
        metadataName: null,
        email: "legacy@example.com",
      }),
    ).toBe("legacy@example.com");
  });

  it("uses Ferryspeed User when no identity fields exist", () => {
    expect(resolveTrailerHubDisplayName({})).toBe("Ferryspeed User");
  });
});
