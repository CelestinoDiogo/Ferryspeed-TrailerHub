import { z } from "zod";
import { resolvePasswordSetupRedirectTo } from "@/lib/auth/password-setup";
import { manageUserActionSchema, updateUserRoleSchema } from "@/lib/rbac/client";
import { bootstrapCurrentUserRole, RbacPermissionError, requireRbacPermission } from "@/lib/rbac/route";
import { inviteUser, listUsersWithRoles, resendUserInvite, sendUserPasswordReset, updateUserRole } from "@/lib/rbac/service";
import {
  createAuthenticatedRouteSupabaseClient,
  getRouteBearerToken,
  requireAuthenticatedRouteUser,
  SupabaseRouteAuthError,
} from "@/lib/supabase-route-client";

function resolveAppRedirectTo(request: Request) {
  return resolvePasswordSetupRedirectTo(request.headers.get("origin"));
}

function zodErrorResponse(error: z.ZodError) {
  const issue = error.issues[0];
  const path = issue?.path.map(String).join(".") ?? "";

  if (path === "fullName") {
    return Response.json({ error: "Full Name is required." }, { status: 400 });
  }

  if (path === "email") {
    return Response.json({ error: "A valid email is required." }, { status: 400 });
  }

  if (path === "roleKey") {
    return Response.json({ error: "A valid role is required." }, { status: 400 });
  }

  if (path === "userId" || path === "displayName") {
    return Response.json({ error: issue?.message || "Invalid payload." }, { status: 400 });
  }

  return Response.json({ error: "Invalid payload." }, { status: 400 });
}

function routeErrorResponse(error: unknown, fallback: string) {
  if (error instanceof z.ZodError) {
    return zodErrorResponse(error);
  }

  if (error instanceof SupabaseRouteAuthError) {
    return Response.json({ error: error.message, code: "UNAUTHENTICATED" }, { status: error.status });
  }

  if (error instanceof RbacPermissionError) {
    return Response.json({ error: error.message, code: error.code }, { status: error.status });
  }

  return Response.json({ error: error instanceof Error ? error.message : fallback }, { status: 500 });
}

export async function GET(request: Request) {
  try {
    const accessToken = getRouteBearerToken(request);
    const supabase = createAuthenticatedRouteSupabaseClient(request);
    const user = await requireAuthenticatedRouteUser(supabase, accessToken);

    await bootstrapCurrentUserRole(supabase, user);
    await requireRbacPermission(supabase, user.id, "user_management", "view");

    const users = await listUsersWithRoles(supabase);
    return Response.json({ users });
  } catch (error) {
    return routeErrorResponse(error, "Unable to load users.");
  }
}

export async function PATCH(request: Request) {
  try {
    const accessToken = getRouteBearerToken(request);
    const supabase = createAuthenticatedRouteSupabaseClient(request);
    const user = await requireAuthenticatedRouteUser(supabase, accessToken);

    await bootstrapCurrentUserRole(supabase, user);
    await requireRbacPermission(supabase, user.id, "user_management", "manage_users");

    const payload = updateUserRoleSchema.parse(await request.json().catch(() => ({})));
    const updated = await updateUserRole(supabase, {
      ...payload,
      changedBy: user.id,
    });
    return Response.json({ user: updated.user, auditEvent: updated.auditEvent });
  } catch (error) {
    return routeErrorResponse(error, "Unable to update user role.");
  }
}

export async function POST(request: Request) {
  try {
    const accessToken = getRouteBearerToken(request);
    const supabase = createAuthenticatedRouteSupabaseClient(request);
    const user = await requireAuthenticatedRouteUser(supabase, accessToken);

    await bootstrapCurrentUserRole(supabase, user);
    await requireRbacPermission(supabase, user.id, "user_management", "manage_users");

    const payload = manageUserActionSchema.parse(await request.json().catch(() => ({})));
    const redirectTo = resolveAppRedirectTo(request);

    if (payload.action === "invite") {
      const invited = await inviteUser(supabase, {
        fullName: payload.fullName,
        email: payload.email,
        roleKey: payload.roleKey,
        changedBy: user.id,
        redirectTo,
      });
      return Response.json({ user: invited.user, auditEvent: invited.auditEvent });
    }

    if (payload.action === "reset_password") {
      const result = await sendUserPasswordReset(payload.userId, redirectTo);
      return Response.json({
        ok: result.ok,
        emailSent: result.emailSent,
        message: "Password reset email sent. The user will choose a new password.",
      });
    }

    const result = await resendUserInvite(supabase, {
      userId: payload.userId,
      redirectTo,
    });
    return Response.json({
      ok: result.ok,
      emailSent: result.emailSent,
      message: "Invitation email resent.",
    });
  } catch (error) {
    return routeErrorResponse(error, "Unable to complete user management action.");
  }
}
