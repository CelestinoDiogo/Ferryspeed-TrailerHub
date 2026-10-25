import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import {
  claimDamageReportSendWithClient,
  completeOwnedDamageReportClaimWithClient,
  createAutomaticDamageReportStore,
} from "@/lib/reports/automatic-damage-report";
import {
  DAMAGE_REPORT_CLAIM_CLOCK_MARGIN_MS,
  DAMAGE_REPORT_CLAIM_LEASE_SECONDS,
  DAMAGE_REPORT_GMAIL_TIMEOUT_MS,
  createDamageReportSendSignal,
  damageReportGmailAllowed,
} from "@/lib/reports/damage-report-claim";

vi.mock("server-only", () => ({}));

const migration = readFileSync(path.resolve(process.cwd(), "supabase/migrations/081_claim_damage_report_send.sql"), "utf8");
const vesselTrailerId = "22222222-2222-4222-8222-222222222222";

const automaticSection = migration.slice(
  migration.indexOf("-- automatic claims are insert-only"),
  migration.indexOf("-- manual claims start here"),
);

describe("damage report claim migration", () => {
  it("keeps the Gmail abort shorter than the database lease", () => {
    expect(DAMAGE_REPORT_CLAIM_LEASE_SECONDS).toBe(180);
    expect(DAMAGE_REPORT_GMAIL_TIMEOUT_MS).toBeLessThan(DAMAGE_REPORT_CLAIM_LEASE_SECONDS * 1000);
    expect(migration).toContain("interval '180 seconds'");
    expect(migration).toContain("pg_catalog.now()");
  });

  it("is service-role invoker only and does not let automatic mode update an existing row", () => {
    expect(migration).toContain("security invoker");
    expect(migration).not.toContain("security definer");
    expect(migration).toContain("set search_path = pg_catalog, public");
    expect(migration).toContain("revoke all privileges on function public.claim_damage_report_send(uuid, text, boolean, boolean) from public");
    expect(migration).toContain("revoke all privileges on function public.claim_damage_report_send(uuid, text, boolean, boolean) from anon");
    expect(migration).toContain("revoke all privileges on function public.claim_damage_report_send(uuid, text, boolean, boolean) from authenticated");
    expect(migration).toContain("grant execute on function public.claim_damage_report_send(uuid, text, boolean, boolean) to service_role");
    expect(automaticSection).toContain("insert into public.automatic_report_send_log");
    expect(automaticSection).not.toContain("update ");
    expect(automaticSection).toContain("if v_id is not null then");
    expect(automaticSection).toContain("operational_email_send_history");
    expect(automaticSection).toContain("history.delivery_status = 'sent'");
    expect(automaticSection.indexOf("history.delivery_status = 'sent'")).toBeLessThan(automaticSection.indexOf("insert into public.automatic_report_send_log"));
    expect(automaticSection).not.toContain("p_resend");
    const manualSection = migration.slice(migration.indexOf("-- manual claims start here"));
    expect(manualSection).toContain("coalesce(p_resend, false) is not true");
    expect(manualSection).toContain("and status = 'failed'");
    expect(manualSection).toContain("and provider_message_id is null");
    expect(migration).toContain("coalesce(p_resend, false) is not true");
    expect(migration).toContain("coalesce(p_acknowledge_uncertain, false) is not true");
    expect(migration).toContain("and status = 'failed'");
    expect(migration).toContain("and provider_message_id is null");
    expect(migration).not.toContain("vessel_inspection");
    expect(migration).not.toContain("delete from");
  });
});

