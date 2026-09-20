"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RotateCw } from "lucide-react";
import { AlertCard } from "@/components/layout/alert-card";
import { AppCard } from "@/components/layout/app-card";
import { EmptyState } from "@/components/layout/empty-state";
import { LoadingState } from "@/components/layout/loading-state";
import { PageHeader } from "@/components/layout/page-header";
import { StatCard } from "@/components/layout/stat-card";
import { PrintButton } from "@/components/print/print-button";
import { PrintFilters } from "@/components/print/print-filters";
import { PrintFooter } from "@/components/print/print-footer";
import { PrintHeader } from "@/components/print/print-header";
import { PrintReportLayout } from "@/components/print/print-report-layout";
import { PrintSummary } from "@/components/print/print-summary";
import { PrintTable } from "@/components/print/print-table";
import { StockCheckUnexpectedDialog } from "@/components/stock-check/stock-check-unexpected-dialog";
import { supabase } from "@/lib/supabase";
import { createTrailerActivity } from "@/lib/trailer-activity";
import { logTrailerEvent } from "@/lib/trailer-audit-log";
import { getSessionToken } from "@/lib/voice/session";
import {
  canChangeStockCheckPosition,
  formatStockCheckExpectedPosition,
  isVisibleOpenStockCheckWorkingItem,
  shouldOfferStartStockCheck,
  syncOpenStockCheckExpectedStock,
} from "@/lib/compound-stock-check-expected";
import {
  STOCK_CHECK_WORKING_FILTER_LABELS,
  STOCK_CHECK_WORKING_FILTER_OPTIONS,
  buildStockCheckInvestigationSummary,
  buildStockCheckPrintRows,
  countStockCheckWorkingFilters,
  extractStockCheckTrailerPrefix,
  filterStockCheckWorkingItems,
  formatStockCheckWorkingFilterOptionLabel,
  loadStockCheckTrailerPrintDetails,
  selectStockCheckPrintItems,
  stockCheckPrintButtonLabel,
  stockCheckPrintTitle,
  stockCheckWorkingFilterForKpi,
  type StockCheckPrintKind,
  type StockCheckTrailerPrintDetails,
  type StockCheckWorkingFilter,
} from "@/lib/compound-stock-check-filters";
import { CLOSE_STOCK_CHECK_CONFIRMATION, COMPLETE_STOCK_CHECK_CONFIRMATION } from "@/lib/compound-stock-check-session";
import { syncTrailerCurrentOperationalState } from "@/lib/operations/trailer-current-state";
import {
  buildStockCheckLoadDetailsPayload,
  emptyStockCheckLoadDetails,
  trailerRowToStockCheckLoadDetails,
  type StockCheckLoadDetailsForm,
} from "@/lib/stock-check-load-details";
import {
  formatDateTime,
  formatStatusLabel,
  formatStockCheckInvestigationResultLabel,
  getStockCheckInvestigationResult,
  isOpenStockCheckStatus,
  isStockCheckFromPriorOperationalDay,
  isStockCheckDiscrepancyItem,
  normalizeTrailerNumber,
  recountStockCheckResolutionTotals,
  sanitizeStockCheckRpcError,
  shouldPromptResumeOrCloseOpenSession,
  stockCheckEndedAt,
  stockCheckInvestigationResultBadgeClassName,
  stockCheckInvestigationRowClassName,
  type StockCheck,
  type StockCheckItem,
} from "@/lib/compound-stock-check";
const OPEN_STATUS = "in_progress";

type ScanNoticeTone = "success" | "warning" | "error" | "info";
type MarkPresentResult = "marked_present" | "already_present" | "unexpected";
type MarkMissingResult = "marked_missing" | "already_missing";
type TrailerLoadStatus = "empty" | "loaded";

type MarkPresentRpcRow = {
  stock_check_id: string;
  stock_check_item_id: string | null;
  trailer_number: string;
  result: MarkPresentResult;
  checked_total: number | null;
  present_total: number | null;
  expected_total: number | null;
  remaining_total: number | null;
};

type MarkMissingRpcRow = {
  stock_check_id: string;
  stock_check_item_id: string | null;
  trailer_number: string;
  result: MarkMissingResult;
  checked_total: number | null;
  present_total: number | null;
  missing_total: number | null;
  expected_total: number | null;
  remaining_total: number | null;
};

type ChangeLoadStatusRpcRow = {
  stock_check_item_id: string;
  trailer_id: string;
  trailer_number: string;
  previous_load_status: string | null;
  new_load_status: string | null;
  discrepancy_type: string | null;
  resolution_status: string | null;
  already_applied?: boolean;
};

type ChangePositionRpcRow = {
  stock_check_item_id: string;
  trailer_id: string;
  trailer_number: string;
  previous_position: string | null;
  new_position: string | null;
  discrepancy_type: string | null;
  resolution_status: string | null;
};

type PendingLoadStatusChange = {
  stockCheckItemId: string;
  trailerId: string;
  trailerNumber: string;
  currentStatus: TrailerLoadStatus;
  newStatus: TrailerLoadStatus;
  loadDetails: StockCheckLoadDetailsForm;
  originalLoadDetails: StockCheckLoadDetailsForm;
};

type PendingPositionChange = {
  stockCheckItemId: string;
  trailerNumber: string;
  currentSystemPosition: string;
  expectedPosition: string;
  enteredPosition: string;
};

const getStatusBadgeClassName = (status?: string | null) => {
  if (status === OPEN_STATUS) {
    return "border-emerald-200 bg-emerald-50 text-emerald-800";
  }

  if (status === "completed") {
    return "border-cyan-200 bg-cyan-50 text-cyan-800";
  }

  if (status === "cancelled") {
    return "border-rose-200 bg-rose-50 text-rose-800";
  }

  return "border-slate-200 bg-slate-100 text-slate-700";
};

const getLoadStatusValue = (value?: string | null): TrailerLoadStatus | null => {
  const normalized = value?.trim().toLowerCase();
  if (normalized === "empty") {
    return "empty";
  }

  if (normalized === "loaded") {
    return "loaded";
  }

  return null;
};

const getLoadStatusLabel = (value?: string | null) => {
  const status = getLoadStatusValue(value);
  if (status === "empty") {
    return "Empty";
  }

  if (status === "loaded") {
    return "Loaded";
  }

  return "Unknown";
};

const getLoadStatusBadgeClassName = (value?: string | null) => {
  const status = getLoadStatusValue(value);

  if (status === "empty") {
    return "border-slate-200 bg-slate-100 text-slate-700";
  }

  if (status === "loaded") {
    return "border-cyan-200 bg-cyan-50 text-cyan-800";
  }

  return "border-amber-200 bg-amber-50 text-amber-800";
};

const normalizePositionDisplay = (value?: string | null) => {
  const normalized = value?.trim().toUpperCase();
  return normalized && normalized.length > 0 ? normalized : "-";
};

const isPositionResolved = (item: StockCheckItem) => {
  const discrepancy = item.discrepancy_type?.trim().toLowerCase() ?? "";
  const resolution = item.resolution_status?.trim().toLowerCase() ?? "";
  return discrepancy.includes("position") && resolution === "resolved";
};

const mapStartErrorMessage = (message: string) => {
  const normalized = message.trim().toLowerCase();

  if (normalized.includes("in_progress") || (normalized.includes("already") && normalized.includes("stock check"))) {
    return "An open stock check already exists. Complete or cancel it before starting another one.";
  }

  return message;
};

const mapMarkPresentErrorMessage = (message: string) => {
  const normalized = message.trim().toLowerCase();

  if (normalized.includes("already completed") || (normalized.includes("completed") && normalized.includes("stock check")) || normalized.includes("no longer in progress")) {
    return "This stock check is already completed.";
  }

  if ((normalized.includes("stock check") && normalized.includes("not found")) || normalized.includes("does not exist")) {
    return "Stock check not found. Refresh the page and try again.";
  }

  return sanitizeStockCheckRpcError(message, "Unable to mark trailer as present right now.");
};

const mapMarkMissingErrorMessage = (message: string) => {
  const normalized = message.trim().toLowerCase();

  if (normalized.includes("already completed") || (normalized.includes("completed") && normalized.includes("stock check")) || normalized.includes("no longer in progress")) {
    return "This stock check is already completed.";
  }

  if ((normalized.includes("stock check") && normalized.includes("not found")) || normalized.includes("does not exist")) {
    return "Stock check not found. Refresh the page and try again.";
  }

  return sanitizeStockCheckRpcError(message, "Unable to mark trailer as missing right now.");
};

const mapChangeLoadStatusErrorMessage = (message: string) => {
  const normalized = message.trim().toLowerCase();

  if (normalized.includes("stock check") && normalized.includes("not found")) {
    return "Stock check not found. Refresh the page and try again.";
  }

  if (normalized.includes("item") && normalized.includes("not found")) {
    return "Stock check item not found. Refresh and try again.";
  }

  return sanitizeStockCheckRpcError(message, "Unable to change trailer load status right now.");
};

const mapChangePositionErrorMessage = (message: string) => {
  const normalized = message.trim().toLowerCase();

  if (normalized.includes("occupied") || normalized.includes("already occupied")) {
    return message;
  }

  if (normalized.includes("invalid") && normalized.includes("position")) {
    return "Invalid position. Please enter a valid compound position.";
  }

  if (normalized.includes("stock check") && normalized.includes("not found")) {
    return "Stock check not found. Refresh the page and try again.";
  }

  if (normalized.includes("failed to fetch") || normalized.includes("network") || normalized.includes("connection")) {
    return "Connection failed. Please try again.";
  }

  return "Unable to change trailer position right now.";
};

const isMarkPresentRpcRow = (value: unknown): value is MarkPresentRpcRow => {
  if (!value || typeof value !== "object") {
    return false;
  }

  const record = value as Record<string, unknown>;
  const result = record.result;
  const trailerNumber = record.trailer_number;

  return (
    typeof record.stock_check_id === "string" &&
    (typeof record.stock_check_item_id === "string" || record.stock_check_item_id === null) &&
    typeof trailerNumber === "string" &&
    (result === "marked_present" || result === "already_present" || result === "unexpected")
  );
};

const extractMarkPresentRpcRow = (value: unknown): MarkPresentRpcRow | null => {
  if (Array.isArray(value)) {
    const first = value[0];
    return isMarkPresentRpcRow(first) ? first : null;
  }

  return isMarkPresentRpcRow(value) ? value : null;
};

