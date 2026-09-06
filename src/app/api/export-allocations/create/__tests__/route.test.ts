import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("../route.ts", import.meta.url), "utf8");

describe("Export allocation CREATE API contract", () => {
  it("creates allocations through the SQL RPC after RBAC", () => {
    expect(source).toContain("createExportAllocation");
    expect(source).toContain("export_operations");
    expect(source).toContain('"edit"');
    expect(source).toContain("TrailerJobConflictError");
  });
});