describe("damage report send timeout", () => {
  it("refuses Gmail when the remaining lease cannot cover the abort window", () => {
    const now = Date.parse("2026-10-24T18:00:00.000Z");
    expect(damageReportGmailAllowed(new Date(now).toISOString(), now)).toBe(true);
    const tooLate = new Date(now - (DAMAGE_REPORT_CLAIM_LEASE_SECONDS * 1000 - DAMAGE_REPORT_GMAIL_TIMEOUT_MS - DAMAGE_REPORT_CLAIM_CLOCK_MARGIN_MS)).toISOString();
    expect(damageReportGmailAllowed(tooLate, now)).toBe(false);
    expect(damageReportGmailAllowed("not-a-timestamp", now)).toBe(false);
    expect(DAMAGE_REPORT_GMAIL_TIMEOUT_MS + DAMAGE_REPORT_CLAIM_CLOCK_MARGIN_MS).toBeLessThan(DAMAGE_REPORT_CLAIM_LEASE_SECONDS * 1000);
  });

  it("aborts a hung damage report send before the claim lease expires", async () => {
    const deadline = Date.now() + DAMAGE_REPORT_CLAIM_CLOCK_MARGIN_MS + 40;
    const timeout = createDamageReportSendSignal(60_000, deadline);
    const started = Date.now();
    await new Promise<void>((resolve) => {
      timeout.signal.addEventListener("abort", () => resolve(), { once: true });
    });
    expect(timeout.signal.aborted).toBe(true);
    expect(Date.now() - started).toBeLessThan(1_000);
    timeout.cancel();
  });

  it("aborts a hung damage report send", async () => {
    const timeout = createDamageReportSendSignal(20);
    await new Promise<void>((resolve) => {
      timeout.signal.addEventListener("abort", () => resolve(), { once: true });
    });
    expect(timeout.signal.aborted).toBe(true);
    timeout.cancel();
  });
});

describe("damage report claim client", () => {
  const claim = { id: "claim-1", claimedAt: "2026-10-24T18:00:00.000Z" };

  const createClient = (options?: { rpcData?: string | null; rpcError?: { message: string } | null; claimedAt?: string | null; updatedIds?: string[] }) => {
    const filters: Record<string, unknown> = {};
    const rpc = vi.fn(async () => ({
      data: options && "rpcData" in options ? options.rpcData ?? null : claim.id,
      error: options?.rpcError ?? null,
    }));
    const from = vi.fn((table: string) => {
      const builder = {
        select() {
          return builder;
        },
        update() {
          return builder;
        },
        eq(column: string, value: unknown) {
          filters[`${table}.${column}`] = value;
          return builder;
        },
        is(column: string, value: unknown) {
          filters[`${table}.${column}`] = value;
          return builder;
        },
        maybeSingle: async () => ({ data: options?.claimedAt === null ? null : { claimed_at: options?.claimedAt ?? claim.claimedAt }, error: null }),
        then(onFulfilled: (value: { data: Array<{ id: string }>; error: null }) => unknown, onRejected?: (reason: unknown) => unknown) {
          const data = (options?.updatedIds ?? [claim.id]).map((id) => ({ id }));
          return Promise.resolve({ data, error: null }).then(onFulfilled, onRejected);
        },
      };
      return builder;
    });

    return {
      client: { rpc, from } as unknown as SupabaseClient<Database>,
      filters,
      rpc,
    };
  };

  it("asks the database for an automatic insert and fails closed when the function is missing", async () => {
    const available = createClient();
    const claimed = await claimDamageReportSendWithClient(available.client, {
      vesselTrailerId,
      mode: "automatic",
      resend: false,
      acknowledgeUncertain: false,
    });

    expect(claimed).toEqual({ ok: true, claim });
    expect(available.rpc).toHaveBeenCalledWith("claim_damage_report_send", {
      p_vessel_trailer_id: vesselTrailerId,
      p_mode: "automatic",
      p_resend: false,
      p_acknowledge_uncertain: false,
    });

    const missing = createClient({ rpcData: null, rpcError: { message: "Could not find the function" } });
    await expect(claimDamageReportSendWithClient(missing.client, {
      vesselTrailerId,
      mode: "automatic",
      resend: false,
      acknowledgeUncertain: false,
    })).resolves.toEqual({ ok: false, reason: "unavailable" });

    const taken = createClient({ rpcData: null });
    await expect(claimDamageReportSendWithClient(taken.client, {
      vesselTrailerId,
      mode: "manual",
      resend: false,
      acknowledgeUncertain: false,
    })).resolves.toEqual({ ok: false, reason: "conflict" });
  });

  it("completes a claim only when the status and claimed time still match", async () => {
    const owned = createClient({ updatedIds: [claim.id] });
    const store = createAutomaticDamageReportStore(owned.client);
    await expect(store.markSent(claim.id, "gmail-1", claim.claimedAt)).resolves.toBe("updated");
    expect(owned.filters["automatic_report_send_log.status"]).toBe("claimed");
    expect(owned.filters["automatic_report_send_log.claimed_at"]).toBe(claim.claimedAt);

    const lost = createClient({ updatedIds: [] });
    await expect(completeOwnedDamageReportClaimWithClient(lost.client, {
      claim,
      outcome: "sent",
      providerMessageId: "gmail-1",
      errorCode: null,
    })).resolves.toBe("lost");
  });
});