const isMarkMissingRpcRow = (value: unknown): value is MarkMissingRpcRow => {
  if (!value || typeof value !== "object") {
    return false;
  }

  const record = value as Record<string, unknown>;
  const result = record.result;
  const trailerNumber = record.trailer_number;

  return (
    typeof record.stock_check_id === "string" &&
    (typeof record.stock_check_item_id === "string" || record.stock_check_item_id === null) &&
    typeof trailerNumber === "string" &&
    (result === "marked_missing" || result === "already_missing")
  );
};

const extractMarkMissingRpcRow = (value: unknown): MarkMissingRpcRow | null => {
  if (Array.isArray(value)) {
    const first = value[0];
    return isMarkMissingRpcRow(first) ? first : null;
  }

  return isMarkMissingRpcRow(value) ? value : null;
};

const isChangeLoadStatusRpcRow = (value: unknown): value is ChangeLoadStatusRpcRow => {
  if (!value || typeof value !== "object") {
    return false;
  }

  const record = value as Record<string, unknown>;
  return (
    typeof record.stock_check_item_id === "string" &&
    typeof record.trailer_id === "string" &&
    typeof record.trailer_number === "string" &&
    (typeof record.previous_load_status === "string" || record.previous_load_status === null) &&
    (typeof record.new_load_status === "string" || record.new_load_status === null) &&
    (typeof record.discrepancy_type === "string" || record.discrepancy_type === null) &&
    (typeof record.resolution_status === "string" || record.resolution_status === null)
  );
};

const extractChangeLoadStatusRpcRow = (value: unknown): ChangeLoadStatusRpcRow | null => {
  if (Array.isArray(value)) {
    const first = value[0];
    return isChangeLoadStatusRpcRow(first) ? first : null;
  }

  return isChangeLoadStatusRpcRow(value) ? value : null;
};

const isChangePositionRpcRow = (value: unknown): value is ChangePositionRpcRow => {
  if (!value || typeof value !== "object") {
    return false;
  }

  const record = value as Record<string, unknown>;
  return (
    typeof record.stock_check_item_id === "string" &&
    typeof record.trailer_id === "string" &&
    typeof record.trailer_number === "string" &&
    (typeof record.previous_position === "string" || record.previous_position === null) &&
    (typeof record.new_position === "string" || record.new_position === null) &&
    (typeof record.discrepancy_type === "string" || record.discrepancy_type === null) &&
    (typeof record.resolution_status === "string" || record.resolution_status === null)
  );
};

const extractChangePositionRpcRow = (value: unknown): ChangePositionRpcRow | null => {
  if (Array.isArray(value)) {
    const first = value[0];
    return isChangePositionRpcRow(first) ? first : null;
  }

  return isChangePositionRpcRow(value) ? value : null;
};

const resolveOperatorName = async () => {
  const { data } = await supabase.auth.getUser();
  const user = data.user;

  if (!user) {
    return "TrailerHub User";
  }

  const metadataName =
    (typeof user.user_metadata?.full_name === "string" && user.user_metadata.full_name.trim()) ||
    (typeof user.user_metadata?.name === "string" && user.user_metadata.name.trim());

  return metadataName || user.email || user.id || "TrailerHub User";
};

