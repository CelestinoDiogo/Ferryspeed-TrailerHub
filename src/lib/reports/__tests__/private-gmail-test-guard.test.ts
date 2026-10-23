import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DAMAGE_REPORT_REPORT_KEY, DAILY_OPERATIONS_REPORT_KEY } from "@/lib/reports/automatic-report-send-log";

vi.mock("server-only", () => ({}));

const createDamageReportServiceClientMock = vi.fn();

vi.mock("@/lib/reports/automatic-damage-report", () => ({
  createDamageReportServiceClient: createDamageReportServiceClientMock,
  DamageReportLogError: class DamageReportLogError extends Error {
    status: number;

    constructor(message: string, status = 412) {
      super(message);
      this.name = "DamageReportLogError";
      this.status = status;
    }
  },
}));

type QueryResult = {
  data: { id: string } | null;
  error: { code?: string; message: string } | null;
};

const inserted: unknown[] = [];
const updated: unknown[] = [];
const filters: Array<[string, string | null]> = [];
let deleted = false;

const createBuilder = (result: QueryResult) => {
  const builder = {
    insert(payload: unknown) {
      inserted.push(payload);
      return builder;
    },
    update(payload: unknown) {
      updated.push(payload);
      return builder;
    },
    delete() {
      deleted = true;
      return builder;
    },
    select() {
      return builder;
    },
    eq(column: string, value: string) {
      filters.push([column, value]);
      return builder;
    },
    is(column: string, value: null) {
      filters.push([column, value]);
      return builder;
    },
    single() {
      return Promise.resolve(result);
    },
    then(onFulfilled: (value: QueryResult) => unknown, onRejected?: (reason: unknown) => unknown) {
      return Promise.resolve(result).then(onFulfilled, onRejected);
    },
  };

  return builder;
};

const useClient = (result: QueryResult) => {
  inserted.length = 0;
  updated.length = 0;
  filters.length = 0;
  deleted = false;
  createDamageReportServiceClientMock.mockReturnValue({
    from(table: string) {
      expect(table).toBe("automatic_report_send_log");
      return createBuilder(result);
    },
  });
};

describe("private Gmail test lock", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useClient({ data: { id: "lock-1" }, error: null });
  });

  it("claims a scheduled row that cannot match damage or daily occurrences", async () => {
    const { claimPrivateGmailTestLock, PRIVATE_GMAIL_TEST_LOCK_OCCURRENCE_KEY, PRIVATE_GMAIL_TEST_LOCK_REPORT_KEY } = await import("@/lib/reports/private-gmail-test-guard");
    expect(PRIVATE_GMAIL_TEST_LOCK_REPORT_KEY).not.toBe(DAMAGE_REPORT_REPORT_KEY);
    expect(PRIVATE_GMAIL_TEST_LOCK_REPORT_KEY).not.toBe(DAILY_OPERATIONS_REPORT_KEY);
    expect(PRIVATE_GMAIL_TEST_LOCK_OCCURRENCE_KEY.includes("vessel_trailer:")).toBe(false);
    expect(PRIVATE_GMAIL_TEST_LOCK_OCCURRENCE_KEY).not.toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const claim = await claimPrivateGmailTestLock();
    expect(claim).toEqual({ id: "lock-1" });
    expect(inserted).toEqual([
      expect.objectContaining({
        report_key: "private_gmail_diagnostic",
        occurrence_key: "private-gmail-diagnostic",
        send_kind: "scheduled",
        status: "claimed",
      }),
    ]);
    expect(deleted).toBe(false);
  });

  it("turns a unique-index conflict into a repeat refusal", async () => {
    const { claimPrivateGmailTestLock, PrivateGmailTestRepeatError } = await import("@/lib/reports/private-gmail-test-guard");
    useClient({ data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } });
    await expect(claimPrivateGmailTestLock()).rejects.toBeInstanceOf(PrivateGmailTestRepeatError);
    expect(deleted).toBe(false);
    expect(updated).toEqual([]);
  });

  it("fails closed when the send log cannot be written", async () => {
    const { claimPrivateGmailTestLock } = await import("@/lib/reports/private-gmail-test-guard");
    createDamageReportServiceClientMock.mockReturnValue(null);
    await expect(claimPrivateGmailTestLock()).rejects.toThrow(/not configured/i);

    useClient({ data: null, error: { code: "42501", message: "permission denied" } });
    await expect(claimPrivateGmailTestLock()).rejects.toThrow(/unable to record/i);
  });

  it("keeps a sent or uncertain lock and deletes only an unsent claim", async () => {
    const { recordPrivateGmailTestLockResult, releasePrivateGmailTestLock, preservePrivateGmailTestProviderId } = await import("@/lib/reports/private-gmail-test-guard");
    await recordPrivateGmailTestLockResult({
      id: "lock-1",
      status: "sent",
      providerMessageId: "gmail-private",
      errorCode: null,
    });
    expect(updated[0]).toMatchObject({
      status: "sent",
      provider_message_id: "gmail-private",
      error_code: null,
    });
    expect(filters).toEqual([
      ["id", "lock-1"],
      ["report_key", "private_gmail_diagnostic"],
      ["occurrence_key", "private-gmail-diagnostic"],
      ["send_kind", "scheduled"],
    ]);
    expect(deleted).toBe(false);

    useClient({ data: null, error: null });
    await recordPrivateGmailTestLockResult({
      id: "lock-1",
      status: "claimed",
      providerMessageId: null,
      errorCode: "provider",
    });
    expect(updated[0]).toMatchObject({
      status: "claimed",
      provider_message_id: null,
      error_code: "provider",
      sent_at: null,
    });

    useClient({ data: null, error: null });
    await releasePrivateGmailTestLock("lock-1");
    expect(deleted).toBe(true);
    expect(updated).toEqual([]);
    expect(filters).toEqual([
      ["id", "lock-1"],
      ["report_key", "private_gmail_diagnostic"],
      ["occurrence_key", "private-gmail-diagnostic"],
      ["send_kind", "scheduled"],
      ["status", "claimed"],
      ["provider_message_id", null],
    ]);

    useClient({ data: null, error: null });
    await preservePrivateGmailTestProviderId("lock-1", "gmail-private");
    expect(deleted).toBe(false);
    expect(updated[0]).toEqual({ provider_message_id: "gmail-private" });
    expect(filters).toEqual([
      ["id", "lock-1"],
      ["report_key", "private_gmail_diagnostic"],
      ["occurrence_key", "private-gmail-diagnostic"],
      ["send_kind", "scheduled"],
      ["provider_message_id", null],
    ]);

    const source = readFileSync(path.resolve(process.cwd(), "src/lib/reports/private-gmail-test-guard.ts"), "utf8");
    expect(source).not.toContain("sendEmail");
    expect(source).not.toContain("operational_email_send_history");
    expect(source).not.toContain("vessel_inspection");
    expect(source).not.toContain("decideFailedClaimRetry");
    expect(source).toContain(".delete()");
  });
});
