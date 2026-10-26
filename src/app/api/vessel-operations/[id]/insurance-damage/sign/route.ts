import { z } from "zod";
import { decodePngDataUrl } from "@/lib/operations/insurance-report-reference";
import { signInsuranceDamageReportOnServer } from "@/lib/operations/insurance-report-server";
import { bootstrapCurrentUserRole, RbacPermissionError, requireRbacPermission } from "@/lib/rbac/route";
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
  signerName: z.string().trim().min(2).max(120),
  incidentNumber: z.string().trim().max(80).optional(),
  quayResponsible: z.string().trim().max(120).optional(),
  confirm: z.literal(true),
  signaturePng: z.string().trim().min(32).max(800_000),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const parsedParams = paramsSchema.parse(await context.params);
    const payload = bodySchema.parse(await request.json().catch(() => ({})));
    const signaturePng = decodePngDataUrl(payload.signaturePng);
    if (!signaturePng) {
      return Response.json({ error: "A handwritten signature is required." }, { status: 400 });
    }

    const accessToken = getRouteBearerToken(request);
    const supabase = createAuthenticatedRouteSupabaseClient(request);
    const user = await requireAuthenticatedRouteUser(supabase, accessToken);
    await bootstrapCurrentUserRole(supabase, user);
    await requireRbacPermission(supabase, user.id, "vessel_operations", "edit");
    await requireReadableVesselOperation(supabase, parsedParams.id);

    const signed = await signInsuranceDamageReportOnServer({
      vesselOperationId: parsedParams.id,
      vesselTrailerId: payload.vesselTrailerId,
      signerName: payload.signerName,
      incidentNumber: payload.incidentNumber ?? "",
      quayResponsible: payload.quayResponsible ?? "",
      operator: user.email ?? user.id,
      signaturePng,
    });
    if (!signed.ok) {
      return Response.json({ error: signed.error }, { status: signed.status });
    }

    return Response.json({ message: "Insurance damage report signed.", reportReference: signed.reportReference });
  } catch (error) {
    if (error instanceof z.ZodError) {
      const tooLong = error.issues.find((issue) => issue.code === "too_big");
      if (tooLong?.path[0] === "incidentNumber") {
        return Response.json({ error: "Incident Number must be 80 characters or fewer." }, { status: 400 });
      }
      if (tooLong?.path[0] === "quayResponsible") {
        return Response.json({ error: "Quay Responsible must be 120 characters or fewer." }, { status: 400 });
      }
      return Response.json({ error: "Confirm the signer name and signature before completing the report." }, { status: 400 });
    }

    if (error instanceof SupabaseRouteAuthError || error instanceof SupabaseRouteNotFoundError || error instanceof RbacPermissionError) {
      return Response.json({ error: error.message }, { status: error.status });
    }

    return Response.json({ error: "The insurance report could not be signed. The inspection was not changed." }, { status: 500 });
  }
}
