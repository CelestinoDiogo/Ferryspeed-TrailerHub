"use client";

import { useCallback, useEffect, useState } from "react";
import { InsuranceDamageForm } from "@/components/vessel/insurance-damage-form";
import { InsuranceReportCompletion } from "@/components/vessel/insurance-report-completion";
import {
  loadInsuranceDamageReport,
  savePendingInsuranceDamageReport,
  type InsuranceDamageMarkDraft,
  type InsuranceDamagePhotoOption,
  type InsuranceDamageReportStatus,
} from "@/lib/operations/insurance-damage-report";
import { supabase } from "@/lib/supabase";

type InsuranceDamageFormLoaderProps = {
  vesselTrailerId: string;
  vesselOperationId: string;
  trailerNumber: string;
  photos?: InsuranceDamagePhotoOption[];
  refreshKey?: number;
  disabled?: boolean;
  onStatusChange?: (status: InsuranceDamageReportStatus | null) => void;
};

export function InsuranceDamageFormLoader({
  vesselTrailerId,
  vesselOperationId,
  trailerNumber,
  photos = [],
  refreshKey = 0,
  disabled = false,
  onStatusChange,
}: InsuranceDamageFormLoaderProps) {
  const [marks, setMarks] = useState<InsuranceDamageMarkDraft[]>([]);
  const [incidentNumber, setIncidentNumber] = useState("");
  const [quayResponsible, setQuayResponsible] = useState("");
  const [savedDetailsKey, setSavedDetailsKey] = useState("\u0000");
  const [storedPhotos, setStoredPhotos] = useState<InsuranceDamagePhotoOption[]>(photos);
  const [status, setStatus] = useState<InsuranceDamageReportStatus | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadVersion, setLoadVersion] = useState(0);
  const [savedMarkKey, setSavedMarkKey] = useState("[]");

  const publishStatus = useCallback((next: InsuranceDamageReportStatus | null) => {
    setStatus(next);
    onStatusChange?.(next);
  }, [onStatusChange]);
  const suppliedPhotoKey = photos.map((photo) => `${photo.id}:${photo.fileName ?? ""}:${photo.category ?? ""}`).join("|");

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      const [loaded, photoResult] = await Promise.all([
        loadInsuranceDamageReport(supabase, vesselTrailerId),
        supabase
          .from("vessel_inspection_photos")
          .select("id, file_name, category")
          .eq("vessel_trailer_id", vesselTrailerId),
      ]);
      if (cancelled) {
        return;
      }

      if (!photoResult.error && photoResult.data) {
        const merged = new Map<string, InsuranceDamagePhotoOption>();
        for (const photo of photoResult.data) {
          merged.set(photo.id, { id: photo.id, fileName: photo.file_name, category: photo.category });
        }
        for (const photo of photos) {
          merged.set(photo.id, photo);
        }
        setStoredPhotos([...merged.values()]);
      } else {
        setStoredPhotos(photos);
      }

      if (loaded.error) {
        setError(loaded.error);
        return;
      }

      setMarks(loaded.marks);
      setSavedMarkKey(JSON.stringify(loaded.marks));
      const loadedIncident = loaded.report?.incidentNumber ?? "";
      const loadedQuay = loaded.report?.quayResponsible ?? "";
      setIncidentNumber(loadedIncident);
      setQuayResponsible(loadedQuay);
      setSavedDetailsKey(`${loadedIncident}\u0000${loadedQuay}`);
      publishStatus(loaded.report?.status ?? null);
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [loadVersion, publishStatus, refreshKey, suppliedPhotoKey, vesselTrailerId]);

  const handleSave = async () => {
    if (status === "signed" || disabled || saving) {
      return;
    }

    setSaving(true);
    setMessage(null);
    setError(null);

    const { data: sessionData } = await supabase.auth.getSession();
    const operator = sessionData.session?.user.email?.trim() || sessionData.session?.user.id || "";
    if (!operator) {
      setSaving(false);
      setError("Sign in again before saving the insurance damage form.");
      return;
    }

    let saved: { reportId: string | null; error: string | null };
    try {
      saved = await savePendingInsuranceDamageReport(supabase, {
        vesselTrailerId,
        vesselOperationId,
        operator,
        marks,
        allowedPhotoIds: storedPhotos.map((photo) => photo.id),
        incidentNumber,
        quayResponsible,
      });
    } catch (saveError) {
      setSaving(false);
      setError(saveError instanceof Error ? saveError.message : "The insurance damage form could not be saved.");
      return;
    }

    setSaving(false);
    if (saved.error) {
      setError(saved.error);
      return;
    }

    setSavedMarkKey(JSON.stringify(marks));
    setSavedDetailsKey(`${incidentNumber}\u0000${quayResponsible}`);
    publishStatus(saved.reportId ? "pending_signature" : null);
    setMessage(saved.reportId
      ? `Insurance damage form saved for ${trailerNumber}. Continue the vessel discharge when you are ready.`
      : "Pending insurance damage form removed. The inspection record was not changed.");
  };

  const markKey = JSON.stringify(marks);
  const detailsKey = `${incidentNumber}\u0000${quayResponsible}`;
  const unsavedMarks = status === "pending_signature" && (markKey !== savedMarkKey || detailsKey !== savedDetailsKey);

  return (
    <>
      <InsuranceDamageForm
        marks={marks}
        photos={storedPhotos}
        status={status}
        incidentNumber={incidentNumber}
        quayResponsible={quayResponsible}
        disabled={disabled}
        saving={saving}
        message={message}
        error={error}
        onChange={(next) => {
          setMarks(next);
          setMessage(null);
        }}
        onDetailsChange={(details) => {
          setIncidentNumber(details.incidentNumber);
          setQuayResponsible(details.quayResponsible);
          setMessage(null);
        }}
        onSave={() => {
          void handleSave();
        }}
      />
      {status === "pending_signature" || status === "signed" ? (
        <InsuranceReportCompletion
          vesselOperationId={vesselOperationId}
          vesselTrailerId={vesselTrailerId}
          trailerNumber={trailerNumber}
          incidentNumber={incidentNumber}
          quayResponsible={quayResponsible}
          status={status}
          canSign={status === "pending_signature" && marks.length > 0 && !disabled && !saving && !unsavedMarks}
          blockedReason={unsavedMarks ? "Save the insurance form before signing." : null}
          onSigned={() => setLoadVersion((value) => value + 1)}
        />
      ) : null}
    </>
  );
}
