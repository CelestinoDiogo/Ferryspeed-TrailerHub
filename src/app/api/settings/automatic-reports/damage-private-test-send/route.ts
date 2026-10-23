import {
  EmailProviderError,
  isGmailConfigured,
  sendEmail,
  toPublicEmailErrorCode,
} from "@/lib/email/gmail-provider";
import { bootstrapCurrentUserRole, RbacPermissionError, requireRbacPermission } from "@/lib/rbac/route";
import { DamageReportLogError, recordDamageReportTestSend } from "@/lib/reports/automatic-damage-report";
import {
  assertPrivateGmailTestRecipient,
  buildPrivateGmailTestMessage,
  createPrivateTestOccurrenceKey,
  decidePrivateGmailTestLock,
  PRIVATE_GMAIL_TEST_RECIPIENT,
  PRIVATE_GMAIL_TEST_TIMEOUT_MS,
  uncertainPrivateGmailMessage,
} from "@/lib/reports/private-gmail-test";
import {
  claimPrivateGmailTestLock,
  preservePrivateGmailTestProviderId,
  PrivateGmailTestRepeatError,
  recordPrivateGmailTestLockResult,
  releasePrivateGmailTestLock,
} from "@/lib/reports/private-gmail-test-guard";
import {
  createAuthenticatedRouteSupabaseClient,
  getRouteBearerToken,
  requireAuthenticatedRouteUser,
  SupabaseRouteAuthError,
} from "@/lib/supabase-route-client";

const readPrivateTestBody = async (request: Request) => {
  const body: unknown = await request.json().catch(() => ({}));
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "Private test requires confirmation.", status: 400 } as const;
  }

  const record = body as Record<string, unknown>;
  const unexpectedKey = Object.keys(record).find((key) => key !== "confirmPrivateRecipient");
  if (unexpectedKey) {
    return { error: "Private test does not accept recipient overrides.", status: 400 } as const;
  }

  if (record.confirmPrivateRecipient !== true) {
    return { error: "Private test requires confirmation.", status: 400 } as const;
  }

  return { error: null, status: 200 } as const;
};

export async function POST(request: Request) {
  try {
    const accessToken = getRouteBearerToken(request);
    const supabase = createAuthenticatedRouteSupabaseClient(request);
    const user = await requireAuthenticatedRouteUser(supabase, accessToken);
    await bootstrapCurrentUserRole(supabase, user);
    await requireRbacPermission(supabase, user.id, "settings", "manage_settings");

    const confirmation = await readPrivateTestBody(request);
    if (confirmation.error) {
      return Response.json({ error: confirmation.error }, { status: confirmation.status });
    }

    if (!isGmailConfigured()) {
      return Response.json({ error: "Email delivery is not configured yet." }, { status: 412 });
    }

    const recipient = assertPrivateGmailTestRecipient(PRIVATE_GMAIL_TEST_RECIPIENT);
    const occurrenceKey = createPrivateTestOccurrenceKey(crypto.randomUUID());
    const email = buildPrivateGmailTestMessage();
    const lock = await claimPrivateGmailTestLock();
    let claimed: { id: string };
    try {
      claimed = await recordDamageReportTestSend({
        occurrenceKey,
        status: "claimed",
        providerMessageId: null,
        errorCode: null,
      });
    } catch (logError) {
      await releasePrivateGmailTestLock(lock.id).catch(() => undefined);
      throw logError;
    }

    try {
      const result = await sendEmail({
        to: [recipient],
        cc: [],
        bcc: [],
        subject: email.subject,
        text: email.text,
        html: email.html,
        signal: AbortSignal.timeout(PRIVATE_GMAIL_TEST_TIMEOUT_MS),
      });
      const providerMessageId = result.providerMessageId?.trim() ?? "";
      if (!providerMessageId) {
        throw new EmailProviderError(
          uncertainPrivateGmailMessage(),
          502,
          "provider",
          "provider",
          "uncertain",
        );
      }

      await recordDamageReportTestSend({
        occurrenceKey,
        status: "sent",
        providerMessageId,
        errorCode: null,
        existingId: claimed.id,
      }).catch(() => undefined);
      try {
        await recordPrivateGmailTestLockResult({
          id: lock.id,
          status: "sent",
          providerMessageId,
          errorCode: null,
        });
      } catch {
        await preservePrivateGmailTestProviderId(lock.id, providerMessageId).catch(() => undefined);
      }

      return Response.json({
        message: "Gmail accepted the private test. Inbox delivery was not confirmed.",
        subject: result.subject,
        recipients: [recipient],
        occurrenceKey,
        sendKind: "test",
      });
    } catch (sendError) {
      const keepLock = decidePrivateGmailTestLock(sendError) === "keep";
      await recordDamageReportTestSend({
        occurrenceKey,
        status: keepLock ? "claimed" : "failed",
        providerMessageId: null,
        errorCode: toPublicEmailErrorCode(sendError),
        existingId: claimed.id,
      }).catch(() => undefined);
      if (keepLock) {
        await recordPrivateGmailTestLockResult({
          id: lock.id,
          status: "claimed",
          providerMessageId: null,
          errorCode: toPublicEmailErrorCode(sendError),
        }).catch(() => undefined);
        return Response.json({ error: uncertainPrivateGmailMessage() }, { status: 502 });
      }

      await releasePrivateGmailTestLock(lock.id).catch(() => undefined);
      throw sendError;
    }
  } catch (error) {
    if (error instanceof SupabaseRouteAuthError) {
      return Response.json({ error: error.message }, { status: error.status });
    }

    if (error instanceof RbacPermissionError) {
      return Response.json({ error: error.message }, { status: error.status });
    }

    if (error instanceof PrivateGmailTestRepeatError) {
      return Response.json({ error: error.message }, { status: error.status });
    }

    if (error instanceof DamageReportLogError || error instanceof EmailProviderError) {
      return Response.json({ error: error.message }, { status: error.status });
    }

    return Response.json({ error: "The private test email could not be sent." }, { status: 500 });
  }
}
