import { bootstrapCurrentUserRole, RbacPermissionError, requireRbacPermission } from "@/lib/rbac/route";
import { buildDailyOperationsEmail } from "@/lib/reports/daily-operations-email";
import { formatDailyOperationsHour, readDailyOperationsConfig } from "@/lib/reports/daily-operations-config";
import { loadDailyOperationsReport } from "@/lib/reports/daily-operations-report-query";
import {
  createAuthenticatedRouteSupabaseClient,
  getRouteBearerToken,
  requireAuthenticatedRouteUser,
  SupabaseRouteAuthError,
} from "@/lib/supabase-route-client";

export async function GET(request: Request) {
  try {
    const accessToken = getRouteBearerToken(request);
    const supabase = createAuthenticatedRouteSupabaseClient(request);
    const user = await requireAuthenticatedRouteUser(supabase, accessToken);
    await bootstrapCurrentUserRole(supabase, user);
    await requireRbacPermission(supabase, user.id, "settings", "manage_settings");

    const config = readDailyOperationsConfig();
    const report = await loadDailyOperationsReport(supabase);
    const email = buildDailyOperationsEmail(report);

    return Response.json({
      enabled: config.enabled,
      hour: config.hour,
      scheduledTime: formatDailyOperationsHour(config.hour),
      timezone: config.timezone,
      recipients: config.recipients,
      recipientsError: config.recipientsError,
      report,
      preview: {
        subject: email.subject,
        text: email.text,
      },
    });
  } catch (error) {
    if (error instanceof SupabaseRouteAuthError) {
      return Response.json({ error: error.message }, { status: error.status });
    }

    if (error instanceof RbacPermissionError) {
      return Response.json({ error: error.message }, { status: error.status });
    }

    return Response.json({ error: "Unable to preview the Daily Operations Report." }, { status: 500 });
  }
}
