import { z } from "zod";
import { createTrailerRequestLines } from "@/lib/operations/trailer-request-actions";
import { TRAILER_REQUEST_MAX_QUANTITY, TRAILER_REQUEST_MIN_QUANTITY } from "@/lib/trailer-requests";
import { bootstrapCurrentUserRole, RbacPermissionError, requireRbacPermission } from "@/lib/rbac/route";
import {
  createAuthenticatedRouteSupabaseClient,
  getRouteBearerToken,
  requireAuthenticatedRouteUser,
  SupabaseRouteAuthError,
} from "@/lib/supabase-route-client";

export const runtime = "nodejs";

const requestSchema = z.object({
  customer: z.string().trim().min(1),
  weekCommencing: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  collectionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  collectionAddress: z.string().trim().min(1),
  loadType: z.string().trim().min(1),
  requestedTrailerType: z.string().trim().min(1),
  priority: z.enum(["low", "normal", "high", "urgent"]),
  quantity: z.number().int().min(TRAILER_REQUEST_MIN_QUANTITY).max(TRAILER_REQUEST_MAX_QUANTITY),
  bookingReference: z.string().trim().optional().nullable(),
  expectedReturnAt: z.string().trim().optional().nullable(),
  notes: z.string().trim().optional().nullable(),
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
    await requireRbacPermission(supabase, user.id, "export_operations", "create");

    const payload = requestSchema.parse(await request.json().catch(() => ({})));
    const lines = await createTrailerRequestLines({
      supabase,
      payload: {
        customer: payload.customer,
        weekCommencing: payload.weekCommencing,
        collectionDate: payload.collectionDate,
        collectionAddress: payload.collectionAddress,
        loadType: payload.loadType,
        requestedTrailerType: payload.requestedTrailerType,
        priority: payload.priority,
        quantity: payload.quantity,
        bookingReference: payload.bookingReference,
        expectedReturnAt: payload.expectedReturnAt || null,
        notes: payload.notes,
      },
      createdBy: resolveOperatorName(user),
    });

    return Response.json({ lines }, { status: 200 });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return Response.json({ error: "Invalid trailer request." }, { status: 400 });
    }

    if (error instanceof SupabaseRouteAuthError) {
      return Response.json({ error: error.message }, { status: error.status });
    }

    if (error instanceof RbacPermissionError) {
      return Response.json({ error: error.message }, { status: error.status });
    }

    return Response.json(
      {
        error: error instanceof Error ? error.message : "Unable to create trailer request.",
      },
      { status: 400 },
    );
  }
}
