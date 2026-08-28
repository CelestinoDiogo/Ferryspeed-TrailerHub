import { z } from "zod";
import { allocateTrailerRequestLine } from "@/lib/operations/trailer-request-actions";
import { bootstrapCurrentUserRole, RbacPermissionError, requireRbacPermission } from "@/lib/rbac/route";
import {
  createAuthenticatedRouteSupabaseClient,
  getRouteBearerToken,
  requireAuthenticatedRouteUser,
  SupabaseRouteAuthError,
} from "@/lib/supabase-route-client";

export const runtime = "nodejs";

const requestSchema = z.object({
  requestLineId: z.string().uuid(),
  trailerId: z.string().uuid(),
});

const resolveOperatorName = (user: { email?: string | null; user_metadata?: Record<string, unknown> | null }) => {
  const metadataName =
    (typeof user.user_metadata?.full_name === "string" && user.user_metadata.full_name.trim())
    || (typeof user.user_metadata?.name === "string" && user.user_metadata.name.trim());

  return metadataName || user.email || "TrailerHub User";
};

export async function POST(request: Request) {
  try {
    const accessToken = getRouteBearerToken(request);
    const supabase = createAuthenticatedRouteSupabaseClient(request);
    const user = await requireAuthenticatedRouteUser(supabase, accessToken);
    await bootstrapCurrentUserRole(supabase, user);
    await requireRbacPermission(supabase, user.id, "export_operations", "edit");

    const payload = requestSchema.parse(await request.json().catch(() => ({})));
    const result = await allocateTrailerRequestLine({
      supabase,
      requestLineId: payload.requestLineId,
      trailerId: payload.trailerId,
      performedBy: resolveOperatorName(user),
    });

    return Response.json({ result }, { status: 200 });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return Response.json({ error: "Invalid trailer request allocation." }, { status: 400 });
    }

    if (error instanceof SupabaseRouteAuthError) {
      return Response.json({ error: error.message }, { status: error.status });
    }

    if (error instanceof RbacPermissionError) {
      return Response.json({ error: error.message }, { status: error.status });
    }

    return Response.json(
      {
        error: error instanceof Error ? error.message : "Unable to allocate trailer request.",
      },
      { status: 400 },
    );
  }
}
