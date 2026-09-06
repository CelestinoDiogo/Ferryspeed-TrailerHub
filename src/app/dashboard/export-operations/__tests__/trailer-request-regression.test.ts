import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const newExportSource = readFileSync(
  path.resolve(process.cwd(), "src/app/dashboard/export-operations/new/page.tsx"),
  "utf8",
);
const persistSource = readFileSync(
  path.resolve(process.cwd(), "src/lib/imports/export-allocation-import-persist.ts"),
  "utf8",
);
const importSource = readFileSync(
  path.resolve(process.cwd(), "src/lib/imports/export-allocation-import.ts"),
  "utf8",
);
const assignSource = readFileSync(
  path.resolve(process.cwd(), "src/lib/operations/assign-export-allocation-trailer.ts"),
  "utf8",
);

describe("Existing Export Operations remain independent of Trailer Request", () => {
  it("keeps manual New Export creating allocations through the server CREATE path", () => {
    expect(newExportSource).toContain("/api/export-allocations/create");
    expect(newExportSource).not.toContain("insert(insertPayload)");
    expect(newExportSource).not.toContain("trailer_request_lines");
    expect(newExportSource).not.toContain("allocate_trailer_request_line");
  });

  it("keeps Excel blank Trailer No. rows as unassigned Export allocations", () => {
    expect(persistSource).toContain("trailerId: null");
    expect(persistSource).toContain("trailerNumber: null");
    expect(persistSource).not.toContain("trailer_request");
    expect(importSource).not.toContain("trailer_request");
    expect(importSource).toContain("trailerId: null");
  });

  it("keeps assign-later on unassigned Export allocations", () => {
    expect(assignSource).toContain("assignExportAllocationTrailer");
    expect(assignSource).toContain('rpc("assign_export_allocation_trailer"');
    expect(assignSource).not.toContain("trailer_request_lines");
  });
});
