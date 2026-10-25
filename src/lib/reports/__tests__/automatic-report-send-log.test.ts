import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createTestOccurrenceKey, damageEmailTrailerLockKey, decideFailedClaimRetry, decideScheduledSend, reclaimFailedClaimRow, scheduledOccurrenceKey } from "@/lib/reports/automatic-report-send-log";

const migration = readFileSync(path.resolve(process.cwd(), "supabase/migrations/080_automatic_report_send_log.sql"), "utf8");

describe("automatic report send log", () => {
  it("keeps a test key distinct from the scheduled Guernsey date", () => {
    expect(scheduledOccurrenceKey("2026-10-04")).toBe("2026-10-04");
    expect(createTestOccurrenceKey("11111111-1111-1111-1111-111111111111")).toBe("test:11111111-1111-1111-1111-111111111111");
    expect(createTestOccurrenceKey("11111111-1111-1111-1111-111111111111")).not.toBe("2026-10-04");
  });

  it("does not automatically retry a claimed, sent, or failed scheduled row", () => {
    expect(decideScheduledSend(null)).toBe("claim");
    expect(decideScheduledSend({ reportKey: "daily_operations", occurrenceKey: "2026-10-04", sendKind: "scheduled", status: "claimed" })).toBe("skip");
    expect(decideScheduledSend({ reportKey: "daily_operations", occurrenceKey: "2026-10-04", sendKind: "scheduled", status: "sent" })).toBe("skip");
    expect(decideScheduledSend({ reportKey: "daily_operations", occurrenceKey: "2026-10-04", sendKind: "scheduled", status: "failed" })).toBe("skip");
  });

  it("defines the scheduled unique index and administrator-only read access", () => {
    expect(migration).toContain("create unique index if not exists automatic_report_send_log_scheduled_occurrence_uidx");
    expect(migration).toContain("on public.automatic_report_send_log (report_key, occurrence_key)");
    expect(migration).toContain("where send_kind = 'scheduled'");
    expect(migration).toContain("enable row level security");
    expect(migration).toContain("public.is_active_operational_staff(array['administrator'])");
    expect(migration).toContain("grant select on table public.automatic_report_send_log to authenticated");
    expect(migration).not.toContain("grant insert");
    expect(migration).not.toContain("grant update");
    expect(migration).not.toContain("grant delete");
    expect(migration).not.toContain("operational_email_send_history");
  });

  it("reclaims only a failed row with no provider id and no sent history", () => {
    expect(decideFailedClaimRetry({ status: "failed", providerMessageId: null, historyHasSent: false })).toBe("reclaim");
    expect(decideFailedClaimRetry({ status: "sent", providerMessageId: null, historyHasSent: false })).toBe("skip");
    expect(decideFailedClaimRetry({ status: "claimed", providerMessageId: null, historyHasSent: false })).toBe("skip");
    expect(decideFailedClaimRetry({ status: "failed", providerMessageId: "gmail-1", historyHasSent: false })).toBe("skip");
    expect(decideFailedClaimRetry({ status: "failed", providerMessageId: null, historyHasSent: true })).toBe("skip");
    expect(decideFailedClaimRetry({ status: null, providerMessageId: null, historyHasSent: false })).toBe("skip");
  });

  it("lets only one concurrent reclaim win and keeps the original error code", () => {
    let row: { status: "claimed" | "sent" | "failed"; providerMessageId: string | null; errorCode: string | null } = {
      status: "failed",
      providerMessageId: null,
      errorCode: "oauth_invalid_grant",
    };
    const first = reclaimFailedClaimRow(row, false);
    row = first.row;
    const second = reclaimFailedClaimRow(row, false);

    expect(first.decision).toBe("reclaim");
    expect(first.row.status).toBe("claimed");
    expect(first.row.errorCode).toBe("oauth_invalid_grant");
    expect(second.decision).toBe("skip");
    expect(second.row.status).toBe("claimed");
    expect(decideScheduledSend({
      reportKey: "damage_report",
      occurrenceKey: "vessel_trailer:22222222-2222-4222-8222-222222222222",
      sendKind: "scheduled",
      status: "failed",
    })).toBe("skip");
  });

  it("does not reclaim when two callers race and the row is no longer failed", () => {
    const row: { status: "claimed" | "sent" | "failed"; providerMessageId: string | null; errorCode: string | null } = {
      status: "failed",
      providerMessageId: null,
      errorCode: "missing_gmail_env",
    };
    let winner = false;
    const attempt = () => {
      if (winner || row.status !== "failed" || row.providerMessageId) {
        return "skip" as const;
      }
      winner = true;
      row.status = "claimed";
      return "reclaim" as const;
    };

    expect([attempt(), attempt()].sort()).toEqual(["reclaim", "skip"]);
    expect(row.errorCode).toBe("missing_gmail_env");
    expect(reclaimFailedClaimRow(row, false).decision).toBe("skip");
  });

  it("uses one trailer lock key for manual send and future failed-claim recovery", () => {
    const trailerId = "22222222-2222-4222-8222-222222222222";
    const manual = readFileSync(path.resolve(process.cwd(), "src/app/api/vessel-operations/[id]/damage-email/route.ts"), "utf8");
    const automatic = readFileSync(path.resolve(process.cwd(), "src/lib/reports/automatic-damage-report.ts"), "utf8");

    expect(damageEmailTrailerLockKey(` ${trailerId.toUpperCase()} `)).toBe(`damage-email:${trailerId}`);
    expect(manual).not.toContain("automatic_report_send_log");
    expect(manual).not.toContain(".update(");
    expect(manual).not.toContain("dispatchAutomaticDamageReport");
    expect(manual).not.toContain("decideFailedClaimRetry");
    expect(manual).toContain("readScheduledDamageReportClaim");
    expect(manual).toContain("claimDamageReportSend");
    expect(manual).toContain("alreadySent: true");
    expect(automatic).toContain("claim_damage_report_send");
    expect(automatic).toContain('mode: "automatic"');
    const reader = automatic.slice(
      automatic.indexOf("export async function readScheduledDamageReportClaim"),
      automatic.indexOf("export async function dispatchAutomaticDamageReport"),
    );
    expect(reader).toContain('.select("status, provider_message_id")');
    expect(reader).not.toContain(".update(");
    expect(reader).not.toContain(".insert(");
    expect(automatic).not.toContain("pg_advisory_xact_lock");
    expect(automatic).not.toContain("decideFailedClaimRetry");
    expect(decideFailedClaimRetry({ status: "claimed", providerMessageId: null, historyHasSent: false })).toBe("skip");
    expect(decideFailedClaimRetry({ status: "failed", providerMessageId: "gmail-accepted", historyHasSent: false })).toBe("skip");
    expect(decideFailedClaimRetry({ status: "failed", providerMessageId: null, historyHasSent: true })).toBe("skip");
  });
});
