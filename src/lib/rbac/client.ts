import { z } from "zod";
import { moduleKeys } from "@/lib/auth/permissions";
import { roleKeys } from "@/lib/auth/roles";

export const updateUserRoleSchema = z.object({
  userId: z.string().uuid(),
  roleKey: z.enum(roleKeys),
  isActive: z.boolean().optional(),
  displayName: z.string().trim().min(1).max(120).optional(),
  linkDriverProfile: z.boolean().optional(),
});

export const inviteUserSchema = z.object({
  action: z.literal("invite"),
  fullName: z.string().trim().min(1, "Full Name is required.").max(120),
  email: z.string().trim().email("A valid email is required.").max(254),
  roleKey: z.enum(roleKeys),
});

export const resetUserPasswordSchema = z.object({
  action: z.literal("reset_password"),
  userId: z.string().uuid(),
});

export const resendUserInviteSchema = z.object({
  action: z.literal("resend_invite"),
  userId: z.string().uuid(),
});

export const manageUserActionSchema = z.discriminatedUnion("action", [
  inviteUserSchema,
  resetUserPasswordSchema,
  resendUserInviteSchema,
]);

export const updateRoleSchema = z.object({
  roleKey: z.enum(roleKeys),
  label: z.string().trim().min(1).max(80),
  description: z.string().trim().max(240).nullable(),
});

export const updatePermissionSchema = z.object({
  roleKey: z.enum(roleKeys),
  moduleKey: z.enum(moduleKeys),
  canView: z.boolean(),
  canCreate: z.boolean(),
  canEdit: z.boolean(),
  canDelete: z.boolean(),
  canReports: z.boolean(),
});
