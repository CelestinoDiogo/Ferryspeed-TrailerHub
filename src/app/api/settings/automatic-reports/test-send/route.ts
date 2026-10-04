import { z } from "zod";
import { EmailProviderError, sendEmail } from "@/lib/email/gmail-provider";
import { bootstrapCurrentUserRole, RbacPermissionError, requireRbacPermission } from "@/lib/rbac/route";
import { createTestOccurrenceKey } from "@/lib/reports/automatic-report-send-log";
import { readDailyOperationsConfig } from "@/lib/reports/daily-operations-config";
import { buildDailyOperationsEmail } from "@/lib/reports/daily-operations-email";
import { loadDailyOperationsReport } from "@/lib/reports/daily-operations-report-query";
import {
  createAuthenticatedRouteSupabaseClient,
  getRouteBearerToken,
  requireAuthenticatedRouteUser,
  SupabaseRouteAuthError,
} from "@/lib/supabase-route-client";

const testSendSchema = z.object({}).strict();

export async function POST(request: Request) {
  try {
    const accessToken = getRouteBearerToken(request);
    const supabase = createAuthenticatedRouteSupabaseClient(request);
    const user = await requireAuthenticatedRouteUser(supabase, accessToken);
    await bootstrapCurrentUserRole(supabase, user);
    await requireRbacPermission(supabase, user.id, "settings", "manage_settings");
    testSendSchema.parse(await request.json().catch(() => ({})));

    const config = readDailyOperationsConfig();
    if (config.recipientsError) {
      return Response.json({ error: config.recipientsError }, { status: 412 });
    }

    if (config.recipients.length === 0) {
      return Response.json({ error: "No Daily Operations Report recipients are configured." }, { status: 412 });
    }

    const report = await loadDailyOperationsReport(supabase);
    const email = buildDailyOperationsEmail(report, { test: true });
    const occurrenceKey = createTestOccurrenceKey(crypto.randomUUID());
    const result = await sendEmail({
      to: config.recipients,
      subject: email.subject,
      text: email.text,
      html: email.html,
    });

    return Response.json({
      message: "Test Daily Operations Report sent.",
      subject: result.subject,
      recipients: result.recipients,
      occurrenceKey,
      sendKind: "test",
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return Response.json({ error: "Test send does not accept recipient overrides." }, { status: 400 });
    }

    if (error instanceof SupabaseRouteAuthError) {
      return Response.json({ error: error.message }, { status: error.status });
    }

    if (error instanceof RbacPermissionError) {
      return Response.json({ error: error.message }, { status: error.status });
    }

    if (error instanceof EmailProviderError) {
      return Response.json({ error: error.message }, { status: error.status });
    }

    return Response.json({ error: "The test Daily Operations Report could not be sent." }, { status: 500 });
  }
}
