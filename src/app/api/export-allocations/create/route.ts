import { z } from "zod";
import {
  createExportAllocation,
  TRAILER_NO_LONGER_AVAILABLE_FOR_EXPORT_MESSAGE,
} from "@/lib/operations/create-export-allocation";
import { bootstrapCurrentUserRole, RbacPermissionError, requireRbacPermission } from "@/lib/rbac/route";
import {
  createAuthenticatedRouteSupabaseClient,
  getRouteBearerToken,
  requireAuthenticatedRouteUser,
  SupabaseRouteAuthError,
} from "@/lib/supabase-route-client";
import { TrailerJobConflictError } from "@/lib/trailer-job-eligibility";

export const runtime = "nodejs";

const requestSchema = z.object({
  source: z.enum(["existing", "outsourced"]),
  trailerId: z.string().uuid().optional().nullable(),
  trailerNumber: z.string().optional().nullable(),
  externalCompany: z.string().optional().nullable(),
  customer: z.string().min(1),
  collectionAddress: z.string().optional().nullable(),
  haulier: z.string().optional().nullable(),
  bookingReference: z.string().optional().nullable(),
  loadType: z.string().optional().nullable(),
  collectionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  expectedReturnAt: z.string().optional().nullable(),
  priority: z.enum(["low", "normal", "high", "urgent"]),
  escortNeeded: z.boolean().optional().nullable(),
  notes: z.string().optional().nullable(),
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

    if (payload.source === "existing" && !payload.trailerId) {
      return Response.json({ error: "Trailer is required." }, { status: 400 });
    }

    if (payload.source === "outsourced" && !(payload.trailerNumber ?? "").trim()) {
      return Response.json({ error: "Trailer Number is required for outsourced allocations." }, { status: 400 });
    }

    const result = await createExportAllocation({
      supabase,
      operatorName: resolveOperatorName(user),
      request: payload,
    });

    return Response.json({ result }, { status: 200 });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return Response.json({ error: "Invalid export allocation request." }, { status: 400 });
    }

    if (error instanceof SupabaseRouteAuthError) {
      return Response.json({ error: error.message }, { status: error.status });
    }

    if (error instanceof RbacPermissionError) {
      return Response.json({ error: error.message }, { status: error.status });
    }

    if (error instanceof TrailerJobConflictError) {
      return Response.json({ error: error.message, code: error.code }, { status: error.status });
    }

    return Response.json(
      {
        error: error instanceof Error ? error.message : TRAILER_NO_LONGER_AVAILABLE_FOR_EXPORT_MESSAGE,
      },
      { status: 400 },
    );
  }
}
