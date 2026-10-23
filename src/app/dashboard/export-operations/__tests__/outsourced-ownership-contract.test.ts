import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(path.resolve(process.cwd(), "src/app/dashboard/export-operations/new/page.tsx"), "utf8");
const createRoute = readFileSync(path.resolve(process.cwd(), "src/app/api/export-allocations/create/route.ts"), "utf8");
const createHelper = readFileSync(path.resolve(process.cwd(), "src/lib/operations/create-export-allocation.ts"), "utf8");

describe("outsourced Export ownership contract", () => {
  it("captures and persists an optional external owner without inventing one", () => {
    expect(source).toContain("External Company / Supplier");
    expect(source).toContain('fetch("/api/export-allocations/create"');
    expect(source).toContain('externalCompany: formState.source === "outsourced" ? formState.externalCompany.trim() || null : null');
    expect(createRoute).toContain("externalCompany: z.string().optional().nullable()");
    expect(createHelper).toContain('trailer_source: "outsourced"');
    expect(createHelper).toContain("external_company: input.externalCompany?.trim() || null");
  });

  it("includes ownership evidence in Export creation history", () => {
    expect(createHelper.match(/trailer_source: input\.request\.source === "outsourced" \? "outsourced" : null/g)).toHaveLength(1);
    expect(
      createHelper.match(/input\.request\.source === "outsourced" \? input\.request\.externalCompany\?\.trim\(\) \|\| null : null/g),
    ).toHaveLength(1);
  });

  it("blocks trailers that already have an active delivery booking", () => {
    expect(source).toContain("isTrailerAvailableForNewExportAllocation");
    expect(source).toContain(".from(\"delivery_bookings\")");
    expect(source).toContain("DELIVERY_BOOKING_RELEASE_STATUS_QUERY");
  });
});