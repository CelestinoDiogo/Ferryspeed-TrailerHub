import { z } from "zod";
import { dispatchAutomaticDamageReport } from "@/lib/reports/automatic-damage-report";
import { bootstrapCurrentUserRole, RbacPermissionError, requireRbacPermission } from "@/lib/rbac/route";
import {
  createAuthenticatedRouteSupabaseClient,
  getRouteBearerToken,
  requireAuthenticatedRouteUser,
  requireReadableVesselOperation,
  SupabaseRouteAuthError,
  SupabaseRouteNotFoundError,
} from "@/lib/supabase-route-client";

const paramsSchema = z.object({
  id: z.string().uuid(),
});

const bodySchema = z.object({
  vesselTrailerId: z.string().uuid(),
}).strict();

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

    const result = await dispatchAutomaticDamageReport({
      vesselOperationId: parsedParams.id,
      vesselTrailerId: payload.vesselTrailerId,
      sentBy: user.email ?? user.user_metadata?.full_name ?? user.id,
    });

    return Response.json(result);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return Response.json({ error: "Invalid request payload." }, { status: 400 });
    }

    if (error instanceof SupabaseRouteAuthError || error instanceof SupabaseRouteNotFoundError || error instanceof RbacPermissionError) {
      return Response.json({ error: error.message }, { status: error.status });
    }

    return Response.json({ outcome: "failed", errorCode: "provider" });
  }
}
