const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

export const INSURANCE_DAMAGE_REPORT_BUCKET = "insurance-damage-reports";
export const INSURANCE_PDF_MAX_BYTES = 8 * 1024 * 1024;
export const INSURANCE_PDF_TOO_LARGE_MESSAGE =
  "This insurance PDF is larger than the 8 MB email limit. Remove some photographs, save the pending report, and sign again. The inspection and the original photographs were not changed.";

export const insurancePdfExceedsEmailLimit = (byteLength: number) => byteLength > INSURANCE_PDF_MAX_BYTES;

export const createInsuranceReportReference = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const chunk = (start: number, length: number) => Array.from(bytes.slice(start, start + length), (value) => ALPHABET[value % ALPHABET.length]).join("");
  return `IDR-${chunk(0, 8)}-${chunk(8, 4)}`;
};

export const insuranceReportUploadReusesStoredReference = (storedReference: string | null | undefined) =>
  Boolean(storedReference?.trim());

export const insuranceReportStoragePrefix = (vesselOperationId: string, vesselTrailerId: string, reportReference: string) =>
  `insurance-reports/${vesselOperationId}/${vesselTrailerId}/${reportReference}/`;

export const decodePngDataUrl = (value: string) => {
  const match = value.trim().match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
  if (!match?.[1] || match[1].length > 700_000) {
    return null;
  }

  const binary = atob(match[1]);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  return bytes.byteLength > 32 ? bytes : null;
};
