"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { selectBoatReportTrailers } from "@/lib/reports/boat-report-trailers";
import { buildDeterministicVesselOperationAiReportDraft } from "@/lib/reports/vessel-operation-ai-report-shared";
import {
  AI_GENERATE_UNAVAILABLE_WARNING,
  resolveFailedGenerateAiReportClientState,
} from "@/lib/reports/vessel-operation-ai-report-generate-fallback";
import { loadVesselOperationSummaryAndPrintReportData } from "@/lib/reports/report-data";
import { getTrailerOwnershipBadgeLabel } from "@/lib/trailer-ownership";
import { formatVesselDateTime } from "@/lib/vessel-operations";
import type {
  VesselOperationalReportData,
  VesselOperationComparisonItem,
  VesselOperationAiReportDraft,
  VesselOperationAiReportHistoryItem,
  VesselOperationReportLibraryItem,
  VesselOperationAiReportResponse,
} from "@/lib/reports/types";
import { VesselOperationAiReportPreviewModal } from "@/components/reports/vessel-operation-ai-report-preview-modal";

type SummaryFilter = "all" | "arrived" | "inspected" | "damage" | "temperature_alert" | "not_discharged" | "cancelled" | "no_show";
type ReportLibraryStatusFilter = "all" | "draft" | "final" | "sent";
type ReportLoadErrorKind = "auth" | "not_found" | "data" | "unknown";
type AiReportErrorKind = "signed_out" | "not_found" | "invalid_request" | "configuration" | "database" | "provider" | "unknown";
const AI_SESSION_RETRY_DELAY_MS = 250;

type ReportComparisonDelta = {
  baseline: {
    expectedTrailers: number;
    arrivedTrailers: number;
    inspectedTrailers: number;
    pendingInspections: number;
    damagedTrailers: number;
    temperatureAlertTrailers: number;
  };
  current: {
    expectedTrailers: number;
    arrivedTrailers: number;
    inspectedTrailers: number;
    pendingInspections: number;
    damagedTrailers: number;
    temperatureAlertTrailers: number;
  };
  delta: {
    expectedTrailers: number;
    arrivedTrailers: number;
    inspectedTrailers: number;
    pendingInspections: number;
    damagedTrailers: number;
    temperatureAlertTrailers: number;
  };
};

class AiReportRequestError extends Error {
  status: number;
  kind: AiReportErrorKind;

  constructor(message: string, status: number, kind: AiReportErrorKind) {
    super(message);
    this.name = "AiReportRequestError";
    this.status = status;
    this.kind = kind;
  }
}

const FILTER_OPTIONS: Array<{ value: SummaryFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "arrived", label: "Arrived" },
  { value: "inspected", label: "Inspected" },
  { value: "damage", label: "Damage" },
  { value: "temperature_alert", label: "Temperature Alert" },
  { value: "not_discharged", label: "Not Discharged" },
  { value: "cancelled", label: "Cancelled" },
  { value: "no_show", label: "No Show" },
];