export default function CompoundStockCheckPage() {
  const [openStockCheck, setOpenStockCheck] = useState<StockCheck | null>(null);
  const [items, setItems] = useState<StockCheckItem[]>([]);
  const [recentChecks, setRecentChecks] = useState<StockCheck[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [scanValue, setScanValue] = useState("");
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [scanNoticeTone, setScanNoticeTone] = useState<ScanNoticeTone>("success");
  const [isMarking, setIsMarking] = useState(false);
  const [activeMarkingTrailer, setActiveMarkingTrailer] = useState<string | null>(null);
  const [highlightedItemId, setHighlightedItemId] = useState<string | null>(null);
  const [remainingTotal, setRemainingTotal] = useState<number | null>(null);
  const [isChangingLoadStatus, setIsChangingLoadStatus] = useState(false);
  const [activeLoadStatusItemId, setActiveLoadStatusItemId] = useState<string | null>(null);
  const [pendingLoadStatusChange, setPendingLoadStatusChange] = useState<PendingLoadStatusChange | null>(null);
  const [isChangingPosition, setIsChangingPosition] = useState(false);
  const [activePositionItemId, setActivePositionItemId] = useState<string | null>(null);
  const [pendingPositionChange, setPendingPositionChange] = useState<PendingPositionChange | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [prefixFilter, setPrefixFilter] = useState<string>("all");
  const [workingFilter, setWorkingFilter] = useState<StockCheckWorkingFilter>("all");
  const [printKind, setPrintKind] = useState<StockCheckPrintKind>("current");
  const [printRequestId, setPrintRequestId] = useState(0);
  const [trailerPrintDetails, setTrailerPrintDetails] = useState<Map<string, StockCheckTrailerPrintDetails>>(
    () => new Map(),
  );
  const [isCancelling, setIsCancelling] = useState(false);
  const [isCompleting, setIsCompleting] = useState(false);
  const [unexpectedDialogOpen, setUnexpectedDialogOpen] = useState(false);
  const [resolveItem, setResolveItem] = useState<StockCheckItem | null>(null);
  const [isWorkingOpenSession, setIsWorkingOpenSession] = useState(false);
  const scanInputRef = useRef<HTMLInputElement | null>(null);
  const tableRowRefs = useRef<Record<string, HTMLTableRowElement | null>>({});
  const workingOpenSessionRef = useRef(false);
  const viewedStockCheckIdRef = useRef<string | null>(null);

  const showScanNotice = useCallback((message: string, tone: ScanNoticeTone) => {
    setScanNotice(message);
    setScanNoticeTone(tone);
  }, []);

  const loadStockCheckItems = useCallback(async (stockCheck: StockCheck) => {
    const { data: itemData, error: itemError } = await supabase
      .from("compound_stock_check_items")
      .select(
        "id, stock_check_id, trailer_id, trailer_number, expected_in_compound, physically_present, expected_position, actual_position, system_load_status, system_operational_status, discrepancy_type, checked_at, checked_by, resolution_status, resolution_action, resolved_at, resolved_by, notes, created_at, updated_at",
      )
      .eq("stock_check_id", stockCheck.id)
      .order("expected_position", { ascending: true })
      .order("trailer_number", { ascending: true });

    if (itemError) {
      throw itemError;
    }

    if (viewedStockCheckIdRef.current !== stockCheck.id) {
      viewedStockCheckIdRef.current = stockCheck.id;
      setWorkingFilter("all");
      setSearchTerm("");
      setPrefixFilter("all");
      setPrintKind("current");
    }
    setOpenStockCheck(stockCheck);
    setItems(itemData ?? []);
    setRemainingTotal(Math.max((stockCheck.expected_total ?? 0) - (stockCheck.checked_total ?? 0), 0));
  }, []);

  const loadRecentStockChecks = useCallback(async () => {
    const { data: recentData, error: recentError } = await supabase
      .from("compound_stock_checks")
      .select(
        "id, status, started_at, completed_at, cancelled_at, started_by, completed_by, expected_total, checked_total, present_total, missing_total, unexpected_total, wrong_position_total, wrong_status_total, notes, created_at, updated_at",
      )
      .order("started_at", { ascending: false })
      .limit(10);

    if (recentError) {
      throw recentError;
    }

    setRecentChecks(recentData ?? []);
  }, []);

  const loadStockCheckData = useCallback(async (refreshOnly = false) => {
    if (refreshOnly) {
      setIsRefreshing(true);
    } else {
      setIsLoading(true);
    }

    setPageError(null);

    try {
      const { data: openData, error: openError } = await supabase
        .from("compound_stock_checks")
        .select(
          "id, status, started_at, completed_at, cancelled_at, started_by, completed_by, expected_total, checked_total, present_total, missing_total, unexpected_total, wrong_position_total, wrong_status_total, notes, created_at, updated_at",
        )
        .eq("status", OPEN_STATUS)
        .order("started_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (openError) {
        throw openError;
      }

      await loadRecentStockChecks();

      if (openData) {
        if (viewedStockCheckIdRef.current !== openData.id) {
          viewedStockCheckIdRef.current = openData.id;
          setWorkingFilter("all");
          setSearchTerm("");
          setPrefixFilter("all");
          setPrintKind("current");
        }
        setOpenStockCheck(openData);
        if (workingOpenSessionRef.current) {
          const synced = await syncOpenStockCheckExpectedStock(supabase, openData);
          await loadStockCheckItems(synced);
          return;
        }

        setItems([]);
        setRemainingTotal(Math.max((openData.expected_total ?? 0) - (openData.checked_total ?? 0), 0));
        return;
      }

      workingOpenSessionRef.current = false;
      setIsWorkingOpenSession(false);
      if (viewedStockCheckIdRef.current !== null) {
        viewedStockCheckIdRef.current = null;
        setWorkingFilter("all");
        setSearchTerm("");
        setPrefixFilter("all");
        setPrintKind("current");
      }
      setOpenStockCheck(null);
      setItems([]);
      setRemainingTotal(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to load stock check data.";
      setPageError(message);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [loadRecentStockChecks, loadStockCheckItems]);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      void loadStockCheckData(false);
    }, 0);

    return () => window.clearTimeout(timeoutId);
  }, [loadStockCheckData]);

  useEffect(() => {
    if (openStockCheck && workingOpenSessionRef.current && scanInputRef.current) {
      scanInputRef.current.focus();
    }
  }, [openStockCheck, isWorkingOpenSession]);

  useEffect(() => {
    if (!scanNotice) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      setScanNotice(null);
    }, 3500);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [scanNotice]);

  useEffect(() => {
    let cancelled = false;

    void loadStockCheckTrailerPrintDetails(
      supabase,
      items.map((item) => item.trailer_id),
    )
      .then((details) => {
        if (!cancelled) {
          setTrailerPrintDetails(details);
        }
      })
      .catch((error) => {
        console.error("Unable to load Stock Check trailer details for print:", error);
      });

    return () => {
      cancelled = true;
    };
  }, [items]);

  useEffect(() => {
    if (!highlightedItemId) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      setHighlightedItemId(null);
    }, 2600);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [highlightedItemId]);

  const handleStartStockCheck = async () => {
    if (isStarting) {
      return;
    }

    setIsStarting(true);
    setPageError(null);
    setActionNotice(null);

    try {
      const operatorName = await resolveOperatorName();

      const { error } = await supabase.rpc("start_compound_stock_check", {
        p_started_by: operatorName,
      });

      if (error) {
        throw new Error(mapStartErrorMessage(error.message));
      }

      await logTrailerEvent({
        trailerId: null,
        trailerNumber: null,
        eventType: "stock_check_started",
        description: "Compound stock check started.",
        previousValue: null,
        newValue: {
          started_by: operatorName,
        },
        sourceModule: "stock_check",
        performedBy: operatorName,
      });

      workingOpenSessionRef.current = true;
      setIsWorkingOpenSession(true);
      await loadStockCheckData(true);
      setActionNotice("Stock check started successfully.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to start stock check.";
      setPageError(message);
    } finally {
      setIsStarting(false);
    }
  };

  const handleResumeOpenStockCheck = async () => {
    if (!openStockCheck || isRefreshing || isLoading || isStarting || isCancelling) {
      return;
    }

    workingOpenSessionRef.current = true;
    setIsWorkingOpenSession(true);
    await loadStockCheckData(true);
  };

  const handleCloseStockCheck = async (stockCheck: StockCheck) => {
    if (isCancelling || isRefreshing || isLoading || isStarting || isMarking) {
      return;
    }

    if (!window.confirm(CLOSE_STOCK_CHECK_CONFIRMATION)) {
      return;
    }

    setIsCancelling(true);
    setPageError(null);
    setActionNotice(null);

    try {
      const operatorName = await resolveOperatorName();
      const token = await getSessionToken();
      const response = await fetch("/api/stock-check/cancel", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ stockCheckId: stockCheck.id }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string; alreadyCancelled?: boolean };

      if (!response.ok) {
        throw new Error(payload.error || "Unable to close stock check.");
      }

      await logTrailerEvent({
        trailerId: null,
        trailerNumber: null,
        eventType: "stock_check_cancelled",
        description: "Compound stock check closed without completing a full physical verification.",
        previousValue: {
          id: stockCheck.id,
          status: stockCheck.status,
          started_at: stockCheck.started_at,
        },
        newValue: {
          id: stockCheck.id,
          status: "cancelled",
          cancelled_by: operatorName,
          already_cancelled: payload.alreadyCancelled === true,
        },
        sourceModule: "stock_check",
        performedBy: operatorName,
      });

      workingOpenSessionRef.current = false;
      setIsWorkingOpenSession(false);
      await loadStockCheckData(true);
      setActionNotice("Stock check closed. A new stock check can now be started.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to close stock check.";
      setPageError(message);
    } finally {
      setIsCancelling(false);
    }
  };

  const handleCompleteStockCheck = async (stockCheck: StockCheck) => {
    if (isCompleting || isCancelling || isRefreshing || isLoading) {
      return;
    }
    if (!window.confirm(COMPLETE_STOCK_CHECK_CONFIRMATION)) {
      return;
    }

    setIsCompleting(true);
    setPageError(null);
    try {
      const token = await getSessionToken();
      const response = await fetch("/api/stock-check/complete", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ stockCheckId: stockCheck.id }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || "Unable to complete stock check.");
      }
      workingOpenSessionRef.current = false;
      setIsWorkingOpenSession(false);
      await loadStockCheckData(true);
      setActionNotice("Physical Stock Check completed. Unresolved discrepancies remain visible in history.");
    } catch (error) {
      setPageError(error instanceof Error ? error.message : "Unable to complete stock check.");
    } finally {
      setIsCompleting(false);
    }
  };

  const handleRefresh = async () => {
    if (isRefreshing || isLoading || isStarting || isMarking || isChangingLoadStatus || isChangingPosition || isCancelling) {
      return;
    }

    setActionNotice(null);
    await loadStockCheckData(true);
  };

  const handleReviewStockCheck = async (stockCheck: StockCheck) => {
    if (isRefreshing || isLoading || isStarting || isMarking || isChangingLoadStatus || isChangingPosition) {
      return;
    }

    if (stockCheck.status !== "in_progress" && stockCheck.status !== "completed" && stockCheck.status !== "cancelled") {
      showScanNotice("Only in-progress, completed, or cancelled stock checks can be reviewed.", "warning");
      return;
    }

    workingOpenSessionRef.current = stockCheck.status === "in_progress";
    setIsWorkingOpenSession(stockCheck.status === "in_progress");

    setIsRefreshing(true);
    setPageError(null);
    setActionNotice(null);

    try {
      if (stockCheck.status === "in_progress") {
        await loadStockCheckData(true);
        setActionNotice("Resumed in-progress stock check.");
        return;
      }

      await loadStockCheckItems(stockCheck);
      setActionNotice(`Reviewing ${formatStatusLabel(stockCheck.status)} stock check.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to load selected stock check.";
      setPageError(message);
    } finally {
      setIsRefreshing(false);
    }
  };

  const markTrailerPresent = useCallback(
    async (trailerNumber: string, source: "scan" | "button") => {
      if (!openStockCheck?.id || !isOpenStockCheckStatus(openStockCheck.status) || !workingOpenSessionRef.current) {
        showScanNotice("No active stock check found. Refresh the page and try again.", "error");
        return;
      }

      const normalizedTrailerNumber = normalizeTrailerNumber(trailerNumber);
      if (!normalizedTrailerNumber) {
        return;
      }

      if (isMarking) {
        showScanNotice("Another trailer is being processed. Please wait.", "info");
        return;
      }

      setIsMarking(true);
      setActiveMarkingTrailer(normalizedTrailerNumber);
      setPageError(null);

      try {
        const operatorName = await resolveOperatorName();

        const { data, error } = await supabase.rpc("mark_compound_stock_check_present", {
          p_stock_check_id: openStockCheck.id,
          p_trailer_number: normalizedTrailerNumber,
          p_checked_by: operatorName,
        });

        if (error) {
          throw new Error(mapMarkPresentErrorMessage(error.message));
        }

        const rpcRow = extractMarkPresentRpcRow(data);
        if (!rpcRow) {
          throw new Error("No response was returned. Please try again.");
        }

        const normalizedReturnedTrailer = normalizeTrailerNumber(rpcRow.trailer_number);
        const nowIso = new Date().toISOString();

        if (rpcRow.result === "marked_present") {
          const targetItem = items.find((item) => normalizeTrailerNumber(item.trailer_number ?? "") === normalizedReturnedTrailer);

          setItems((currentItems) =>
            currentItems.map((item) => {
              const isSameItemById = rpcRow.stock_check_item_id ? item.id === rpcRow.stock_check_item_id : false;
              const isSameItemByTrailer = normalizeTrailerNumber(item.trailer_number ?? "") === normalizedReturnedTrailer;

              if (!isSameItemById && !isSameItemByTrailer) {
                return item;
              }

              return {
                ...item,
                physically_present: true,
                discrepancy_type: "matched",
                checked_at: item.checked_at ?? nowIso,
                checked_by: operatorName,
              };
            }),
          );

          setOpenStockCheck((currentCheck) => {
            if (!currentCheck) {
              return currentCheck;
            }

            return {
              ...currentCheck,
              expected_total: rpcRow.expected_total ?? currentCheck.expected_total,
              checked_total: rpcRow.checked_total ?? currentCheck.checked_total,
              present_total: rpcRow.present_total ?? currentCheck.present_total,
            };
          });
          setRemainingTotal(Math.max(rpcRow.remaining_total ?? 0, 0));

          await logTrailerEvent({
            trailerId: targetItem?.trailer_id ?? null,
            trailerNumber: normalizedReturnedTrailer,
            eventType: "stock_check_mark_present",
            description: "Trailer marked as present during stock check.",
            previousValue: {
              physically_present: targetItem?.physically_present ?? null,
              checked_at: targetItem?.checked_at ?? null,
              checked_by: targetItem?.checked_by ?? null,
            },
            newValue: {
              stock_check_id: openStockCheck.id,
              physically_present: true,
              checked_at: nowIso,
              checked_by: operatorName,
            },
            sourceModule: "stock_check",
            performedBy: operatorName,
          });

          if ((rpcRow.remaining_total ?? 0) === 0) {
            await logTrailerEvent({
              trailerId: null,
              trailerNumber: null,
              eventType: "stock_check_completed",
              description: "Compound stock check reached completion.",
              previousValue: {
                stock_check_id: openStockCheck.id,
                checked_total: openStockCheck.checked_total ?? null,
                present_total: openStockCheck.present_total ?? null,
              },
              newValue: {
                stock_check_id: openStockCheck.id,
                checked_total: rpcRow.checked_total ?? null,
                present_total: rpcRow.present_total ?? null,
                expected_total: rpcRow.expected_total ?? null,
              },
              sourceModule: "stock_check",
              performedBy: operatorName,
            });
          }

          showScanNotice(`${normalizedReturnedTrailer} marked as present.`, "success");

          if (source === "scan") {
            const targetItemId = rpcRow.stock_check_item_id ?? targetItem?.id ?? null;

            if (targetItemId) {
              setHighlightedItemId(targetItemId);
              window.requestAnimationFrame(() => {
                const targetRow = tableRowRefs.current[targetItemId];
                if (targetRow) {
                  targetRow.scrollIntoView({ behavior: "smooth", block: "nearest" });
                }
              });
            }
          }

          return;
        }

        if (rpcRow.result === "already_present") {
          showScanNotice(`${normalizedReturnedTrailer} was already checked.`, "warning");
          return;
        }

        if (rpcRow.result === "unexpected") {
          showScanNotice(`${normalizedReturnedTrailer} is not expected in this Stock Check.`, "error");
          return;
        }

        showScanNotice("Unexpected response from server.", "error");
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unable to mark trailer as present.";
        showScanNotice(message, "error");
      } finally {
        setIsMarking(false);
        setActiveMarkingTrailer(null);
      }
    },
    [isMarking, items, openStockCheck, showScanNotice],
  );

  const handleScanSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const normalized = normalizeTrailerNumber(scanValue);
    if (!normalized) {
      setScanValue("");
      setScanNotice(null);
      if (scanInputRef.current) {
        scanInputRef.current.focus();
      }
      return;
    }

    await markTrailerPresent(normalized, "scan");

    setScanValue("");
    if (scanInputRef.current) {
      scanInputRef.current.focus();
    }
  };

  const handleMarkPresentClick = async (item: StockCheckItem) => {
    const trailerNumber = normalizeTrailerNumber(item.trailer_number ?? "");
    if (!trailerNumber) {
      showScanNotice("Trailer number is missing for this row.", "warning");
      return;
    }

    await markTrailerPresent(trailerNumber, "button");
  };

  const markTrailerMissing = useCallback(
    async (trailerNumber: string) => {
      if (!openStockCheck?.id || !isOpenStockCheckStatus(openStockCheck.status) || !workingOpenSessionRef.current) {
        showScanNotice("No active stock check found. Refresh the page and try again.", "error");
        return;
      }

      const normalizedTrailerNumber = normalizeTrailerNumber(trailerNumber);
      if (!normalizedTrailerNumber) {
        return;
      }

      if (isMarking) {
        showScanNotice("Another trailer is being processed. Please wait.", "info");
        return;
      }

      setIsMarking(true);
      setActiveMarkingTrailer(normalizedTrailerNumber);
      setPageError(null);

      try {
        const operatorName = await resolveOperatorName();

        const { data, error } = await supabase.rpc("mark_compound_stock_check_missing", {
          p_stock_check_id: openStockCheck.id,
          p_trailer_number: normalizedTrailerNumber,
          p_checked_by: operatorName,
        });

        if (error) {
          throw new Error(mapMarkMissingErrorMessage(error.message));
        }

        const rpcRow = extractMarkMissingRpcRow(data);
        if (!rpcRow) {
          throw new Error("No response was returned. Please try again.");
        }

        const normalizedReturnedTrailer = normalizeTrailerNumber(rpcRow.trailer_number);
        const nowIso = new Date().toISOString();

        if (rpcRow.result === "already_missing") {
          showScanNotice(`${normalizedReturnedTrailer} was already marked missing.`, "warning");
          return;
        }

        if (rpcRow.result !== "marked_missing") {
          showScanNotice("Unexpected response from server.", "error");
          return;
        }

        const targetItem = items.find((item) => normalizeTrailerNumber(item.trailer_number ?? "") === normalizedReturnedTrailer);

        setItems((currentItems) =>
          currentItems.map((item) => {
            const isSameItemById = rpcRow.stock_check_item_id ? item.id === rpcRow.stock_check_item_id : false;
            const isSameItemByTrailer = normalizeTrailerNumber(item.trailer_number ?? "") === normalizedReturnedTrailer;

            if (!isSameItemById && !isSameItemByTrailer) {
              return item;
            }

            return {
              ...item,
              physically_present: false,
              discrepancy_type: "missing",
              checked_at: nowIso,
              checked_by: operatorName,
            };
          }),
        );

        setOpenStockCheck((currentCheck) => {
          if (!currentCheck) {
            return currentCheck;
          }

          return {
            ...currentCheck,
            expected_total: rpcRow.expected_total ?? currentCheck.expected_total,
            checked_total: rpcRow.checked_total ?? currentCheck.checked_total,
            present_total: rpcRow.present_total ?? currentCheck.present_total,
            missing_total: rpcRow.missing_total ?? currentCheck.missing_total,
          };
        });
        setRemainingTotal(Math.max(rpcRow.remaining_total ?? 0, 0));

        await logTrailerEvent({
          trailerId: targetItem?.trailer_id ?? null,
          trailerNumber: normalizedReturnedTrailer,
          eventType: "stock_check_mark_missing",
          description: "Trailer marked as missing during stock check.",
          previousValue: {
            physically_present: targetItem?.physically_present ?? null,
            checked_at: targetItem?.checked_at ?? null,
            checked_by: targetItem?.checked_by ?? null,
          },
          newValue: {
            stock_check_id: openStockCheck.id,
            physically_present: false,
            checked_at: nowIso,
            checked_by: operatorName,
          },
          sourceModule: "stock_check",
          performedBy: operatorName,
        });

        showScanNotice(`${normalizedReturnedTrailer} marked as missing.`, "success");
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unable to mark trailer as missing.";
        showScanNotice(message, "error");
      } finally {
        setIsMarking(false);
        setActiveMarkingTrailer(null);
      }
    },
    [isMarking, items, openStockCheck, showScanNotice],
  );

  const handleMarkMissingClick = async (item: StockCheckItem) => {
    const trailerNumber = normalizeTrailerNumber(item.trailer_number ?? "");
    if (!trailerNumber) {
      showScanNotice("Trailer number is missing for this row.", "warning");
      return;
    }

    await markTrailerMissing(trailerNumber);
  };

  const openLoadStatusChange = async (item: StockCheckItem) => {
    if (!item.trailer_id) {
      showScanNotice("This trailer cannot be changed because it has no linked trailer record.", "warning");
      return;
    }

    const currentStatus = getLoadStatusValue(item.system_load_status);
    if (!currentStatus) {
      showScanNotice("Load status must be Empty or Loaded to use this action.", "warning");
      return;
    }

    const newStatus: TrailerLoadStatus = currentStatus === "empty" ? "loaded" : "empty";
    let originalLoadDetails = emptyStockCheckLoadDetails();

    if (newStatus === "loaded") {
      const { data } = await supabase
        .from("trailers")
        .select("consignee, customer, load_description, container_number, notes")
        .eq("id", item.trailer_id)
        .maybeSingle();
      originalLoadDetails = trailerRowToStockCheckLoadDetails(data);
    }

    setPendingLoadStatusChange({
      stockCheckItemId: item.id,
      trailerId: item.trailer_id,
      trailerNumber: item.trailer_number ?? "Unknown",
      currentStatus,
      newStatus,
      loadDetails: { ...originalLoadDetails },
      originalLoadDetails,
    });
  };

  const openPositionChange = (item: StockCheckItem) => {
    if (!item.trailer_id) {
      showScanNotice("This trailer cannot be changed because it has no linked trailer record.", "warning");
      return;
    }

    if (!canChangeStockCheckPosition(item)) {
      showScanNotice("Bay assignment remains in Waiting for Compound. Stock Check cannot allocate a position.", "warning");
      return;
    }

    const currentSystemPosition = formatStockCheckExpectedPosition(item.expected_position);
    const expectedPosition = formatStockCheckExpectedPosition(item.expected_position);

    setPendingPositionChange({
      stockCheckItemId: item.id,
      trailerNumber: item.trailer_number ?? "Unknown",
      currentSystemPosition,
      expectedPosition,
      enteredPosition: "",
    });
  };

  const handleConfirmLoadStatusChange = async () => {
    if (!pendingLoadStatusChange) {
      return;
    }

    if (!openStockCheck?.id) {
      showScanNotice("Stock check not found. Refresh the page and try again.", "error");
      setPendingLoadStatusChange(null);
      return;
    }

    const targetItem = items.find((item) => item.id === pendingLoadStatusChange.stockCheckItemId);
    if (!targetItem) {
      showScanNotice("Stock check item not found. Refresh and try again.", "error");
      setPendingLoadStatusChange(null);
      return;
    }

    if (!targetItem.trailer_id) {
      showScanNotice("This trailer cannot be changed because it has no linked trailer record.", "warning");
      setPendingLoadStatusChange(null);
      return;
    }

    if (isChangingLoadStatus) {
      return;
    }

    setIsChangingLoadStatus(true);
    setActiveLoadStatusItemId(pendingLoadStatusChange.stockCheckItemId);
    setPageError(null);

    try {
      const operatorName = await resolveOperatorName();
      const loadDetailsPayload =
        pendingLoadStatusChange.newStatus === "loaded"
          ? buildStockCheckLoadDetailsPayload(
              pendingLoadStatusChange.loadDetails,
              pendingLoadStatusChange.originalLoadDetails,
            )
          : {};
      const hasLoadDetails = Object.keys(loadDetailsPayload).length > 0;

      const { data, error } = await supabase.rpc("correct_stock_check_trailer_load_status", {
        p_stock_check_id: openStockCheck.id,
        p_stock_check_item_id: pendingLoadStatusChange.stockCheckItemId,
        p_expected_current: pendingLoadStatusChange.currentStatus === "empty" ? "Empty" : "Loaded",
        p_new_load_status: pendingLoadStatusChange.newStatus === "empty" ? "Empty" : "Loaded",
        p_reason: "Stock Check physical observation",
        p_performed_by: operatorName,
        ...(hasLoadDetails ? { p_load_details: loadDetailsPayload } : {}),
      });

      if (error) {
        throw new Error(mapChangeLoadStatusErrorMessage(error.message));
      }

      const rpcRow = extractChangeLoadStatusRpcRow(data);
      if (!rpcRow) {
        throw new Error("No response was returned. Please try again.");
      }

      setItems((currentItems) =>
        currentItems.map((item) => {
          if (item.id !== rpcRow.stock_check_item_id) {
            return item;
          }

          return {
            ...item,
            system_load_status: rpcRow.new_load_status,
            discrepancy_type: rpcRow.discrepancy_type,
            resolution_status: rpcRow.resolution_status ?? item.resolution_status,
          };
        }),
      );

      const beforeLabel = getLoadStatusLabel(rpcRow.previous_load_status);
      const afterLabel = getLoadStatusLabel(rpcRow.new_load_status);

      setActionNotice(`${normalizeTrailerNumber(rpcRow.trailer_number)} changed from ${beforeLabel} to ${afterLabel}.`);
      showScanNotice("Operational correction applied.", "info");
      setPendingLoadStatusChange(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to change trailer load status.";
      showScanNotice(message, "error");
    } finally {
      setIsChangingLoadStatus(false);
      setActiveLoadStatusItemId(null);
    }
  };

  const handleConfirmPositionChange = async (newPositionInput: string) => {
    if (!pendingPositionChange) {
      return;
    }

    const trimmedPosition = newPositionInput.trim().toUpperCase();
    if (!trimmedPosition) {
      showScanNotice("New actual position is required.", "warning");
      return;
    }

    if (!openStockCheck?.id) {
      showScanNotice("Stock check not found. Refresh the page and try again.", "error");
      setPendingPositionChange(null);
      return;
    }

    const targetItem = items.find((item) => item.id === pendingPositionChange.stockCheckItemId);
    if (!targetItem) {
      showScanNotice("Stock check item not found. Refresh and try again.", "error");
      setPendingPositionChange(null);
      return;
    }

    if (!targetItem.trailer_id) {
      showScanNotice("This trailer cannot be changed because it has no linked trailer record.", "warning");
      setPendingPositionChange(null);
      return;
    }

    if (!canChangeStockCheckPosition(targetItem)) {
      showScanNotice("Bay assignment remains in Waiting for Compound. Stock Check cannot allocate a position.", "warning");
      setPendingPositionChange(null);
      return;
    }

    if (isChangingPosition) {
      return;
    }

    setIsChangingPosition(true);
    setActivePositionItemId(pendingPositionChange.stockCheckItemId);
    setPageError(null);

    try {
      const operatorName = await resolveOperatorName();

      const { data, error } = await supabase.rpc("change_stock_check_trailer_position", {
        p_stock_check_id: openStockCheck.id,
        p_stock_check_item_id: pendingPositionChange.stockCheckItemId,
        p_new_position: trimmedPosition,
        p_changed_by: operatorName,
      });

      if (error) {
        throw new Error(mapChangePositionErrorMessage(error.message));
      }

      const rpcRow = extractChangePositionRpcRow(data);
      if (!rpcRow) {
        throw new Error("No response was returned. Please try again.");
      }

      if (rpcRow.trailer_id) {
        await syncTrailerCurrentOperationalState(supabase, rpcRow.trailer_id, { intent: "place_on_compound" });
      }

      setItems((currentItems) =>
        currentItems.map((item) => {
          if (item.id !== rpcRow.stock_check_item_id) {
            return item;
          }

          return {
            ...item,
            actual_position: rpcRow.new_position,
            discrepancy_type: rpcRow.discrepancy_type,
            resolution_status: rpcRow.resolution_status ?? item.resolution_status,
          };
        }),
      );

      const previousPosition = normalizePositionDisplay(rpcRow.previous_position);
      const newPosition = normalizePositionDisplay(rpcRow.new_position);
      const trailerNumber = normalizeTrailerNumber(rpcRow.trailer_number);

      if (previousPosition === newPosition) {
        setActionNotice(`${trailerNumber} position confirmed as ${newPosition}.`);
      } else {
        setActionNotice(`${trailerNumber} moved from ${previousPosition} to ${newPosition}.`);
      }

      await logTrailerEvent({
        trailerId: rpcRow.trailer_id,
        trailerNumber: rpcRow.trailer_number,
        eventType: "stock_check_change_position",
        description: "Compound position changed from stock check reconciliation.",
        previousValue: {
          stock_check_id: openStockCheck.id,
          stock_check_item_id: rpcRow.stock_check_item_id,
          compound_position: rpcRow.previous_position,
        },
        newValue: {
          stock_check_id: openStockCheck.id,
          stock_check_item_id: rpcRow.stock_check_item_id,
          compound_position: rpcRow.new_position,
          discrepancy_type: rpcRow.discrepancy_type,
          resolution_status: rpcRow.resolution_status,
        },
        sourceModule: "stock_check",
        performedBy: operatorName,
      });

      try {
        await createTrailerActivity({
          trailerId: rpcRow.trailer_id,
          trailerNumber: rpcRow.trailer_number,
          eventType: "compound_position_changed",
          eventTitle: "Compound position changed",
          eventDescription: "Compound position changed from stock check reconciliation.",
          sourceModule: "stock_check",
          sourceRecordId: rpcRow.stock_check_item_id,
          previousCompoundPosition: rpcRow.previous_position,
          newCompoundPosition: rpcRow.new_position,
          metadata: {
            stock_check_id: openStockCheck.id,
            stock_check_item_id: rpcRow.stock_check_item_id,
            discrepancy_type: rpcRow.discrepancy_type,
            resolution_status: rpcRow.resolution_status,
          },
          performedBy: operatorName,
        });
      } catch (activityError) {
        console.error("Unable to log trailer activity for stock check position change:", activityError);
      }

      showScanNotice("Operational position correction applied.", "info");
      setPendingPositionChange(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to change trailer position.";
      showScanNotice(message, "error");
    } finally {
      setIsChangingPosition(false);
      setActivePositionItemId(null);
    }
  };

  const reviewDiscrepancyItems = useMemo(
    () => items.filter((item) => isStockCheckDiscrepancyItem(item) || Boolean(item.resolution_action?.trim())),
    [items],
  );

  const prefixOptions = useMemo(() => {
    const prefixes = new Set<string>();
    items.forEach((item) => {
      const prefix = extractStockCheckTrailerPrefix(item.trailer_number);
      if (prefix) {
        prefixes.add(prefix);
      }
    });

    return [
      { value: "all", label: "All prefixes" },
      ...Array.from(prefixes)
        .sort((left, right) => left.localeCompare(right, undefined, { sensitivity: "base" }))
        .map((prefix) => ({ value: prefix, label: prefix })),
    ];
  }, [items]);

  const workingItems = useMemo(
    () => (openStockCheck?.status === "in_progress" ? items.filter(isVisibleOpenStockCheckWorkingItem) : items),
    [items, openStockCheck?.status],
  );

  const workingFilterCounts = useMemo(() => countStockCheckWorkingFilters(workingItems), [workingItems]);
  const investigationSummary = useMemo(() => buildStockCheckInvestigationSummary(workingItems), [workingItems]);

  const filteredSortedItems = useMemo(
    () =>
      filterStockCheckWorkingItems(workingItems, {
        statusFilter: workingFilter,
        searchTerm,
        prefixFilter,
      }),
    [prefixFilter, searchTerm, workingFilter, workingItems],
  );

  const missingPrintItems = useMemo(
    () =>
      selectStockCheckPrintItems(workingItems, {
        printKind: "missing",
        statusFilter: workingFilter,
      }),
    [workingFilter, workingItems],
  );

  const currentPrintItems = useMemo(
    () =>
      selectStockCheckPrintItems(workingItems, {
        printKind: "current",
        statusFilter: workingFilter,
        searchTerm,
        prefixFilter,
      }),
    [prefixFilter, searchTerm, workingFilter, workingItems],
  );

  const activePrintItems = printKind === "missing" ? missingPrintItems : currentPrintItems;
  const printRows = useMemo(
    () => buildStockCheckPrintRows(activePrintItems, trailerPrintDetails),
    [activePrintItems, trailerPrintDetails],
  );
  const printedAt = formatDateTime(new Date().toISOString());

  const requestStockCheckPrint = (kind: StockCheckPrintKind) => {
    setPrintKind(kind);
    setPrintRequestId((current) => current + 1);
  };

  useEffect(() => {
    if (printRequestId === 0) {
      return;
    }

    const frame = window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const printRoot = document.getElementById("print-report-root");
        if (!printRoot || printRoot.childElementCount === 0) {
          window.alert("Print report is not ready yet. Please try again.");
          return;
        }

        window.print();
      });
    });

    return () => window.cancelAnimationFrame(frame);
  }, [printRequestId]);

  const stats = useMemo(() => {
    const expected = openStockCheck?.expected_total ?? 0;
    const checked = openStockCheck?.checked_total ?? 0;
    const remaining = Math.max(remainingTotal ?? expected - checked, 0);
    const wrongPosition = openStockCheck?.wrong_position_total ?? 0;
    const wrongStatus = openStockCheck?.wrong_status_total ?? 0;

    const resolution = recountStockCheckResolutionTotals(items);
    return {
      expected,
      checked,
      remaining,
      wrongPosition,
      wrongStatus,
      resolved: resolution.resolved_total,
      unresolved: resolution.unresolved_total,
    };
  }, [items, openStockCheck, remainingTotal]);

  const showResumeClosePrompt = shouldPromptResumeOrCloseOpenSession({
    openStockCheck,
    isWorkingOpenSession,
  });
  const canMutateOpenCheck = Boolean(
    openStockCheck && isOpenStockCheckStatus(openStockCheck.status) && isWorkingOpenSession,
  );
  const showWorkingSurface = Boolean(openStockCheck) && !showResumeClosePrompt;
  const showIdleStart = shouldOfferStartStockCheck({ isLoading, openStockCheck, pageError });
  const isStaleOpenSession = Boolean(
    openStockCheck && isStockCheckFromPriorOperationalDay(openStockCheck.started_at),
  );

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Compound"
        title="Compound Stock Check"
        description="Validate expected compound trailers against physical presence using a single operational stock check snapshot."
        action={
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleRefresh()}
              disabled={isLoading || isRefreshing || isStarting}
              className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <RotateCw className={`h-4 w-4 ${isRefreshing ? "animate-spin" : ""}`} />
              {isRefreshing ? "Refreshing..." : "Refresh"}
            </button>
            {showIdleStart ? (
              <button
                type="button"
                onClick={() => void handleStartStockCheck()}
                disabled={isStarting || isLoading}
                className="rounded-2xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isStarting ? "Starting..." : "Start Stock Check"}
              </button>
            ) : null}
            {openStockCheck && isOpenStockCheckStatus(openStockCheck.status) ? (
              <button
                type="button"
                onClick={() => void handleCloseStockCheck(openStockCheck)}
                disabled={isCancelling || isLoading || isStarting}
                className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-800 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isCancelling ? "Closing..." : "Close Stock Check"}
              </button>
            ) : null}
          </div>
        }
      />

      {pageError ? (
        <AlertCard title="Unable to load stock check" description={pageError} tone="critical" />
      ) : null}

      {actionNotice ? (
        <AppCard className="border border-emerald-200 bg-emerald-50">
          <div className="px-4 py-3 text-sm text-emerald-800">{actionNotice}</div>
        </AppCard>
      ) : null}

      {isLoading ? <LoadingState label="Loading compound stock check..." /> : null}

      {!isLoading && !showWorkingSurface ? (
        <>
          {showIdleStart ? (
          <EmptyState
            title="No stock check is currently in progress"
            description="Start a stock check to capture the current expected trailers in compound and begin scanning trailer numbers."
            action={
              <button
                type="button"
                onClick={() => void handleStartStockCheck()}
                disabled={isStarting}
                className="rounded-2xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isStarting ? "Starting..." : "Start Stock Check"}
              </button>
            }
          />
          ) : null}

          {showResumeClosePrompt && openStockCheck ? (
            <AppCard className={isStaleOpenSession ? "border border-amber-200 bg-amber-50/60" : undefined}>
              <div className="p-5 md:p-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">Open session</p>
                    <h2 className="mt-1 text-xl font-semibold text-slate-950">
                      Stock Check started {formatDateTime(openStockCheck.started_at)}
                    </h2>
                    <p className="mt-2 text-sm text-slate-600">
                      {isStaleOpenSession
                        ? "This Stock Check started on a previous operational day. Resume it to continue, or close it to start a new check from current Compound inventory."
                        : "An in-progress Stock Check is already open. Resume it to continue scanning, or close it to start a new check."}
                    </p>
                    <p className="mt-2 font-mono text-xs text-slate-500">{openStockCheck.id}</p>
                  </div>
                  <span className={`inline-flex rounded-full border px-3 py-1.5 text-xs font-semibold ${getStatusBadgeClassName(openStockCheck.status)}`}>
                    {formatStatusLabel(openStockCheck.status).toUpperCase()}
                  </span>
                </div>
                <div className="mt-5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleResumeOpenStockCheck()}
                    disabled={isRefreshing || isCancelling}
                    className="rounded-2xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {isRefreshing ? "Opening..." : "Resume"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCloseStockCheck(openStockCheck)}
                    disabled={isCancelling || isRefreshing}
                    className="rounded-2xl border border-rose-200 bg-white px-4 py-2 text-sm font-semibold text-rose-800 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {isCancelling ? "Closing..." : "Close Stock Check"}
                  </button>
                </div>
              </div>
            </AppCard>
          ) : null}

          <AppCard>
            <div className="p-5 md:p-6">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-lg font-semibold text-slate-950">Recent Stock Checks</h2>
                <span className="text-xs font-semibold uppercase tracking-[0.22em] text-slate-500">Last 10</span>
              </div>

              {recentChecks.length === 0 ? (
                <p className="mt-4 text-sm text-slate-500">No previous stock checks found.</p>
              ) : (
                <div className="mt-4 overflow-x-auto">
                  <table className="min-w-full text-left text-sm text-slate-700">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs uppercase tracking-[0.2em] text-slate-500">
                        <th className="px-2 py-3 font-semibold">Date</th>
                        <th className="px-2 py-3 font-semibold">Started By</th>
                        <th className="px-2 py-3 font-semibold">Ended At</th>
                        <th className="px-2 py-3 font-semibold">Expected</th>
                        <th className="px-2 py-3 font-semibold">Checked</th>
                        <th className="px-2 py-3 font-semibold">Found</th>
                        <th className="px-2 py-3 font-semibold">Not Found</th>
                        <th className="px-2 py-3 font-semibold">Unexpected</th>
                        <th className="px-2 py-3 font-semibold">Position</th>
                        <th className="px-2 py-3 font-semibold">Status Mismatch</th>
                        <th className="px-2 py-3 font-semibold">Status</th>
                        <th className="px-2 py-3 font-semibold">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recentChecks.map((row) => (
                        <tr key={row.id} className="border-b border-slate-100 align-top last:border-b-0">
                          <td className="px-2 py-3">{formatDateTime(row.started_at)}</td>
                          <td className="px-2 py-3">{row.started_by ?? "-"}</td>
                          <td className="px-2 py-3">{formatDateTime(stockCheckEndedAt(row))}</td>
                          <td className="px-2 py-3">{row.expected_total ?? 0}</td>
                          <td className="px-2 py-3">{row.checked_total ?? 0}</td>
                          <td className="px-2 py-3">{row.present_total ?? 0}</td>
                          <td className="px-2 py-3">{row.missing_total ?? 0}</td>
                          <td className="px-2 py-3">{row.unexpected_total ?? 0}</td>
                          <td className="px-2 py-3">{row.wrong_position_total ?? 0}</td>
                          <td className="px-2 py-3">{row.wrong_status_total ?? 0}</td>
                          <td className="px-2 py-3">
                            <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold ${getStatusBadgeClassName(row.status)}`}>
                              {formatStatusLabel(row.status)}
                            </span>
                          </td>
                          <td className="px-2 py-3">
                            <div className="flex flex-wrap gap-1.5">
                              {(row.status === "in_progress" || row.status === "completed" || row.status === "cancelled") ? (
                                <button
                                  type="button"
                                  onClick={() => void handleReviewStockCheck(row)}
                                  disabled={isRefreshing || isMarking || isChangingLoadStatus}
                                  className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
                                >
                                  Review
                                </button>
                              ) : null}
                              <Link
                                href={`/dashboard/compound/stock-check/summary?stockCheckId=${row.id}`}
                                className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                              >
                                Summary
                              </Link>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </AppCard>
        </>
      ) : null}

      {!isLoading && showWorkingSurface && openStockCheck ? (
        <>
          <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Expected" value={String(investigationSummary.expected || stats.expected)} />
            <StatCard label="Checked" value={String(stats.checked)} />
            <StatCard
              label="Found"
              value={String(investigationSummary.found)}
              detail="Expected and confirmed"
              selected={workingFilter === "present"}
              onSelect={() => setWorkingFilter(stockCheckWorkingFilterForKpi("found"))}
              accentClassName={workingFilter === "present" ? "from-emerald-500 to-emerald-400" : "from-cyan-400/24 to-emerald-400/8"}
            />
            <StatCard
              label="Remaining"
              value={String(stats.remaining)}
              detail="Pending Check"
              selected={workingFilter === "pending"}
              onSelect={() => setWorkingFilter(stockCheckWorkingFilterForKpi("remaining"))}
            />
            <StatCard
              label="Not Found"
              value={String(investigationSummary.notFound)}
              detail="Expected but not confirmed"
              selected={workingFilter === "not_found"}
              onSelect={() => setWorkingFilter(stockCheckWorkingFilterForKpi("missing"))}
              accentClassName="from-rose-500 to-rose-400"
            />
            <StatCard
              label="Unexpected"
              value={String(investigationSummary.unexpected)}
              detail="Found but not expected"
              selected={workingFilter === "unexpected"}
              onSelect={() => setWorkingFilter(stockCheckWorkingFilterForKpi("unexpected"))}
              accentClassName="from-amber-500 to-amber-400"
            />
            <StatCard label="Position Mismatch" value={String(stats.wrongPosition)} />
            <StatCard label="Status Mismatch" value={String(stats.wrongStatus)} />
            <StatCard label="Resolved" value={String(stats.resolved)} />
            <StatCard label="Unresolved" value={String(stats.unresolved)} />
          </section>

          <AppCard>
            <div className="p-5 md:p-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <dl className="grid gap-x-6 gap-y-3 text-sm text-slate-700 sm:grid-cols-2">
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">Session ID</dt>
                    <dd className="mt-1 break-all font-mono text-xs text-slate-900">{openStockCheck.id}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">Started At</dt>
                    <dd className="mt-1 text-slate-900">{formatDateTime(openStockCheck.started_at)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">Started By</dt>
                    <dd className="mt-1 text-slate-900">{openStockCheck.started_by ?? "-"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">Ended At</dt>
                    <dd className="mt-1 text-slate-900">{formatDateTime(stockCheckEndedAt(openStockCheck))}</dd>
                  </div>
                </dl>
                <div className="flex flex-col items-end gap-2">
                  <span className={`inline-flex rounded-full border px-3 py-1.5 text-xs font-semibold ${getStatusBadgeClassName(openStockCheck.status)}`}>
                    {formatStatusLabel(openStockCheck.status).toUpperCase()}
                  </span>
                  {canMutateOpenCheck ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleCloseStockCheck(openStockCheck)}
                        disabled={isCancelling}
                        className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {isCancelling ? "Closing..." : "Close Stock Check"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCompleteStockCheck(openStockCheck)}
                        disabled={isCompleting || isCancelling}
                        className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {isCompleting ? "Completing..." : "Complete Stock Check"}
                      </button>
                    </>
                  ) : null}
                  <Link
                    href={`/dashboard/compound/stock-check/summary?stockCheckId=${openStockCheck.id}`}
                    className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Open Summary View
                  </Link>
                </div>
              </div>
              <p className="mt-4 text-sm text-slate-600">Operational correction mode: Empty/Loaded uses the protected load-status correction. Position changes never assign a bay to Awaiting Position trailers.</p>
            </div>
          </AppCard>

          {canMutateOpenCheck ? (
          <AppCard>
            <div className="p-5 md:p-6">
              <h2 className="text-base font-semibold text-slate-950">Quick Trailer Check</h2>
              <p className="mt-1 text-sm text-slate-500">Search trailer numbers continuously using barcode scanner input or keyboard.</p>
              <button
                type="button"
                onClick={() => {
                  setResolveItem(null);
                  setUnexpectedDialogOpen(true);
                }}
                className="mt-3 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white"
              >
                + Unexpected Trailer
              </button>

              <form onSubmit={handleScanSubmit} className="mt-4">
                <input
                  ref={scanInputRef}
                  value={scanValue}
                  onChange={(event) => setScanValue(event.target.value.toUpperCase())}
                  placeholder="Enter or scan trailer number"
                  disabled={isMarking}
                  aria-label="Enter or scan trailer number"
                  className="w-full rounded-2xl border-2 border-emerald-200 bg-white px-4 py-3 text-base font-semibold tracking-[0.04em] text-slate-900 outline-none transition focus:border-emerald-400"
                />
              </form>

              {scanNotice ? (
                <p
                  aria-live="polite"
                  className={`mt-3 text-sm font-medium ${
                    scanNoticeTone === "success"
                      ? "text-emerald-700"
                      : scanNoticeTone === "error"
                        ? "text-rose-700"
                        : scanNoticeTone === "warning"
                          ? "text-amber-700"
                          : "text-slate-700"
                  }`}
                >
                  {scanNotice}
                </p>
              ) : null}
            </div>
          </AppCard>
          ) : (
            <AppCard>
              <div className="px-4 py-3 text-sm text-slate-600">This historical Stock Check is read-only.</div>
            </AppCard>
          )}

          <AppCard>
            <div className="p-5 md:p-6">
              <h2 className="text-lg font-semibold text-slate-950">Expected Trailers</h2>
              <p className="mt-1 text-sm text-slate-500">Expected trailers currently in compound using operational stock check rules.</p>

              <div className="mt-4 flex flex-wrap items-center gap-2">
                {STOCK_CHECK_WORKING_FILTER_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={workingFilter === option.value}
                    onClick={() => setWorkingFilter(option.value)}
                    className={`rounded-full px-4 py-2 text-sm font-semibold transition ${
                      workingFilter === option.value
                        ? option.value === "not_found"
                          ? "bg-rose-700 text-white"
                          : option.value === "unexpected"
                            ? "bg-amber-600 text-white"
                            : "bg-slate-900 text-white"
                        : "border border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
                    }`}
                  >
                    {formatStockCheckWorkingFilterOptionLabel(option.value, workingFilterCounts[option.value])}
                  </button>
                ))}
                <div className="ml-auto flex flex-wrap gap-2">
                  <PrintButton
                    label="Print Missing Trailers"
                    disabled={missingPrintItems.length === 0}
                    className="!border-rose-700 !bg-rose-700 !text-white hover:!bg-rose-600"
                    onPrint={() => requestStockCheckPrint("missing")}
                  />
                  <PrintButton
                    label={stockCheckPrintButtonLabel(workingFilter)}
                    disabled={filteredSortedItems.length === 0}
                    className="!border-cyan-700 !bg-cyan-700 !text-white hover:!bg-cyan-600"
                    onPrint={() => requestStockCheckPrint("current")}
                  />
                </div>
              </div>

              <div className="mt-4 grid gap-3 md:grid-cols-[1fr_16rem_auto] md:items-end">
                <label className="text-sm font-semibold text-slate-900" htmlFor="stockCheckSearch">
                  Search
                  <input
                    id="stockCheckSearch"
                    value={searchTerm}
                    onChange={(event) => setSearchTerm(event.target.value.toUpperCase())}
                    placeholder="Trailer, position, status"
                    className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-cyan-500"
                  />
                </label>

                <label className="text-sm font-semibold text-slate-900" htmlFor="stockCheckPrefix">
                  Prefix
                  <select
                    id="stockCheckPrefix"
                    value={prefixFilter}
                    onChange={(event) => setPrefixFilter(event.target.value)}
                    className="mt-2 h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-cyan-500"
                  >
                    {prefixOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>

                <p className="text-sm font-semibold text-slate-700">
                  {filteredSortedItems.length} shown · {STOCK_CHECK_WORKING_FILTER_LABELS[workingFilter]}
                </p>
              </div>

              {filteredSortedItems.length === 0 ? (
                <p className="mt-4 text-sm text-slate-500">
                  {workingFilter === "all" && !searchTerm.trim() && prefixFilter === "all"
                    ? "No expected trailers were loaded for this stock check."
                    : "No trailers match the current Stock Check filter."}
                </p>
              ) : (
                <div className="mt-4 overflow-x-auto">
                  <table className="min-w-full text-left text-sm text-slate-700">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs uppercase tracking-[0.2em] text-slate-500">
                        <th className="px-2 py-3 font-semibold">Trailer Number</th>
                        <th className="px-2 py-3 font-semibold">Compound Position</th>
                        <th className="px-2 py-3 font-semibold">Load Status</th>
                        <th className="px-2 py-3 font-semibold">Trailer Type</th>
                        <th className="px-2 py-3 font-semibold">Customer / Consignee</th>
                        <th className="px-2 py-3 font-semibold">Operational Status</th>
                        <th className="px-2 py-3 font-semibold">Result</th>
                        <th className="px-2 py-3 font-semibold">Time Checked</th>
                        <th className="px-2 py-3 font-semibold">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredSortedItems.map((item) => {
                        const normalizedItemTrailer = normalizeTrailerNumber(item.trailer_number ?? "");
                        const investigationResult = getStockCheckInvestigationResult(item);
                        const isPresent = item.physically_present === true;
                        const isMissing = item.physically_present === false;
                        const isCurrentAction = isMarking && activeMarkingTrailer === normalizedItemTrailer;
                        const isHighlighted = highlightedItemId === item.id;
                        const canChangePosition = canChangeStockCheckPosition(item);
                        const trailerDetails = item.trailer_id ? trailerPrintDetails.get(item.trailer_id) : undefined;
                        const customerLabel = trailerDetails?.customer?.trim() || "-";
                        const consigneeLabel = trailerDetails?.consignee?.trim() || "";
                        const trailerTypeLabel = trailerDetails?.trailer_type?.trim() || "-";

                        return (
                        <tr
                          key={item.id}
                          id={`stock-check-item-${item.id}`}
                          ref={(element) => {
                            tableRowRefs.current[item.id] = element;
                          }}
                          className={`border-b border-slate-100 align-top transition-colors last:border-b-0 ${stockCheckInvestigationRowClassName(investigationResult)} ${
                            investigationResult === "not_found" ? "border-l-4 border-l-rose-600" : ""
                          } ${investigationResult === "unexpected" ? "border-l-4 border-l-amber-500" : ""} ${
                            isHighlighted ? "ring-2 ring-emerald-300" : ""
                          }`}
                        >
                          <td className="px-2 py-3 font-semibold text-slate-900">{item.trailer_number ?? "-"}</td>
                          <td className="px-2 py-3">
                            <div className="space-y-2">
                              <div className="text-xs text-slate-500">Expected Position</div>
                              <div className="font-semibold text-slate-900">{formatStockCheckExpectedPosition(item.expected_position)}</div>
                              <div className="text-xs text-slate-500">Actual Position</div>
                              <div className="font-medium text-slate-800">{normalizePositionDisplay(item.actual_position)}</div>
                              {isPositionResolved(item) ? (
                                <span className="inline-flex rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800">
                                  Position Resolved
                                </span>
                              ) : null}
                              {item.trailer_id && canChangePosition ? (
                                <button
                                  type="button"
                                  onClick={() => openPositionChange(item)}
                                  disabled={isChangingPosition || isChangingLoadStatus || isMarking || !canMutateOpenCheck}
                                  aria-label={`Change position for trailer ${item.trailer_number ?? "unknown"}`}
                                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
                                >
                                  {activePositionItemId === item.id && isChangingPosition ? "Changing..." : "Change Position"}
                                </button>
                              ) : null}
                            </div>
                          </td>
                          <td className="px-2 py-3">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold ${getLoadStatusBadgeClassName(item.system_load_status)}`}>
                                {getLoadStatusLabel(item.system_load_status)}
                              </span>
                              {item.trailer_id ? (
                                <button
                                  type="button"
                                  onClick={() => void openLoadStatusChange(item)}
                                  disabled={isChangingLoadStatus || isMarking || isChangingPosition || !canMutateOpenCheck}
                                  aria-label={`Change load status for trailer ${item.trailer_number ?? "unknown"}`}
                                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
                                >
                                  {activeLoadStatusItemId === item.id && isChangingLoadStatus ? "Changing..." : "Change"}
                                </button>
                              ) : null}
                            </div>
                          </td>
                          <td className="px-2 py-3">{trailerTypeLabel}</td>
                          <td className="px-2 py-3">
                            <div className="font-medium text-slate-900">{customerLabel}</div>
                            {consigneeLabel ? <div className="mt-1 text-xs text-slate-500">{consigneeLabel}</div> : null}
                          </td>
                          <td className="px-2 py-3">{formatStatusLabel(item.system_operational_status)}</td>
                          <td className="px-2 py-3">
                            <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold ${stockCheckInvestigationResultBadgeClassName(investigationResult)}`}>
                              {formatStockCheckInvestigationResultLabel(item)}
                            </span>
                          </td>
                          <td className="px-2 py-3">{formatDateTime(item.checked_at)}</td>
                          <td className="px-2 py-3">
                            <div className="flex flex-wrap items-center gap-2">
                              {!isPresent ? (
                                <button
                                  type="button"
                                  onClick={() => void handleMarkPresentClick(item)}
                                  disabled={isMarking || isChangingPosition || !canMutateOpenCheck}
                                  aria-label={`Mark trailer ${item.trailer_number ?? "unknown"} as found`}
                                  className="rounded-xl border border-emerald-200 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-60"
                                >
                                  {isCurrentAction ? "Marking..." : "Mark Found"}
                                </button>
                              ) : null}
                              {!isMissing ? (
                                <button
                                  type="button"
                                  onClick={() => void handleMarkMissingClick(item)}
                                  disabled={isMarking || isChangingPosition || !canMutateOpenCheck}
                                  aria-label={`Mark trailer ${item.trailer_number ?? "unknown"} as missing`}
                                  className="rounded-xl border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-800 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60"
                                >
                                  {isCurrentAction ? "Marking..." : "Mark Missing"}
                                </button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      )})}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </AppCard>

          <AppCard>
            <div className="p-5 md:p-6">
              <h2 className="text-lg font-semibold text-slate-950">Review Discrepancies</h2>
              <p className="mt-1 text-sm text-slate-500">Resolution details for corrected trailer discrepancies.</p>

              {reviewDiscrepancyItems.length === 0 ? (
                <p className="mt-4 text-sm text-slate-500">No resolved discrepancy actions recorded yet.</p>
              ) : (
                <div className="mt-4 overflow-x-auto">
                  <table className="min-w-full text-left text-sm text-slate-700">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs uppercase tracking-[0.2em] text-slate-500">
                        <th className="px-2 py-3 font-semibold">Trailer</th>
                        <th className="px-2 py-3 font-semibold">Expected Position</th>
                        <th className="px-2 py-3 font-semibold">Actual Position</th>
                        <th className="px-2 py-3 font-semibold">Resolution</th>
                        <th className="px-2 py-3 font-semibold">Resolved At</th>
                        <th className="px-2 py-3 font-semibold">Resolved By</th>
                        <th className="px-2 py-3 font-semibold">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {reviewDiscrepancyItems.map((item) => (
                        <tr key={`review-${item.id}`} className="border-b border-slate-100 align-top last:border-b-0">
                          <td className="px-2 py-3 font-semibold text-slate-900">{item.trailer_number ?? "-"}</td>
                          <td className="px-2 py-3">{formatStockCheckExpectedPosition(item.expected_position)}</td>
                          <td className="px-2 py-3">{normalizePositionDisplay(item.actual_position)}</td>
                          <td className="px-2 py-3">
                            <div className="space-y-1">
                              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">Resolution</p>
                              <p>{item.resolution_action ?? "-"}</p>
                              <p className="text-xs text-slate-500">{formatStatusLabel(item.discrepancy_type)}</p>
                              {item.resolution_status ? (
                                <span className="inline-flex rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800">
                                  {formatStatusLabel(item.resolution_status)}
                                </span>
                              ) : null}
                            </div>
                          </td>
                          <td className="px-2 py-3">{formatDateTime(item.resolved_at)}</td>
                          <td className="px-2 py-3">{item.resolved_by ?? "-"}</td>
                          <td className="px-2 py-3">
                            {canMutateOpenCheck ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setResolveItem(item);
                                  setUnexpectedDialogOpen(true);
                                }}
                                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold"
                              >
                                Resolve
                              </button>
                            ) : (
                              "-"
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </AppCard>
        </>
      ) : null}

      {pendingLoadStatusChange ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 px-4" role="dialog" aria-modal="true" aria-label="Confirm load status change">
          <AppCard className="max-h-[90vh] w-full max-w-lg overflow-y-auto">
            <div className="p-5 md:p-6">
              <h2 className="text-lg font-semibold text-slate-950">Confirm Operational Correction</h2>
              <p className="mt-3 text-sm text-slate-600">This will update the trailer&apos;s current load status in TrailerHub.</p>

              <dl className="mt-4 grid gap-3 text-sm text-slate-700">
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">Trailer</dt>
                  <dd className="mt-1 font-semibold text-slate-900">{normalizeTrailerNumber(pendingLoadStatusChange.trailerNumber)}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">Current Status</dt>
                  <dd className="mt-1">{pendingLoadStatusChange.currentStatus === "empty" ? "Empty" : "Loaded"}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">New Status</dt>
                  <dd className="mt-1">{pendingLoadStatusChange.newStatus === "empty" ? "Empty" : "Loaded"}</dd>
                </div>
              </dl>

              {pendingLoadStatusChange.newStatus === "loaded" ? (
                <section className="mt-5 space-y-3" aria-label="Loaded details">
                  <div>
                    <h3 className="text-sm font-semibold uppercase tracking-[0.18em] text-slate-900">Loaded Details</h3>
                    <p className="mt-1 text-xs text-slate-500">Load details are optional and can be completed later.</p>
                  </div>
                  <label className="block text-sm font-semibold text-slate-900">
                    Consignee
                    <input
                      value={pendingLoadStatusChange.loadDetails.consignee}
                      onChange={(event) => {
                        const value = event.target.value;
                        setPendingLoadStatusChange((current) =>
                          current ? { ...current, loadDetails: { ...current.loadDetails, consignee: value } } : current,
                        );
                      }}
                      disabled={isChangingLoadStatus}
                      autoComplete="off"
                      className="mt-1.5 w-full rounded-xl border-2 border-cyan-300 bg-white px-3 py-3 text-base font-semibold text-slate-900 outline-none focus:border-cyan-500"
                      placeholder="Consignee"
                    />
                  </label>
                  <label className="block text-sm font-medium text-slate-700">
                    Customer
                    <input
                      value={pendingLoadStatusChange.loadDetails.customer}
                      onChange={(event) => {
                        const value = event.target.value;
                        setPendingLoadStatusChange((current) =>
                          current ? { ...current, loadDetails: { ...current.loadDetails, customer: value } } : current,
                        );
                      }}
                      disabled={isChangingLoadStatus}
                      autoComplete="off"
                      className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-3 text-base text-slate-900 outline-none focus:border-cyan-500"
                      placeholder="Customer"
                    />
                  </label>
                  <label className="block text-sm font-medium text-slate-700">
                    Load Description
                    <input
                      value={pendingLoadStatusChange.loadDetails.load_description}
                      onChange={(event) => {
                        const value = event.target.value;
                        setPendingLoadStatusChange((current) =>
                          current
                            ? { ...current, loadDetails: { ...current.loadDetails, load_description: value } }
                            : current,
                        );
                      }}
                      disabled={isChangingLoadStatus}
                      autoComplete="off"
                      className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-3 text-base text-slate-900 outline-none focus:border-cyan-500"
                      placeholder="Load description"
                    />
                  </label>
                  <label className="block text-sm font-medium text-slate-700">
                    Container Number
                    <input
                      value={pendingLoadStatusChange.loadDetails.container_number}
                      onChange={(event) => {
                        const value = event.target.value;
                        setPendingLoadStatusChange((current) =>
                          current
                            ? { ...current, loadDetails: { ...current.loadDetails, container_number: value } }
                            : current,
                        );
                      }}
                      disabled={isChangingLoadStatus}
                      autoComplete="off"
                      className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-3 text-base text-slate-900 outline-none focus:border-cyan-500"
                      placeholder="Container number"
                    />
                  </label>
                  <label className="block text-sm font-medium text-slate-700">
                    Notes
                    <textarea
                      value={pendingLoadStatusChange.loadDetails.notes}
                      onChange={(event) => {
                        const value = event.target.value;
                        setPendingLoadStatusChange((current) =>
                          current ? { ...current, loadDetails: { ...current.loadDetails, notes: value } } : current,
                        );
                      }}
                      disabled={isChangingLoadStatus}
                      rows={2}
                      className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-3 text-base text-slate-900 outline-none focus:border-cyan-500"
                      placeholder="Internal notes"
                    />
                  </label>
                </section>
              ) : null}

              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPendingLoadStatusChange(null)}
                  disabled={isChangingLoadStatus}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmLoadStatusChange()}
                  disabled={isChangingLoadStatus}
                  className="rounded-xl bg-cyan-600 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-500 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isChangingLoadStatus ? "Changing..." : "Confirm Change"}
                </button>
              </div>
            </div>
          </AppCard>
        </div>
      ) : null}

      {pendingPositionChange ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 px-4" role="dialog" aria-modal="true" aria-label="Change trailer position">
          <AppCard className="w-full max-w-lg">
            <div className="p-5 md:p-6">
              <h2 className="text-lg font-semibold text-slate-950">Change Trailer Position</h2>

              <dl className="mt-4 grid gap-3 text-sm text-slate-700">
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">Trailer</dt>
                  <dd className="mt-1 font-semibold text-slate-900">{normalizeTrailerNumber(pendingPositionChange.trailerNumber)}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">Current system position</dt>
                  <dd className="mt-1">{pendingPositionChange.currentSystemPosition}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">Expected position</dt>
                  <dd className="mt-1">{pendingPositionChange.expectedPosition}</dd>
                </div>
                <div>
                  <label htmlFor="newActualPosition" className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
                    New actual position
                  </label>
                  <input
                    id="newActualPosition"
                    value={pendingPositionChange.enteredPosition}
                    onChange={(event) => {
                      const nextValue = event.target.value.toUpperCase();
                      setPendingPositionChange((current) => (current ? { ...current, enteredPosition: nextValue } : current));
                    }}
                    placeholder="Example: 1, 01, P1, P01"
                    disabled={isChangingPosition}
                    className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3 py-3 text-base font-semibold tracking-[0.03em] text-slate-900 outline-none transition focus:border-cyan-500"
                  />
                </div>
              </dl>

              <p className="mt-4 text-sm text-slate-600">This will update the trailer&apos;s current compound position in TrailerHub.</p>

              <div className="mt-5 flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPendingPositionChange(null)}
                  disabled={isChangingPosition}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmPositionChange(pendingPositionChange.currentSystemPosition)}
                  disabled={isChangingPosition || pendingPositionChange.currentSystemPosition === "-"}
                  className="rounded-xl border border-cyan-200 bg-cyan-50 px-4 py-2 text-sm font-semibold text-cyan-800 hover:bg-cyan-100 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  Confirm Current Position
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmPositionChange(pendingPositionChange.enteredPosition)}
                  disabled={isChangingPosition || pendingPositionChange.enteredPosition.trim().length === 0}
                  className="rounded-xl bg-cyan-600 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-500 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isChangingPosition ? "Changing..." : "Confirm Change"}
                </button>
              </div>
            </div>
          </AppCard>
        </div>
      ) : null}

      {showWorkingSurface && openStockCheck ? (
        <PrintReportLayout orientation="landscape" className="print-yard-search">
          <PrintHeader
            title={stockCheckPrintTitle(printKind, workingFilter)}
            subtitle={`Stock Check date ${formatDateTime(openStockCheck.started_at)}`}
            printedAt={printedAt}
            totalRecords={printRows.length}
          >
            <PrintFilters
              items={[
                { label: "Stock Check date", value: formatDateTime(openStockCheck.started_at) },
                { label: "Generated", value: printedAt },
                {
                  label: printKind === "missing" ? "List" : "Filter",
                  value: printKind === "missing" ? "Not Found" : STOCK_CHECK_WORKING_FILTER_LABELS[workingFilter],
                },
                ...(printKind === "current" && searchTerm.trim()
                  ? [{ label: "Search", value: searchTerm.trim().toUpperCase() }]
                  : []),
                ...(printKind === "current" && prefixFilter !== "all"
                  ? [{ label: "Prefix", value: prefixFilter }]
                  : []),
              ]}
            />
          </PrintHeader>
          <PrintSummary
            items={[
              { label: "Expected", value: investigationSummary.expected },
              { label: "Found", value: investigationSummary.found },
              { label: "Not Found", value: investigationSummary.notFound },
              { label: "Unexpected", value: investigationSummary.unexpected },
              {
                label: printKind === "missing" ? "Printed Not Found" : `Printed ${STOCK_CHECK_WORKING_FILTER_LABELS[workingFilter]}`,
                value: printRows.length,
              },
            ]}
          />
          <PrintTable
            rows={printRows}
            columns={[
              {
                key: "tick",
                header: "Search / Tick",
                className: "print-tick-cell",
                render: () => <span className="print-tick-box" aria-hidden="true" />,
              },
              { key: "trailer", header: "Trailer Number", className: "print-trailer-cell", render: (row) => row.trailerNumber },
              { key: "position", header: "Compound Position", className: "print-position-cell", render: (row) => row.expectedPosition },
              { key: "load", header: "Empty / Loaded", className: "print-load-cell", render: (row) => row.emptyLoaded },
              { key: "type", header: "Trailer Type", render: (row) => row.trailerType },
              { key: "customer", header: "Customer", render: (row) => row.customer },
              { key: "consignee", header: "Consignee", render: (row) => row.consignee },
              { key: "result", header: "Result", render: (row) => row.result },
              { key: "notes", header: "Notes", className: "print-notes-cell", render: (row) => row.notes },
            ]}
          />
          <PrintFooter generatedAt={printedAt} />
        </PrintReportLayout>
      ) : null}

      {openStockCheck ? (
        <StockCheckUnexpectedDialog
          key={`${unexpectedDialogOpen ? "open" : "closed"}-${resolveItem?.id ?? "create"}`}
          open={unexpectedDialogOpen}
          stockCheckId={openStockCheck.id}
          surface="desktop"
          resolveItem={resolveItem}
          onClose={() => {
            setUnexpectedDialogOpen(false);
            setResolveItem(null);
          }}
          onCompleted={() => {
            void loadStockCheckData(true);
          }}
        />
      ) : null}
    </div>
  );
}
