import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createTestOccurrenceKey, decideScheduledSend, scheduledOccurrenceKey } from "@/lib/reports/automatic-report-send-log";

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
});
