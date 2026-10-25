import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  resolveInspectionPhotoPreviewUrl,
  VESSEL_INSPECTION_PHOTO_SIGNED_URL_TTL_SECONDS,
} from "@/lib/vessel-inspection-photos";

const inspectionPage = readFileSync(
  resolve(process.cwd(), "src/app/dashboard/vessel-operations/[id]/boat-check/[vesselTrailerId]/page.tsx"),
  "utf8",
).replace(/\r\n/g, "\n");
const savedPhotoBlock = inspectionPage.slice(inspectionPage.indexOf(">Saved Photos</p>"), inspectionPage.indexOf("photos.map((photo) => (") + "photos.map((photo) => (".length);
const savedPhotoCard = inspectionPage.slice(inspectionPage.indexOf('role="button"'), inspectionPage.indexOf(">New Photos</p>"));
const newPhotosGate = inspectionPage.lastIndexOf("{isReviewMode ? null : (", inspectionPage.indexOf(">New Photos</p>"));
const newPhotoBlock = inspectionPage.slice(newPhotosGate, inspectionPage.indexOf("Save Inspection"));

describe("private inspection photo preview urls", () => {
  it("returns the signed URL from createSignedUrl", async () => {
    const createSignedUrl = vi.fn(async () => ({ data: { signedUrl: "https://signed.example/photo" } }));

    await expect(resolveInspectionPhotoPreviewUrl({ createSignedUrl }, "vessel-inspections/op/vt/photo.jpg")).resolves.toBe(
      "https://signed.example/photo",
    );
    expect(createSignedUrl).toHaveBeenCalledWith("vessel-inspections/op/vt/photo.jpg", VESSEL_INSPECTION_PHOTO_SIGNED_URL_TTL_SECONDS);
  });

  it("does not use getPublicUrl when signing fails", async () => {
    const createSignedUrl = vi.fn(async () => ({ data: { signedUrl: null } }));
    const getPublicUrl = vi.fn(() => ({ data: { publicUrl: "https://public.example/photo" } }));
    const signer = { createSignedUrl, getPublicUrl };

    await expect(resolveInspectionPhotoPreviewUrl(signer, "vessel-inspections/op/vt/photo.jpg")).resolves.toBeNull();
    expect(createSignedUrl).toHaveBeenCalledOnce();
    expect(getPublicUrl).not.toHaveBeenCalled();
  });

  it("returns null when signing throws so the photo can show as unavailable", async () => {
    const createSignedUrl = vi.fn(async () => {
      throw new Error("sign failed");
    });

    await expect(resolveInspectionPhotoPreviewUrl({ createSignedUrl }, "vessel-inspections/op/vt/photo.jpg")).resolves.toBeNull();
  });
});

describe("saved inspection photo display", () => {
  it("renders saved photos with a native image and the signed preview URL", () => {
    expect(savedPhotoCard).toContain("<img");
    expect(savedPhotoCard).toContain("src={photo.previewUrl}");
    expect(savedPhotoCard).toContain("Photo unavailable");
    expect(savedPhotoCard).not.toContain("<Image");
    expect(inspectionPage).not.toContain("getPublicUrl");
    expect(inspectionPage).toContain("resolveInspectionPhotoPreviewUrl(supabase.storage.from(INSPECTION_PHOTO_BUCKET), storagePath)");
    expect(inspectionPage).toContain('<img src={selectedPreview.url}');
  });

  it("shows the same saved photos in normal mode and review mode", () => {
    expect(savedPhotoBlock).toContain("photos.map((photo) => (");
    expect(savedPhotoBlock).not.toContain("isReviewMode");
    expect(inspectionPage).toContain(">Saved Photos</p>");
  });

  it("lets review mode open a saved photo without using a disabled form button", () => {
    expect(savedPhotoCard).toContain('role="button"');
    expect(savedPhotoCard).toContain("data-saved-inspection-photo");
    expect(savedPhotoCard).toContain('setSelectedPreview({ url: photo.previewUrl, title: photo.file_name ?? "Photo" })');
    expect(savedPhotoCard).not.toContain("<button");
  });

  it("keeps review mode from uploading, removing, saving, or starting an inspection", () => {
    expect(inspectionPage).toContain("if (isReviewMode || !files || files.length === 0)");
    expect(inspectionPage).toContain("if (canStartInspectionNow && !trailerRow.inspection_started_at && !isReviewMode)");
    expect(inspectionPage).toContain("const handleUploadSelectedPhotos = useCallback(async () => {\n    if (isReviewMode) {\n      return;\n    }");
    expect(inspectionPage).toContain("const handleSaveInspection = useCallback(async () => {\n    if (isReviewMode) {\n      return;\n    }");
    expect(newPhotoBlock.startsWith("{isReviewMode ? null : (")).toBe(true);
    expect(newPhotoBlock).toContain("Remove");
    expect(inspectionPage).not.toContain(".remove(");
  });

  it("keeps normal inspection mutation controls", () => {
    expect(inspectionPage).toContain("Take Photo");
    expect(inspectionPage).toContain("Upload Photo");
    expect(inspectionPage).toContain("Save Inspection");
    expect(inspectionPage).toContain("Saving uploads them before the inspection is completed.");
    const saveStart = inspectionPage.indexOf("const handleSaveInspection = useCallback");
    const saveSlice = inspectionPage.slice(saveStart, inspectionPage.indexOf("const requestDamageEmailApi"));
    const photoUpload = saveSlice.indexOf("await uploadSelectedPhotos");
    expect(photoUpload).toBeGreaterThan(saveSlice.indexOf('damageChoice === "yes" && selectedPhotos.length > 0'));
    expect(photoUpload).toBeLessThan(saveSlice.indexOf("inspection_completed_at: nowIso"));
    expect(saveSlice.indexOf("inspection_completed_at: nowIso")).toBeLessThan(saveSlice.indexOf("await requestAutomaticDamageReport"));
    expect(inspectionPage).toContain("DamageEmailSendControls");
    expect(inspectionPage).toContain("persistVesselInspectionDamage");
    expect(inspectionPage).toContain("inspection_started_at: nowIso");
    expect(inspectionPage).toContain('.from("vessel_inspection_temperatures")');
    expect(inspectionPage).toContain(".delete()");
  });
});
