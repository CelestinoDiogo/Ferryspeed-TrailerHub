import { z } from "zod";
import { readInsuranceEmailState, sendInsuranceDamageReportEmail } from "@/lib/operations/insurance-report-server";
import { bootstrapCurrentUserRole, RbacPermissionError, requireRbacPermission } from "@/lib/rbac/route";
import { createDamageReportServiceClient } from "@/lib/reports/automatic-damage-report";
import {
  createAuthenticatedRouteSupabaseClient,
  getRouteBearerToken,
  requireAuthenticatedRouteUser,
  requireReadableVesselOperation,
  SupabaseRouteAuthError,
  SupabaseRouteNotFoundError,
} from "@/lib/supabase-route-client";

const paramsSchema = z.object({ id: z.string().uuid() });
const bodySchema = z.object({
  vesselTrailerId: z.string().uuid(),
  confirm: z.literal(true),
  resend: z.boolean().optional(),
  acknowledgeUncertain: z.boolean().optional(),
});

const loadSignedReport = async (vesselOperationId: string, vesselTrailerId: string) => {
  const client = createDamageReportServiceClient();
  if (!client) {
    return { error: "Insurance report email is unavailable.", status: 503 as const, report: null };
  }

  const report = await client
    .from("insurance_damage_reports")
    .select("id, status, report_reference, vessel_trailer_id")
    .eq("vessel_operation_id", vesselOperationId)
    .eq("vessel_trailer_id", vesselTrailerId)
    .maybeSingle();
  if (report.error || !report.data || report.data.status !== "signed") {
    return { error: "Sign the insurance report before sending it.", status: 409 as const, report: null };
  }

  const trailer = await client
    .from("vessel_operation_trailers")
    .select("trailer_number")
    .eq("id", report.data.vessel_trailer_id)
    .maybeSingle();

  return {
    error: null,
    status: 200 as const,
    report: { ...report.data, trailerNumber: trailer.data?.trailer_number ?? null },
  };
};

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const parsedParams = paramsSchema.parse(await context.params);
    const vesselTrailerId = z.string().uuid().parse(new URL(request.url).searchParams.get("vesselTrailerId"));
    const accessToken = getRouteBearerToken(request);
    const supabase = createAuthenticatedRouteSupabaseClient(request);
    const user = await requireAuthenticatedRouteUser(supabase, accessToken);
    await bootstrapCurrentUserRole(supabase, user);
    await requireRbacPermission(supabase, user.id, "vessel_operations", "view");
    await requireReadableVesselOperation(supabase, parsedParams.id);
    const loaded = await loadSignedReport(parsedParams.id, vesselTrailerId);
    if (!loaded.report) {
      return Response.json({ error: loaded.error }, { status: loaded.status });
    }

    const deliveryState = await readInsuranceEmailState(loaded.report.id);
    if (!deliveryState) {
      return Response.json({ error: "Insurance report email is unavailable." }, { status: 503 });
    }

    return Response.json({ deliveryState });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return Response.json({ error: "The insurance report could not be found." }, { status: 400 });
    }

    if (error instanceof SupabaseRouteAuthError || error instanceof SupabaseRouteNotFoundError || error instanceof RbacPermissionError) {
      return Response.json({ error: error.message }, { status: error.status });
    }

    return Response.json({ error: "Insurance report email status could not be loaded." }, { status: 500 });
  }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const parsedParams = paramsSchema.parse(await context.params);
    const payload = bodySchema.parse(await request.json().catch(() => ({})));
    const accessToken = getRouteBearerToken(request);
    const supabase = createAuthenticatedRouteSupabaseClient(request);
    const user = await requireAuthenticatedRouteUser(supabase, accessToken);
    await bootstrapCurrentUserRole(supabase, user);
    await requireRbacPermission(supabase, user.id, "vessel_operations", "edit");
    await requireReadableVesselOperation(supabase, parsedParams.id);
    const loaded = await loadSignedReport(parsedParams.id, payload.vesselTrailerId);
    if (!loaded.report) {
      return Response.json({ error: loaded.error }, { status: loaded.status });
    }

    const subject = `Insurance Damage Report — ${loaded.report.trailerNumber?.trim() || "Trailer"} — ${loaded.report.report_reference ?? "signed"}`;
    const result = await sendInsuranceDamageReportEmail({
      reportId: loaded.report.id,
      resend: payload.resend === true,
      acknowledgeUncertain: payload.acknowledgeUncertain === true,
      operator: user.email ?? user.id,
      subject,
    });
    if ("message" in result) {
      return Response.json({ message: result.message }, { status: result.status });
    }

    return Response.json({ error: result.error }, { status: result.status });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return Response.json({ error: "Confirm this insurance report email before sending it." }, { status: 400 });
    }

    if (error instanceof SupabaseRouteAuthError || error instanceof SupabaseRouteNotFoundError || error instanceof RbacPermissionError) {
      return Response.json({ error: error.message }, { status: error.status });
    }

    return Response.json({ error: "The insurance report email could not be sent." }, { status: 500 });
  }
}
