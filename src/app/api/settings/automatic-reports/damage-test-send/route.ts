import { z } from "zod";
import { EmailProviderError, sendEmail } from "@/lib/email/gmail-provider";
import { bootstrapCurrentUserRole, RbacPermissionError, requireRbacPermission } from "@/lib/rbac/route";
import { DamageReportLogError, recordDamageReportTestSend } from "@/lib/reports/automatic-damage-report";
import { createTestOccurrenceKey } from "@/lib/reports/automatic-report-send-log";
import { readDamageReportAutoConfig } from "@/lib/reports/damage-report-auto-config";
import { buildDamageReportTestMessage } from "@/lib/reports/damage-report-email";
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

    const config = readDamageReportAutoConfig();
    if (config.recipientsError) {
      return Response.json({ error: config.recipientsError }, { status: 412 });
    }

    if (config.recipients.length === 0) {
      return Response.json({ error: "No Damage Report recipient is configured." }, { status: 412 });
    }

    if (!config.gmailConfigured) {
      return Response.json({ error: "Email delivery is not configured yet." }, { status: 412 });
    }

    const occurrenceKey = createTestOccurrenceKey(crypto.randomUUID());
    const email = buildDamageReportTestMessage();
    const claimed = await recordDamageReportTestSend({
      occurrenceKey,
      status: "claimed",
      providerMessageId: null,
      errorCode: null,
    });

    try {
      const result = await sendEmail({
        to: config.recipients,
        subject: email.subject,
        text: email.text,
        html: email.html,
      });

      await recordDamageReportTestSend({
        occurrenceKey,
        status: "sent",
        providerMessageId: result.providerMessageId,
        errorCode: null,
        existingId: claimed.id,
      });

      return Response.json({
        message: "Test Damage Report sent.",
        subject: result.subject,
        recipients: result.recipients,
        occurrenceKey,
        sendKind: "test",
      });
    } catch (sendError) {
      await recordDamageReportTestSend({
        occurrenceKey,
        status: "failed",
        providerMessageId: null,
        errorCode: sendError instanceof EmailProviderError ? sendError.kind : "provider",
        existingId: claimed.id,
      }).catch(() => undefined);
      throw sendError;
    }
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

    if (error instanceof DamageReportLogError || error instanceof EmailProviderError) {
      return Response.json({ error: error.message }, { status: error.status });
    }

    return Response.json({ error: "The test Damage Report could not be sent." }, { status: 500 });
  }
}