const formatStatusLabel = (value?: string | null) => {
  if (!value) {
    return "-";
  }

  return value
    .replace(/_/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
};

const formatTemperatureValue = (value: number | null, unit: string) => {
  return value === null ? "-" : `${value} ${unit}`;
};

const getOwnershipBadgeClassName = (ownershipType: VesselOperationalReportData["trailers"][number]["ownershipType"]) => {
  if (ownershipType === "outsourcing") {
    return "rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800";
  }

  if (ownershipType === "company") {
    return "rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800";
  }

  return "rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700";
};

const getInspectionStatusLabel = (trailer: VesselOperationalReportData["trailers"][number]) => {
  if (trailer.arrivalStatusRaw === "arrived" && trailer.inspectionStatus !== "inspected") {
    return "Inspection Pending";
  }

  return formatStatusLabel(trailer.inspectionStatus);
};

const classifyReportLoadError = (error: unknown): { kind: ReportLoadErrorKind; userMessage: string } => {
  const details = error instanceof Error ? error.message : "Unknown error.";
  const message = details.toLowerCase();

  const isAuthError =
    message.includes("auth") ||
    message.includes("jwt") ||
    message.includes("not authenticated") ||
    message.includes("session") ||
    message.includes("permission denied") ||
    message.includes("rls");

  if (isAuthError) {
    return {
      kind: "auth",
      userMessage: "Authentication is required to load this report.",
    };
  }

  if (message.includes("not found") || message.includes("no rows")) {
    return {
      kind: "not_found",
      userMessage: "Vessel operation not found.",
    };
  }

  if (message.includes("unable to load report") || message.includes("unable to load")) {
    return {
      kind: "data",
      userMessage: "Unable to load Vessel Operation Report.",
    };
  }

  return {
    kind: "unknown",
    userMessage: "Unable to load Vessel Operation Report.",
  };
};

const classifyAiReportError = (error: unknown): { kind: AiReportErrorKind; message: string } => {
  if (error instanceof AiReportRequestError) {
    return { kind: error.kind, message: error.message };
  }

  const message = error instanceof Error ? error.message : "Unable to complete AI report request.";
  const lower = message.toLowerCase();

  if (lower.includes("authentication is required")) {
    return { kind: "signed_out", message: "Authentication is required." };
  }

  if (lower.includes("not found")) {
    return { kind: "not_found", message: "Report not found." };
  }

  if (lower.includes("invalid request") || lower.includes("invalid vessel operation id") || lower.includes("invalid request payload")) {
    return { kind: "invalid_request", message: "Invalid request." };
  }

  if (lower.includes("email delivery is not configured yet")) {
    return { kind: "configuration", message: "Email delivery is not configured yet." };
  }

  if (lower.includes("openai_api_key") || lower.includes("missing openai") || lower.includes("not configured")) {
    return { kind: "configuration", message: "AI report service is not configured." };
  }

  if (lower.includes("openai api error") || lower.includes("ai generation failed") || lower.includes("provider")) {
    return { kind: "provider", message: "AI report generation is temporarily unavailable." };
  }

  if (lower.includes("could not be sent") || lower.includes("unable to send")) {
    return { kind: "provider", message: "The report could not be sent. Please try again." };
  }

  if (
    lower.includes("permission denied") ||
    lower.includes("rls") ||
    lower.includes("relation") ||
    lower.includes("column") ||
    lower.includes("database") ||
    lower.includes("unable to load ai report draft history") ||
    lower.includes("unable to save ai report draft") ||
    lower.includes("unable to update ai report draft")
  ) {
    return { kind: "database", message: "Unable to access report data right now." };
  }

  return { kind: "unknown", message: "Unable to complete AI report request." };
};

export default function VesselSummaryPage() {
  const params = useParams();
  const operationId = typeof params?.id === "string" ? params.id : "";

  const [reportData, setReportData] = useState<VesselOperationalReportData | null>(null);
  const [aiReportDraft, setAiReportDraft] = useState<VesselOperationAiReportDraft | null>(null);
  const [draftHistory, setDraftHistory] = useState<VesselOperationAiReportHistoryItem[]>([]);
  const [activeFilter, setActiveFilter] = useState<SummaryFilter>("all");
  const [isLoading, setIsLoading] = useState(true);
  const [isAiReportLoading, setIsAiReportLoading] = useState(false);
  const [isAiReportGenerating, setIsAiReportGenerating] = useState(false);
  const [isAiReportSaving, setIsAiReportSaving] = useState(false);
  const [isAiReportFinalizing, setIsAiReportFinalizing] = useState(false);
  const [isAiReportSending, setIsAiReportSending] = useState(false);
  const [isAiReportPreviewOpen, setIsAiReportPreviewOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadErrorKind, setLoadErrorKind] = useState<ReportLoadErrorKind | null>(null);
  const [reportNotice, setReportNotice] = useState<string | null>(null);
  const [emailProviderConfigured, setEmailProviderConfigured] = useState(false);
  const [lastSavedDraftSignature, setLastSavedDraftSignature] = useState<string | null>(null);
  const [reportLibrary, setReportLibrary] = useState<VesselOperationReportLibraryItem[]>([]);
  const [comparisonLibrary, setComparisonLibrary] = useState<VesselOperationComparisonItem[]>([]);
  const [comparisonDelta, setComparisonDelta] = useState<ReportComparisonDelta | null>(null);
  const [selectedHistoricalReportId, setSelectedHistoricalReportId] = useState<string | null>(null);
  const [reportLibrarySearch, setReportLibrarySearch] = useState("");
  const [reportLibraryStatus, setReportLibraryStatus] = useState<ReportLibraryStatusFilter>("all");
  const [isReportLibraryLoading, setIsReportLibraryLoading] = useState(false);
  const [isComparisonLoading, setIsComparisonLoading] = useState(false);

  const getDraftSignature = useCallback((draft: VesselOperationAiReportDraft | null) => {
    if (!draft) {
      return null;
    }

    return JSON.stringify({
      subject: draft.subject,
      recipients: draft.recipients,
      cc: draft.cc,
      bcc: draft.bcc,
      body: draft.body,
      generatedContent: draft.generatedContent,
      editedContent: draft.editedContent,
      status: draft.status,
    });
  }, []);

  const hasUnsavedAiEdits = Boolean(aiReportDraft && lastSavedDraftSignature && getDraftSignature(aiReportDraft) !== lastSavedDraftSignature);

  const loadReport = useCallback(async () => {
    if (!operationId) {
      setError("Invalid vessel operation reference.");
      setLoadErrorKind("data");
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);
    setLoadErrorKind(null);

    try {
      const report = await loadVesselOperationSummaryAndPrintReportData(supabase, operationId);
      setReportData(report);
    } catch (loadErr) {
      console.error("Unable to load vessel summary report:", loadErr);
      const classified = classifyReportLoadError(loadErr);
      setError(classified.userMessage);
      setLoadErrorKind(classified.kind);
    } finally {
      setIsLoading(false);
    }
  }, [operationId]);

  const requestAiReport = useCallback(async (
    input: {
      method: "GET" | "POST";
      body?: string;
      fallbackError: string;
    },
  ) => {
    const getAccessToken = async () => {
      const { data, error } = await supabase.auth.getSession();
      if (error) {
        throw new Error(error.message);
      }

      if (data.session?.access_token) {
        return data.session.access_token;
      }

      await new Promise((resolve) => window.setTimeout(resolve, AI_SESSION_RETRY_DELAY_MS));

      const retryResult = await supabase.auth.getSession();
      if (retryResult.error) {
        throw new Error(retryResult.error.message);
      }

      if (!retryResult.data.session?.access_token) {
        throw new AiReportRequestError("You are signed out of AI report services. Refresh the page or sign in again.", 401, "signed_out");
      }

      return retryResult.data.session.access_token;
    };

    const accessToken = await getAccessToken();

    const response = await fetch(`/api/vessel-operations/${operationId}/ai-report`, {
      method: input.method,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      ...(input.body ? { body: input.body } : {}),
    });

    const payload = (await response.json()) as VesselOperationAiReportResponse & { error?: string };
    if (!response.ok) {
      const message = payload.error || input.fallbackError;
      let kind: AiReportErrorKind = "unknown";

      if (response.status === 401) {
        kind = "signed_out";
      } else if (response.status === 404) {
        kind = "not_found";
      } else if (response.status === 400) {
        kind = "invalid_request";
      } else {
        const classified = classifyAiReportError(message);
        kind = classified.kind;
      }

      throw new AiReportRequestError(message, response.status, kind);
    }

    return payload;
  }, [operationId]);

  const getAccessTokenForReports = useCallback(async () => {
    const { data, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) {
      throw new Error(sessionError.message);
    }

    if (data.session?.access_token) {
      return data.session.access_token;
    }

    await new Promise((resolve) => window.setTimeout(resolve, AI_SESSION_RETRY_DELAY_MS));
    const retry = await supabase.auth.getSession();
    if (retry.error) {
      throw new Error(retry.error.message);
    }

    if (!retry.data.session?.access_token) {
      throw new Error("Authentication is required to load historical reports.");
    }

    return retry.data.session.access_token;
  }, []);

  const loadReportLibrary = useCallback(async () => {
    if (!operationId || !reportData || reportData.operation.status !== "completed") {
      setReportLibrary([]);
      setComparisonLibrary([]);
      setSelectedHistoricalReportId(null);
      setComparisonDelta(null);
      return;
    }

    setIsReportLibraryLoading(true);
    try {
      const accessToken = await getAccessTokenForReports();
      const query = new URLSearchParams();
      query.set("status", reportLibraryStatus);
      if (reportLibrarySearch.trim()) {
        query.set("search", reportLibrarySearch.trim());
      }
      query.set("comparisonLimit", "8");

      const response = await fetch(`/api/vessel-operations/${operationId}/reports?${query.toString()}`, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });

      const payload = (await response.json()) as {
        reportLibrary?: VesselOperationReportLibraryItem[];
        comparisonLibrary?: VesselOperationComparisonItem[];
        error?: string;
      };

      if (!response.ok) {
        throw new Error(payload.error ?? "Unable to load historical report library.");
      }

      setReportLibrary(payload.reportLibrary ?? []);
      setComparisonLibrary(payload.comparisonLibrary ?? []);
    } catch (libraryError) {
      console.error("Unable to load report library:", libraryError);
      setReportLibrary([]);
      setComparisonLibrary([]);
    } finally {
      setIsReportLibraryLoading(false);
    }
  }, [getAccessTokenForReports, operationId, reportData, reportLibrarySearch, reportLibraryStatus]);

  const loadHistoricalComparison = useCallback(async (reportId: string) => {
    if (!operationId) {
      return;
    }

    setIsComparisonLoading(true);
    try {
      const accessToken = await getAccessTokenForReports();
      const response = await fetch(`/api/vessel-operations/${operationId}/reports/${reportId}`, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });

      const payload = (await response.json()) as {
        comparison?: ReportComparisonDelta;
        error?: string;
      };

      if (!response.ok || !payload.comparison) {
        throw new Error(payload.error ?? "Unable to compare historical report.");
      }

      setSelectedHistoricalReportId(reportId);
      setComparisonDelta(payload.comparison);
    } catch (comparisonError) {
      console.error("Unable to load historical comparison:", comparisonError);
      setComparisonDelta(null);
    } finally {
      setIsComparisonLoading(false);
    }
  }, [getAccessTokenForReports, operationId]);

  const handleAiReportError = useCallback((error: unknown, fallbackMessage: string) => {
    const classified = classifyAiReportError(error);

    setReportNotice(classified.kind === "unknown" ? fallbackMessage : classified.message || fallbackMessage);
  }, []);

  const loadAiReportDraft = useCallback(async () => {
    if (!operationId || !reportData || reportData.operation.status !== "completed") {
      setAiReportDraft(null);
      setDraftHistory([]);
      setLastSavedDraftSignature(null);
      return;
    }

    setIsAiReportLoading(true);
    setReportNotice(null);
    try {
      const payload = await requestAiReport({ method: "GET", fallbackError: "Unable to load AI report draft." });

      const draft = payload.reportDraft ?? buildDeterministicVesselOperationAiReportDraft(reportData);
      setAiReportDraft(draft);
      setDraftHistory(payload.draftHistory ?? []);
      setEmailProviderConfigured(Boolean(payload.emailProviderConfigured));
      setLastSavedDraftSignature(getDraftSignature(draft));
      if (payload.message) {
        setReportNotice("Draft loaded.");
      }
    } catch (loadErr) {
      console.error("Unable to load AI report draft:", loadErr);
      const fallbackDraft = buildDeterministicVesselOperationAiReportDraft(reportData);
      setAiReportDraft(fallbackDraft);
      setDraftHistory([]);
      setLastSavedDraftSignature(getDraftSignature(fallbackDraft));
      handleAiReportError(loadErr, "Unable to load saved draft history.");
    } finally {
      setIsAiReportLoading(false);
    }
  }, [getDraftSignature, handleAiReportError, reportData, requestAiReport]);

  useEffect(() => {
    void loadAiReportDraft();
  }, [loadAiReportDraft]);

  useEffect(() => {
    void loadReportLibrary();
  }, [loadReportLibrary]);

  useEffect(() => {
    if (selectedHistoricalReportId) {
      const stillExists = reportLibrary.some((item) => item.reportId === selectedHistoricalReportId);
      if (!stillExists) {
        setSelectedHistoricalReportId(null);
        setComparisonDelta(null);
      }
      return;
    }

    if (reportLibrary.length > 0) {
      void loadHistoricalComparison(reportLibrary[0].reportId);
    }
  }, [loadHistoricalComparison, reportLibrary, selectedHistoricalReportId]);

  const generateAiReport = useCallback(async () => {
    if (!operationId || !reportData || reportData.operation.status !== "completed") {
      return;
    }

    setIsAiReportGenerating(true);
    setReportNotice(null);

    if (hasUnsavedAiEdits) {
      const confirmDiscard = window.confirm("You have unsaved edits. Regenerate and discard them?");
      if (!confirmDiscard) {
        setIsAiReportGenerating(false);
        return;
      }
    }

    try {
      const payload = await requestAiReport({
        method: "POST",
        body: JSON.stringify({ action: "generate" }),
        fallbackError: "Unable to generate AI report.",
      });

      if (!payload.reportDraft) {
        throw new AiReportRequestError("Unable to generate AI report.", 500, "provider");
      }

      setAiReportDraft(payload.reportDraft);
      setDraftHistory(payload.draftHistory ?? []);
      setEmailProviderConfigured(Boolean(payload.emailProviderConfigured));
      setLastSavedDraftSignature(getDraftSignature(payload.reportDraft));
      setIsAiReportPreviewOpen(true);
      setReportNotice(
        payload.usedFallback
          ? payload.warning || payload.message || AI_GENERATE_UNAVAILABLE_WARNING
          : payload.warning || payload.message || "AI report generated successfully.",
      );
    } catch (generateErr) {
      console.error("Unable to generate AI report:", generateErr);
      const fallback = resolveFailedGenerateAiReportClientState(reportData);
      setAiReportDraft(fallback.reportDraft);
      setDraftHistory(fallback.draftHistory);
      setLastSavedDraftSignature(getDraftSignature(fallback.reportDraft));
      setIsAiReportPreviewOpen(true);
      setReportNotice(fallback.notice);
    } finally {
      setIsAiReportGenerating(false);
    }
  }, [getDraftSignature, hasUnsavedAiEdits, operationId, reportData, requestAiReport]);

  const saveAiReportDraft = useCallback(async () => {
    if (!operationId || !aiReportDraft) {
      return;
    }

    setIsAiReportSaving(true);
    setReportNotice(null);

    try {
      const payload = await requestAiReport({
        method: "POST",
        body: JSON.stringify({
          action: "save_draft",
          draft: {
            reportId: aiReportDraft.reportId,
            subject: aiReportDraft.subject,
            recipients: aiReportDraft.recipients,
            cc: aiReportDraft.cc,
            bcc: aiReportDraft.bcc,
            generatedContent: aiReportDraft.generatedContent,
            editedContent: aiReportDraft.editedContent || aiReportDraft.body,
            body: aiReportDraft.body,
            generationMode: aiReportDraft.generationMode,
            usedFallback: aiReportDraft.usedFallback,
            aiModel: aiReportDraft.aiModel,
            generatedAt: aiReportDraft.generatedAt,
            status: aiReportDraft.status,
          },
        }),
        fallbackError: "Unable to save report draft.",
      });

      if (!payload.reportDraft) {
        throw new AiReportRequestError("Unable to save report draft.", 500, "database");
      }

      setAiReportDraft(payload.reportDraft);
      setDraftHistory(payload.draftHistory ?? []);
      setEmailProviderConfigured(Boolean(payload.emailProviderConfigured));
      setLastSavedDraftSignature(getDraftSignature(payload.reportDraft));
      setReportNotice("Draft saved successfully.");
    } catch (saveErr) {
      console.error("Unable to save AI report draft:", saveErr);
      handleAiReportError(saveErr, "Unable to save AI report draft.");
    } finally {
      setIsAiReportSaving(false);
    }
  }, [getDraftSignature, aiReportDraft, handleAiReportError, operationId, requestAiReport]);

  const finalizeAiReport = useCallback(async () => {
    if (!operationId || !aiReportDraft) {
      return;
    }

    setIsAiReportFinalizing(true);
    setReportNotice(null);

    try {
      const payload = await requestAiReport({
        method: "POST",
        body: JSON.stringify({
          action: "finalize",
          draft: {
            reportId: aiReportDraft.reportId,
            subject: aiReportDraft.subject,
            recipients: aiReportDraft.recipients,
            cc: aiReportDraft.cc,
            bcc: aiReportDraft.bcc,
            generatedContent: aiReportDraft.generatedContent,
            editedContent: aiReportDraft.editedContent || aiReportDraft.body,
            body: aiReportDraft.body,
            generationMode: aiReportDraft.generationMode,
            usedFallback: aiReportDraft.usedFallback,
            aiModel: aiReportDraft.aiModel,
            generatedAt: aiReportDraft.generatedAt,
            status: aiReportDraft.status,
          },
        }),
        fallbackError: "Unable to finalize report.",
      });

      if (!payload.reportDraft) {
        throw new AiReportRequestError("Unable to finalize report.", 500, "database");
      }

      setAiReportDraft(payload.reportDraft);
      setDraftHistory(payload.draftHistory ?? []);
      setEmailProviderConfigured(Boolean(payload.emailProviderConfigured));
      setLastSavedDraftSignature(getDraftSignature(payload.reportDraft));
      setReportNotice("Report finalized successfully.");
    } catch (finalizeErr) {
      console.error("Unable to finalize AI report:", finalizeErr);
      handleAiReportError(finalizeErr, "Unable to finalize AI report.");
    } finally {
      setIsAiReportFinalizing(false);
    }
  }, [getDraftSignature, aiReportDraft, handleAiReportError, operationId, requestAiReport]);

  const sendAiReport = useCallback(async () => {
    if (!operationId || !aiReportDraft) {
      return;
    }

    const normalizedSubject = aiReportDraft.subject.trim();
    const normalizedBody = aiReportDraft.body.trim();
    const normalizedRecipients = aiReportDraft.recipients.map((value) => value.trim()).filter(Boolean);

    if (!normalizedRecipients.length) {
      setReportNotice("Add at least one valid recipient before sending this report.");
      return;
    }

    if (!normalizedSubject) {
      setReportNotice("Subject cannot be empty.");
      return;
    }

    if (!normalizedBody) {
      setReportNotice("Report body cannot be empty.");
      return;
    }

    if (aiReportDraft.status === "draft") {
      const confirmDraftSend = window.confirm("This report is still a draft. Send it anyway?");
      if (!confirmDraftSend) {
        return;
      }
    }

    setIsAiReportSending(true);
    setReportNotice(null);

    try {
      const { data, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) {
        throw new AiReportRequestError(sessionError.message, 401, "signed_out");
      }

      const accessToken = data.session?.access_token;
      if (!accessToken) {
        throw new AiReportRequestError("You are signed out of AI report services. Refresh the page or sign in again.", 401, "signed_out");
      }

      let reportId = aiReportDraft.reportId;
      if (!reportId) {
        const draftPayload = await requestAiReport({
          method: "POST",
          body: JSON.stringify({
            action: "save_draft",
            draft: {
              reportId: aiReportDraft.reportId,
              subject: aiReportDraft.subject,
              recipients: aiReportDraft.recipients,
              cc: aiReportDraft.cc,
              bcc: aiReportDraft.bcc,
              generatedContent: aiReportDraft.generatedContent,
              editedContent: aiReportDraft.editedContent || aiReportDraft.body,
              body: aiReportDraft.body,
              generationMode: aiReportDraft.generationMode,
              usedFallback: aiReportDraft.usedFallback,
              aiModel: aiReportDraft.aiModel,
              generatedAt: aiReportDraft.generatedAt,
              status: aiReportDraft.status,
            },
          }),
          fallbackError: "Unable to save report draft.",
        });

        if (!draftPayload.reportDraft?.reportId) {
          throw new AiReportRequestError("Unable to save report draft.", 500, "database");
        }

        reportId = draftPayload.reportDraft.reportId;
        setAiReportDraft(draftPayload.reportDraft);
        setDraftHistory(draftPayload.draftHistory ?? []);
      }

      const response = await fetch(`/api/vessel-operations/${operationId}/ai-report/send`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          reportId,
          sendDraft: aiReportDraft.status === "draft",
          recipients: aiReportDraft.recipients,
          cc: aiReportDraft.cc,
          bcc: aiReportDraft.bcc,
          subject: aiReportDraft.subject,
          body: aiReportDraft.body,
        }),
      });

      const payload = (await response.json()) as VesselOperationAiReportResponse & { error?: string };
      if (!response.ok) {
        throw new AiReportRequestError(payload.error || "The report could not be sent. Please try again.", response.status, response.status === 401 ? "signed_out" : "unknown");
      }

      if (!payload.reportDraft) {
        throw new AiReportRequestError("The report could not be sent. Please try again.", 500, "database");
      }

      setAiReportDraft(payload.reportDraft);
      setDraftHistory(payload.draftHistory ?? []);
      setEmailProviderConfigured(Boolean(payload.emailProviderConfigured));
      setLastSavedDraftSignature(getDraftSignature(payload.reportDraft));
      setReportNotice("Report sent successfully.");
    } catch (sendErr) {
      console.error("Unable to send AI report:", sendErr);
      handleAiReportError(sendErr, "The report could not be sent. Please try again.");
    } finally {
      setIsAiReportSending(false);
    }
  }, [getDraftSignature, aiReportDraft, handleAiReportError, operationId, requestAiReport]);

  const splitEmailList = useCallback((value: string) => {
    return value
      .split(/[\n,;]+/)
      .map((entry) => entry.trim())
      .filter(Boolean);
  }, []);

  const handleCopyAiReport = useCallback(async () => {
    if (!aiReportDraft) {
      return;
    }

    await navigator.clipboard.writeText(`${aiReportDraft.subject}\n\n${aiReportDraft.body}`);
    setReportNotice("Report copied to clipboard.");
  }, [aiReportDraft]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const filteredTrailers = useMemo(() => {
    if (!reportData) {
      return [];
    }

    return selectBoatReportTrailers(reportData.trailers).filter((trailer) => {
      switch (activeFilter) {
        case "arrived":
          return trailer.arrivalStatusRaw === "arrived";
        case "inspected":
          return trailer.inspectionStatus === "inspected";
        case "damage":
          return trailer.hasDamage;
        case "temperature_alert":
          return trailer.hasTemperatureAlert;
        case "not_discharged":
          return trailer.arrivalStatusRaw === "not_discharged";
        case "cancelled":
          return trailer.arrivalStatusRaw === "cancelled";
        case "no_show":
          return trailer.arrivalStatusRaw === "no_show";
        case "all":
        default:
          return true;
      }
    });
  }, [activeFilter, reportData]);

  if (isLoading) {
    return (
      <main className="min-h-screen bg-slate-100 px-4 py-6 text-slate-900 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-7xl rounded-3xl border border-slate-200 bg-white p-6 text-sm text-slate-500 shadow-sm">
          Loading vessel report...
        </div>
      </main>
    );
  }

  if (!reportData) {
    const title =
      loadErrorKind === "auth"
        ? "Authentication Required"
        : loadErrorKind === "not_found"
          ? "Vessel Operation Not Found"
          : "Unable to load Vessel Operation Report.";

    return (
      <main className="min-h-screen bg-slate-100 px-4 py-6 text-slate-900 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-7xl rounded-3xl border border-rose-200 bg-rose-50 p-6 shadow-sm">
          <p className="text-sm font-semibold uppercase tracking-[0.25em] text-rose-700">Ferryspeed TrailerHub</p>
          <h1 className="mt-3 text-2xl font-semibold text-slate-950">{title}</h1>
          <p className="mt-3 text-sm text-rose-700">{error ?? "Unable to load Vessel Operation Report."}</p>
        </div>
      </main>
    );
  }

  const { operation, statistics } = reportData;
  const completed = operation.status === "completed";
  const operationHasNoTrailers = reportData.trailers.length === 0;
  const boatReportTrailerCount = selectBoatReportTrailers(reportData.trailers).length;
  const hasNoRelevantTrailers = !operationHasNoTrailers && boatReportTrailerCount === 0;
  const operationHeaderRows = [
    { label: "Vessel Name", value: operation.vesselName?.trim() || null },
    { label: "Voyage / Sailing Ref", value: operation.voyageReference?.trim() || null },
    { label: "Origin Port", value: operation.port?.trim() || null },
    { label: "Berth", value: operation.berth?.trim() || null },
    { label: "Expected Arrival", value: operation.expectedArrivalAt ? formatVesselDateTime(operation.expectedArrivalAt) : null },
    { label: "Actual Arrival", value: operation.actualArrivalAt ? formatVesselDateTime(operation.actualArrivalAt) : null },
    { label: "Operation Status", value: formatStatusLabel(operation.status) },
    {
      label: "List Confirmed",
      value: operation.listConfirmedAt ? `${formatVesselDateTime(operation.listConfirmedAt)}${operation.listConfirmedBy ? ` by ${operation.listConfirmedBy}` : ""}` : null,
    },
    { label: "Completion Status", value: completed ? `Completed at ${formatVesselDateTime(operation.operationCompletedAt)}` : "Operation not completed" },
  ].filter((item) => item.value);

  return (
    <main className="min-h-screen bg-slate-100 px-4 py-6 text-slate-900 sm:px-6 lg:px-8">
      <div className="mx-auto flex max-w-7xl flex-col gap-6">
        <header className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.3em] text-cyan-700">Ferryspeed TrailerHub</p>
              <h1 className="mt-2 text-3xl font-semibold text-slate-950">Vessel Operation Summary</h1>
              <p className="mt-2 text-sm text-slate-600">Read-only operation report with inspection, damage, temperature, and photo detail.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link href={`/dashboard/vessel-operations/${operation.id}`} className="rounded-2xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-50">Back to Operation</Link>
              <Link href={`/dashboard/vessel-operations/${operation.id}/print`} className="rounded-2xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800">Print Report</Link>
              {completed ? (
                <button
                  type="button"
                  onClick={() => void generateAiReport()}
                  disabled={isAiReportGenerating || isAiReportLoading}
                  className="rounded-2xl bg-cyan-700 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-600 disabled:opacity-60"
                >
                  {isAiReportGenerating ? "Generating AI Report..." : "Generate AI Report"}
                </button>
              ) : null}
              {completed ? (
                <button
                  type="button"
                  onClick={() => setIsAiReportPreviewOpen(true)}
                  disabled={!aiReportDraft || isAiReportGenerating || isAiReportLoading}
                  className="rounded-2xl border border-cyan-300 bg-cyan-50 px-4 py-2 text-sm font-semibold text-cyan-900 hover:bg-cyan-100 disabled:opacity-60"
                >
                  Preview Report
                </button>
              ) : null}
            </div>
          </div>
        </header>

        {completed ? <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">Operation Completed</div> : null}
        {completed && isAiReportLoading ? <div className="rounded-2xl border border-cyan-200 bg-cyan-50 px-4 py-3 text-sm text-cyan-800">Loading AI draft history...</div> : null}
        {reportNotice ? <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">{reportNotice}</div> : null}

        {completed ? (
          <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-sm font-semibold uppercase tracking-[0.25em] text-cyan-700">Draft Save History</p>
            {draftHistory.length === 0 ? (
              <p className="mt-3 text-sm text-slate-600">No saved drafts yet. Generate or edit a report and save draft to create history.</p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="min-w-full text-left text-sm text-slate-700">
                  <thead className="text-xs uppercase tracking-[0.18em] text-slate-500">
                    <tr>
                      <th className="py-2 pr-4">Generated</th>
                      <th className="py-2 pr-4">Generated By</th>
                      <th className="py-2 pr-4">Subject</th>
                      <th className="py-2 pr-4">Mode</th>
                      <th className="py-2 pr-4">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {draftHistory.map((item) => (
                      <tr key={item.reportId} className="border-t border-slate-200">
                        <td className="py-2 pr-4">{new Date(item.generatedAt).toLocaleString()}</td>
                        <td className="py-2 pr-4">{item.generatedBy ?? "-"}</td>
                        <td className="py-2 pr-4">{item.subject}</td>
                        <td className="py-2 pr-4">{item.generationMode === "ai" ? "AI" : "Template"}</td>
                        <td className="py-2 pr-4">{item.status === "final" ? "Final" : item.status === "sent" ? "Sent" : "Draft"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        ) : null}

        {completed ? (
          <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <p className="text-sm font-semibold uppercase tracking-[0.25em] text-cyan-700">Historical Report Intelligence</p>
                <p className="mt-2 text-sm text-slate-600">Search saved reports and compare historical baselines with current live operation figures.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  value={reportLibrarySearch}
                  onChange={(event) => setReportLibrarySearch(event.target.value)}
                  placeholder="Search by subject, vessel, user"
                  className="rounded-2xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
                {(["all", "draft", "final", "sent"] as const).map((status) => (
                  <button
                    key={status}
                    type="button"
                    onClick={() => setReportLibraryStatus(status)}
                    className={`rounded-full px-3 py-2 text-xs font-semibold uppercase tracking-[0.15em] ${reportLibraryStatus === status ? "bg-slate-900 text-white" : "border border-slate-300 bg-white text-slate-700"}`}
                  >
                    {status}
                  </button>
                ))}
              </div>
            </div>

            {isReportLibraryLoading ? <p className="mt-3 text-sm text-slate-600">Loading historical report library...</p> : null}

            <div className="mt-4 grid gap-4 xl:grid-cols-[1.1fr_0.9fr]">
              <div className="overflow-x-auto rounded-2xl border border-slate-200">
                <table className="min-w-full text-left text-sm text-slate-700">
                  <thead className="bg-slate-50 text-xs uppercase tracking-[0.15em] text-slate-500">
                    <tr>
                      <th className="px-3 py-2">Generated</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">Mode</th>
                      <th className="px-3 py-2">Subject</th>
                      <th className="px-3 py-2">Compare</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reportLibrary.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-3 py-4 text-sm text-slate-500">No historical reports match the current filter.</td>
                      </tr>
                    ) : (
                      reportLibrary.map((item) => (
                        <tr key={item.reportId} className="border-t border-slate-200">
                          <td className="px-3 py-2">{new Date(item.generatedAt).toLocaleString()}</td>
                          <td className="px-3 py-2">{item.reportStatus}</td>
                          <td className="px-3 py-2">{item.generationMode === "ai" ? "AI" : "Template"}</td>
                          <td className="px-3 py-2">{item.subject}</td>
                          <td className="px-3 py-2">
                            <button
                              type="button"
                              onClick={() => void loadHistoricalComparison(item.reportId)}
                              disabled={isComparisonLoading}
                              className={`rounded-xl px-3 py-1 text-xs font-semibold ${selectedHistoricalReportId === item.reportId ? "bg-cyan-700 text-white" : "border border-cyan-300 bg-cyan-50 text-cyan-900"}`}
                            >
                              {selectedHistoricalReportId === item.reportId ? "Selected" : "Compare"}
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <p className="text-sm font-semibold text-slate-900">Historical Delta vs Live Data</p>
                {isComparisonLoading ? <p className="mt-3 text-sm text-slate-600">Loading comparison...</p> : null}
                {!isComparisonLoading && !comparisonDelta ? <p className="mt-3 text-sm text-slate-600">Select a saved report to calculate metric deltas.</p> : null}
                {comparisonDelta ? (
                  <div className="mt-3 grid gap-2 text-sm text-slate-700">
                    <p>Arrived trailers delta: <span className="font-semibold text-slate-950">{comparisonDelta.delta.arrivedTrailers >= 0 ? `+${comparisonDelta.delta.arrivedTrailers}` : comparisonDelta.delta.arrivedTrailers}</span></p>
                    <p>Inspected trailers delta: <span className="font-semibold text-slate-950">{comparisonDelta.delta.inspectedTrailers >= 0 ? `+${comparisonDelta.delta.inspectedTrailers}` : comparisonDelta.delta.inspectedTrailers}</span></p>
                    <p>Pending inspections delta: <span className="font-semibold text-slate-950">{comparisonDelta.delta.pendingInspections >= 0 ? `+${comparisonDelta.delta.pendingInspections}` : comparisonDelta.delta.pendingInspections}</span></p>
                    <p>Damaged trailers delta: <span className="font-semibold text-slate-950">{comparisonDelta.delta.damagedTrailers >= 0 ? `+${comparisonDelta.delta.damagedTrailers}` : comparisonDelta.delta.damagedTrailers}</span></p>
                    <p>Temperature alerts delta: <span className="font-semibold text-slate-950">{comparisonDelta.delta.temperatureAlertTrailers >= 0 ? `+${comparisonDelta.delta.temperatureAlertTrailers}` : comparisonDelta.delta.temperatureAlertTrailers}</span></p>
                  </div>
                ) : null}

                <div className="mt-5 border-t border-slate-200 pt-3">
                  <p className="text-xs font-semibold uppercase tracking-[0.15em] text-slate-500">Related Operations Benchmarks</p>
                  <div className="mt-2 space-y-2">
                    {comparisonLibrary.length === 0 ? (
                      <p className="text-sm text-slate-600">No historical comparison operations available.</p>
                    ) : (
                      comparisonLibrary.map((item) => (
                        <div key={item.vesselOperationId} className="rounded-xl border border-slate-200 bg-white px-3 py-2">
                          <p className="text-sm font-semibold text-slate-900">{item.vesselName ?? "Unnamed vessel"}</p>
                          <p className="text-xs text-slate-600">{item.voyageReference ?? "No voyage ref"}</p>
                          <p className="mt-1 text-xs text-slate-700">Completion {item.completionPercentage.toFixed(1)}% | Damages {item.damagedTrailers} | Temp alerts {item.temperatureAlertTrailers}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          </section>
        ) : null}

        <section className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
          <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <p className="text-sm font-semibold uppercase tracking-[0.3em] text-cyan-700">Operation Header</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {operationHeaderRows.map((item) => (
                <div key={item.label} className={item.label === "Completion Status" ? "sm:col-span-2" : ""}>
                  <p className="text-xs uppercase tracking-[0.2em] text-slate-500">{item.label}</p>
                  <p className="mt-1 text-base font-semibold text-slate-950">{item.value}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <p className="text-sm font-semibold uppercase tracking-[0.3em] text-cyan-700">Filters</p>
            <div className="mt-4 flex flex-wrap gap-2">
              {FILTER_OPTIONS.map((filter) => (
                <button
                  key={filter.value}
                  type="button"
                  onClick={() => setActiveFilter(filter.value)}
                  className={`rounded-full px-4 py-2 text-sm font-semibold ${activeFilter === filter.value ? "bg-slate-900 text-white" : "border border-slate-300 bg-white text-slate-800 hover:bg-slate-50"}`}
                >
                  {filter.label}
                </button>
              ))}
            </div>
            <div className="mt-6 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
              Showing <span className="font-semibold text-slate-950">{filteredTrailers.length}</span> temperature-required or damaged trailer report{filteredTrailers.length === 1 ? "" : "s"}.
            </div>
          </div>
        </section>

        <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-10">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs uppercase tracking-[0.2em] text-slate-500">Expected</p><p className="mt-2 text-2xl font-bold text-slate-950">{statistics.expectedTrailers}</p></div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs uppercase tracking-[0.2em] text-slate-500">Additional</p><p className="mt-2 text-2xl font-bold text-indigo-700">{statistics.additionalTrailers}</p></div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs uppercase tracking-[0.2em] text-slate-500">Arrived</p><p className="mt-2 text-2xl font-bold text-amber-700">{statistics.arrivedTrailers}</p></div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs uppercase tracking-[0.2em] text-slate-500">Final Discharged</p><p className="mt-2 text-2xl font-bold text-emerald-700">{statistics.finalDischargedTrailers}</p></div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs uppercase tracking-[0.2em] text-slate-500">Pending</p><p className="mt-2 text-2xl font-bold text-fuchsia-700">{statistics.pendingTrailers}</p></div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs uppercase tracking-[0.2em] text-slate-500">Cancelled</p><p className="mt-2 text-2xl font-bold text-rose-700">{statistics.cancelledTrailers}</p></div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs uppercase tracking-[0.2em] text-slate-500">No Show</p><p className="mt-2 text-2xl font-bold text-orange-700">{statistics.noShowTrailers}</p></div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs uppercase tracking-[0.2em] text-slate-500">Not Discharged</p><p className="mt-2 text-2xl font-bold text-slate-700">{statistics.notDischargedTrailers}</p></div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs uppercase tracking-[0.2em] text-slate-500">Priority</p><p className="mt-2 text-2xl font-bold text-rose-700">{statistics.priorityTrailers}</p></div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs uppercase tracking-[0.2em] text-slate-500">Inspected</p><p className="mt-2 text-2xl font-bold text-emerald-700">{statistics.inspectedTrailers}</p></div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs uppercase tracking-[0.2em] text-slate-500">Inspection Pending</p><p className="mt-2 text-2xl font-bold text-cyan-700">{statistics.pendingInspections}</p></div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs uppercase tracking-[0.2em] text-slate-500">Damages</p><p className="mt-2 text-2xl font-bold text-rose-700">{statistics.damagedTrailers}</p></div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs uppercase tracking-[0.2em] text-slate-500">Temperature Alerts</p><p className="mt-2 text-2xl font-bold text-orange-700">{statistics.temperatureAlertTrailers}</p></div>
        </section>

        <section className="space-y-4">
          {operationHasNoTrailers ? (
            <div className="rounded-3xl border border-slate-200 bg-white p-6 text-sm text-slate-500 shadow-sm">No trailer records found for this vessel operation yet.</div>
          ) : null}

          {hasNoRelevantTrailers ? (
            <div className="rounded-3xl border border-slate-200 bg-white p-6 text-sm text-slate-500 shadow-sm">No trailers require temperature control or have recorded damage for this vessel operation.</div>
          ) : null}

          {filteredTrailers.length === 0 && !operationHasNoTrailers && !hasNoRelevantTrailers ? (
            <div className="rounded-3xl border border-slate-200 bg-white p-6 text-sm text-slate-500 shadow-sm">No trailers match the current filter.</div>
          ) : (
            filteredTrailers.map((trailer) => (
              <article key={trailer.id} className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-col gap-5">
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-2xl font-bold text-slate-950">{trailer.trailerNumber}</h2>
                        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${trailer.priority === "priority" ? "bg-rose-100 text-rose-800" : "bg-slate-100 text-slate-700"}`}>{trailer.priority === "priority" ? "Priority" : "Normal"}</span>
                        <span className={getOwnershipBadgeClassName(trailer.ownershipType)}>{getTrailerOwnershipBadgeLabel(trailer.ownershipType)}</span>
                        <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">{trailer.arrivalStatus}</span>
                        <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">{getInspectionStatusLabel(trailer)}</span>
                        <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">{trailer.receptionStatus}</span>
                      </div>

                      <div className="grid gap-3 text-sm text-slate-700 sm:grid-cols-2 xl:grid-cols-4">
                        <p>Arrival Date/Time: <span className="font-semibold text-slate-950">{formatVesselDateTime(trailer.arrivedAt)}</span></p>
                        <p>Reception Status: <span className="font-semibold text-slate-950">{trailer.receptionStatus}</span></p>
                        <p>Inspection Status: <span className="font-semibold text-slate-950">{getInspectionStatusLabel(trailer)}</span></p>
                        <p>Photo Count: <span className="font-semibold text-slate-950">{trailer.photos.length}</span></p>
                        <p>Customer: <span className="font-semibold text-slate-950">{trailer.customer ?? "-"}</span></p>
                        <p>Ownership: <span className="font-semibold text-slate-950">{getTrailerOwnershipBadgeLabel(trailer.ownershipType)}</span></p>
                        <p>Booking Ref: <span className="font-semibold text-slate-950">{trailer.bookingReference ?? "-"}</span></p>
                        <p>Load Status: <span className="font-semibold text-slate-950">{trailer.loadStatus ?? "-"}</span></p>
                        <p>Damages: <span className="font-semibold text-slate-950">{trailer.hasDamage ? "Yes" : "No"}</span></p>
                        <p>Temperature Alert: <span className="font-semibold text-slate-950">{trailer.hasTemperatureAlert ? "Yes" : "No"}</span></p>
                        <p>Expected Front Temp: <span className="font-semibold text-slate-950">{formatTemperatureValue(trailer.expectedFrontTemperature, trailer.temperatureUnit)}</span></p>
                        <p>Expected Rear Temp: <span className="font-semibold text-slate-950">{formatTemperatureValue(trailer.expectedRearTemperature, trailer.temperatureUnit)}</span></p>
                        <p>Front Temp: <span className="font-semibold text-slate-950">{formatTemperatureValue(trailer.frontTemperature, trailer.temperatureUnit)}</span></p>
                        <p>Rear Temp: <span className="font-semibold text-slate-950">{formatTemperatureValue(trailer.rearTemperature, trailer.temperatureUnit)}</span></p>
                        <p className="sm:col-span-2 xl:col-span-4">Notes: <span className="font-semibold text-slate-950">{trailer.notes ?? "-"}</span></p>
                        <p className="sm:col-span-2 xl:col-span-4">Latest Photo Metadata: <span className="font-semibold text-slate-950">{trailer.photos[trailer.photos.length - 1]?.recordedAt ? formatVesselDateTime(trailer.photos[trailer.photos.length - 1].recordedAt) : "No photos"}</span></p>
                      </div>
                    </div>
                  </div>

                  {trailer.inspectionStatus === "inspected" ? (
                    <div className="rounded-3xl border border-slate-200 bg-slate-50 p-4">
                      <p className="text-sm font-semibold uppercase tracking-[0.25em] text-cyan-700">Inspection Result</p>
                      <div className="mt-4 grid gap-3 text-sm text-slate-700 sm:grid-cols-2 xl:grid-cols-5">
                        <p>Overall Condition: <span className="font-semibold text-slate-950">{trailer.overallCondition === "attention_required" ? "Attention Required" : "Good"}</span></p>
                        <p>Expected Front Temp: <span className="font-semibold text-slate-950">{formatTemperatureValue(trailer.expectedFrontTemperature, trailer.temperatureUnit)}</span></p>
                        <p>Expected Rear Temp: <span className="font-semibold text-slate-950">{formatTemperatureValue(trailer.expectedRearTemperature, trailer.temperatureUnit)}</span></p>
                        <p>Front Temp: <span className="font-semibold text-slate-950">{formatTemperatureValue(trailer.frontTemperature, trailer.temperatureUnit)}</span></p>
                        <p>Rear Temp: <span className="font-semibold text-slate-950">{formatTemperatureValue(trailer.rearTemperature, trailer.temperatureUnit)}</span></p>
                        <p>Temperature Alert: <span className="font-semibold text-slate-950">{trailer.hasTemperatureAlert ? "Yes" : "No"}</span></p>
                        <p>Damage: <span className="font-semibold text-slate-950">{trailer.hasDamage ? "Yes" : "No"}</span></p>
                      </div>

                      {trailer.damageDetails ? (
                        <div className="mt-4 rounded-2xl border border-rose-200 bg-white p-4 text-sm text-slate-700">
                          <p className="font-semibold text-slate-950">Damage Detail</p>
                          <div className="mt-2 grid gap-2 sm:grid-cols-2">
                            <p>Type: <span className="font-semibold text-slate-950">{trailer.damageDetails.category ?? "-"}</span></p>
                            <p>Location: <span className="font-semibold text-slate-950">{trailer.damageDetails.damageLocation ?? "-"}</span></p>
                            <p>Severity: <span className="font-semibold text-slate-950">{trailer.damageDetails.severity ?? "-"}</span></p>
                            <p className="sm:col-span-2">Description: <span className="font-semibold text-slate-950">{trailer.damageDetails.description || "-"}</span></p>
                          </div>
                        </div>
                      ) : null}

                      {trailer.photos.some((photo) => photo.url) ? (
                        <div className="mt-4">
                          <p className="text-sm font-semibold text-slate-950">Inspection Photos</p>
                          <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                            {trailer.photos.filter((photo) => photo.url).map((photo) => (
                              <a key={photo.id} href={photo.url ?? undefined} target="_blank" rel="noreferrer" className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                                <div className="relative aspect-video w-full bg-slate-200">
                                  {photo.url ? (
                                    <img
                                      src={photo.url}
                                      alt={photo.caption ?? `${trailer.trailerNumber} photo`}
                                      className="absolute inset-0 h-full w-full object-contain"
                                    />
                                  ) : null}
                                </div>
                                <div className="p-3 text-xs text-slate-600">
                                  <p className="font-semibold text-slate-900">{photo.caption ?? "Inspection Photo"}</p>
                                  <p>Trailer: {photo.trailerNumber || trailer.trailerNumber}</p>
                                  <p>Category: {photo.category ?? "General"}</p>
                                  <p>Description: {photo.description?.trim() ? photo.description : "-"}</p>
                                  <p>Uploaded by: {photo.uploadedBy?.trim() ? photo.uploadedBy : "Unknown"}</p>
                                  <p>Uploaded: {formatVesselDateTime(photo.recordedAt)}</p>
                                </div>
                              </a>
                            ))}
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </article>
            ))
          )}
        </section>
      </div>

      <VesselOperationAiReportPreviewModal
        open={isAiReportPreviewOpen}
        report={aiReportDraft}
        isLoading={isAiReportGenerating}
        isSaving={isAiReportSaving}
        isFinalizing={isAiReportFinalizing}
        isSending={isAiReportSending}
        emailProviderConfigured={emailProviderConfigured}
        notice={reportNotice}
        printHref={`/dashboard/vessel-operations/${operationId}/print`}
        onClose={() => setIsAiReportPreviewOpen(false)}
        onRegenerate={() => void generateAiReport()}
        onCopy={() => void handleCopyAiReport()}
        onSaveDraft={() => void saveAiReportDraft()}
        onFinalize={() => void finalizeAiReport()}
        onSendReport={() => void sendAiReport()}
        onSubjectChange={(value) => {
          setAiReportDraft((current) => (current ? { ...current, subject: value } : current));
        }}
        onRecipientsChange={(value) => {
          setAiReportDraft((current) => (current ? { ...current, recipients: splitEmailList(value) } : current));
        }}
        onCcChange={(value) => {
          setAiReportDraft((current) => (current ? { ...current, cc: splitEmailList(value) } : current));
        }}
        onBccChange={(value) => {
          setAiReportDraft((current) => (current ? { ...current, bcc: splitEmailList(value) } : current));
        }}
        onBodyChange={(value) => {
          setAiReportDraft((current) => (current ? { ...current, body: value, editedContent: value } : current));
        }}
      />
    </main>
  );
}
