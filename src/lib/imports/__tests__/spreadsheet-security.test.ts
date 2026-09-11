import { describe, expect, it } from "vitest";
import { SpreadsheetImportValidationError, validateSpreadsheetUpload } from "@/lib/imports/spreadsheet-security";
import { buildVesselPresentationWorkbook } from "@/lib/imports/__tests__/spreadsheet-fixtures";

const xlsxBytes = buildVesselPresentationWorkbook();

const validate = (input: Partial<Parameters<typeof validateSpreadsheetUpload>[0]> = {}) =>
  validateSpreadsheetUpload({
    fileName: "list.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    byteLength: xlsxBytes.byteLength,
    bytes: xlsxBytes,
    ...input,
  });

describe("spreadsheet upload security", () => {
  it("accepts a canonical xlsx workbook with a valid extension", () => {
    expect(() => validate()).not.toThrow();
  });

  it("accepts empty, octet-stream, zip and Excel MIME values for genuine xlsx files", () => {
    expect(() => validate({ mimeType: "" })).not.toThrow();
    expect(() => validate({ mimeType: "application/octet-stream" })).not.toThrow();
    expect(() => validate({ mimeType: "application/zip" })).not.toThrow();
    expect(() => validate({ mimeType: "application/vnd.ms-excel" })).not.toThrow();
    expect(() => validate({ mimeType: "application/x-zip-compressed" })).not.toThrow();
  });

  it("accepts an uppercase .XLSX filename", () => {
    expect(() => validate({ fileName: "LIST.XLSX" })).not.toThrow();
  });

  it("rejects non-xlsx extensions even when MIME looks like Excel", () => {
    expect(() => validate({
      fileName: "list.xls",
      mimeType: "application/vnd.ms-excel",
    })).toThrow(SpreadsheetImportValidationError);
  });

  it("rejects files that are too large", () => {
    expect(() => validate({
      byteLength: 9 * 1024 * 1024,
    })).toThrow(/8 MB or smaller/);
  });

  it("rejects renamed OLE files that do not start with ZIP magic bytes", () => {
    expect(() => validate({
      byteLength: 8,
      bytes: new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
    })).toThrow(/not a valid Excel workbook/);
  });
});
