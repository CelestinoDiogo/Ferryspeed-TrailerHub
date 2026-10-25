import { z } from "zod";
import { downloadInsuranceDamagePdf } from "@/lib/operations/insurance-report-server";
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

    const client = createDamageReportServiceClient();
    if (!client) {
      return Response.json({ error: "The insurance PDF is unavailable." }, { status: 503 });
    }

    const report = await client
      .from("insurance_damage_reports")
      .select("status, pdf_storage_path, report_reference")
      .eq("vessel_operation_id", parsedParams.id)
      .eq("vessel_trailer_id", vesselTrailerId)
      .maybeSingle();
    const pdfPath = report.data?.status === "signed" ? report.data.pdf_storage_path?.trim() ?? "" : "";
    if (report.error || !pdfPath) {
      return Response.json({ error: "The signed insurance PDF is not available." }, { status: 404 });
    }

    const bytes = await downloadInsuranceDamagePdf(pdfPath);
    if (!bytes) {
      return Response.json({ error: "The signed insurance PDF is not available." }, { status: 404 });
    }

    const filename = `${report.data?.report_reference ?? "insurance-damage-report"}.pdf`;
    return new Response(new Blob([bytes]), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return Response.json({ error: "The insurance report could not be found." }, { status: 400 });
    }

    if (error instanceof SupabaseRouteAuthError || error instanceof SupabaseRouteNotFoundError || error instanceof RbacPermissionError) {
      return Response.json({ error: error.message }, { status: error.status });
    }

    return Response.json({ error: "The insurance PDF could not be downloaded." }, { status: 500 });
  }
}
