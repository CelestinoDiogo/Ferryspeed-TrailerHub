"use client";

import { useCallback, useEffect, useState } from "react";
import { PermissionGuard } from "@/components/auth/permission-guard";
import { SettingsNav } from "@/components/settings/settings-nav";
import { canPerformAction } from "@/lib/auth/permissions";
import { useCurrentUser } from "@/lib/auth/use-current-user";
import type { UserAccessStatus } from "@/lib/auth/user-access-status";
import { fetchRbacJson } from "@/lib/rbac/client-fetch";
import { roleKeys, type RoleKey } from "@/lib/rbac/constants";
import type { SettingsUserListItem } from "@/lib/rbac/types";

type UsersResponse = {
  users: SettingsUserListItem[];
};

type UserPatchResponse = {
  user: {
    user_id: string;
    role_key: RoleKey;
    is_active: boolean;
    display_name?: string | null;
  };
};

const roleLabels: Record<RoleKey, string> = {
  administrator: "Administrator",
  supervisor: "Supervisor",
  operator: "Operator",
  driver: "Driver",
};

const statusLabels: Record<UserAccessStatus, string> = {
  invited: "Invited",
  active: "Active",
  disabled: "Disabled",
};

type InviteFormState = {
  fullName: string;
  email: string;
  roleKey: RoleKey;
};

const emptyInviteForm: InviteFormState = {
  fullName: "",
  email: "",
  roleKey: "operator",
};

export default function SettingsUsersPage() {
  const { roleKey: currentRoleKey } = useCurrentUser();
  const canManageUsers = currentRoleKey ? canPerformAction(currentRoleKey, "user_management", "manage_users") : false;
  const [users, setUsers] = useState<SettingsUserListItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [savingUserId, setSavingUserId] = useState<string | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteForm, setInviteForm] = useState<InviteFormState>(emptyInviteForm);
  const [inviteSaving, setInviteSaving] = useState(false);
  const [editNameUser, setEditNameUser] = useState<SettingsUserListItem | null>(null);
  const [editNameValue, setEditNameValue] = useState("");
  const [resetUser, setResetUser] = useState<SettingsUserListItem | null>(null);

  const loadUsers = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    try {
      const payload = await fetchRbacJson<UsersResponse>("/api/settings/users");
      setUsers(payload.users ?? []);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Unable to load users.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      void loadUsers();
    }, 0);

    return () => window.clearTimeout(timeoutId);
  }, [loadUsers]);

  const runUserAction = async (userId: string, request: () => Promise<unknown>, successMessage: string) => {
    setSavingUserId(userId);
    setError(null);
    setMessage(null);

    try {
      await request();
      await loadUsers();
      setMessage(successMessage);
      return true;
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "Unable to update user.");
      return false;
    } finally {
      setSavingUserId(null);
    }
  };

  const updateRole = async (userId: string, roleKey: RoleKey) => {
    await runUserAction(
      userId,
      () =>
        fetchRbacJson<UserPatchResponse>("/api/settings/users", {
          method: "PATCH",
          body: JSON.stringify({ userId, roleKey }),
        }),
      "User role updated successfully.",
    );
  };

  const toggleActive = async (row: SettingsUserListItem) => {
    if (!row.roleKey || typeof row.isActive !== "boolean") {
      return;
    }

    const nextActive = !row.isActive;
    await runUserAction(
      row.userId,
      () =>
        fetchRbacJson<UserPatchResponse>("/api/settings/users", {
          method: "PATCH",
          body: JSON.stringify({ userId: row.userId, roleKey: row.roleKey, isActive: nextActive }),
        }),
      nextActive ? "User enabled. Sign-in has been restored." : "User disabled. Application access and Auth sign-in are blocked.",
    );
  };

  const linkDriverProfile = async (row: SettingsUserListItem) => {
    if (row.driverLinked || !row.roleKey) {
      return;
    }

    await runUserAction(
      row.userId,
      () =>
        fetchRbacJson<UserPatchResponse>("/api/settings/users", {
          method: "PATCH",
          body: JSON.stringify({
            userId: row.userId,
            roleKey: row.roleKey,
            linkDriverProfile: true,
          }),
        }),
      "Driver profile linked successfully.",
    );
  };

  const saveFullName = async () => {
    if (!editNameUser?.roleKey) {
      return;
    }

    const displayName = editNameValue.trim();
    if (!displayName) {
      setError("Full Name is required.");
      return;
    }

    const saved = await runUserAction(
      editNameUser.userId,
      () =>
        fetchRbacJson<UserPatchResponse>("/api/settings/users", {
          method: "PATCH",
          body: JSON.stringify({
            userId: editNameUser.userId,
            roleKey: editNameUser.roleKey,
            displayName,
          }),
        }),
      "Full Name updated successfully.",
    );
    if (saved) {
      setEditNameUser(null);
    }
  };

  const sendInvitation = async () => {
    setInviteSaving(true);
    setError(null);
    setMessage(null);

    try {
      await fetchRbacJson<UserPatchResponse>("/api/settings/users", {
        method: "POST",
        body: JSON.stringify({
          action: "invite",
          fullName: inviteForm.fullName,
          email: inviteForm.email,
          roleKey: inviteForm.roleKey,
        }),
      });
      await loadUsers();
      setInviteOpen(false);
      setInviteForm(emptyInviteForm);
      setMessage("Invitation sent. The user will receive an email to create their password.");
    } catch (inviteError) {
      setError(inviteError instanceof Error ? inviteError.message : "Unable to send invitation.");
    } finally {
      setInviteSaving(false);
    }
  };

  const sendPasswordReset = async () => {
    if (!resetUser) {
      return;
    }

    const sent = await runUserAction(
      resetUser.userId,
      () =>
        fetchRbacJson<{ ok: boolean; emailSent: boolean }>("/api/settings/users", {
          method: "POST",
          body: JSON.stringify({
            action: "reset_password",
            userId: resetUser.userId,
          }),
        }),
      "Password reset email sent. The user will choose a new password. You will not see or set their password.",
    );
    if (sent) {
      setResetUser(null);
    }
  };

  const resendInvite = async (row: SettingsUserListItem) => {
    await runUserAction(
      row.userId,
      () =>
        fetchRbacJson<{ ok: boolean; emailSent: boolean }>("/api/settings/users", {
          method: "POST",
          body: JSON.stringify({
            action: "resend_invite",
            userId: row.userId,
          }),
        }),
      "Invitation email resent.",
    );
  };

  const formatLastSignIn = (lastSignInAt: string | null) => {
    if (!lastSignInAt) {
      return "-";
    }

    const parsed = new Date(lastSignInAt);
    if (Number.isNaN(parsed.getTime())) {
      return "-";
    }

    return parsed.toLocaleString();
  };

  const visibleName = (row: SettingsUserListItem) => row.displayName?.trim() || row.email || "Unknown User";

  return (
    <PermissionGuard roleKey={currentRoleKey} moduleKey="user_management" action="view">
      <div className="space-y-6">
      <header className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-[0.25em] text-cyan-700">Settings</p>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-3xl font-semibold text-slate-900">Users & Access</h1>
            <p className="mt-2 text-sm text-slate-600">Invite users, assign one of the system roles, and manage sign-in access.</p>
          </div>
          {canManageUsers ? (
            <button
              type="button"
              onClick={() => {
                setError(null);
                setInviteForm(emptyInviteForm);
                setInviteOpen(true);
              }}
              className="rounded-2xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
            >
              Invite User
            </button>
          ) : null}
        </div>
        <div className="mt-5">
          <SettingsNav />
        </div>
      </header>

      {error ? <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div> : null}
      {message ? <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{message}</div> : null}

      <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50">
              <tr>
                <th className="px-4 py-3 text-left font-semibold text-slate-700">Full Name</th>
                <th className="px-4 py-3 text-left font-semibold text-slate-700">Email</th>
                <th className="px-4 py-3 text-left font-semibold text-slate-700">Role</th>
                <th className="px-4 py-3 text-left font-semibold text-slate-700">Status</th>
                <th className="px-4 py-3 text-left font-semibold text-slate-700">Last Sign-in</th>
                <th className="px-4 py-3 text-left font-semibold text-slate-700">Driver Profile</th>
                <th className="px-4 py-3 text-left font-semibold text-slate-700">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">Loading users...</td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">No authenticated users found.</td>
                </tr>
              ) : (
                users.map((row) => (
                  <tr key={row.userId}>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">{visibleName(row)}</p>
                      {row.displayName?.trim() && row.email && row.displayName.trim() !== row.email ? (
                        <p className="mt-0.5 text-xs text-slate-500">Login: {row.email}</p>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{row.email ?? "-"}</td>
                    <td className="px-4 py-3">
                      <select
                        value={row.roleKey ?? ""}
                        disabled={!canManageUsers || savingUserId === row.userId}
                        onChange={(event) => {
                          const nextRole = event.target.value;
                          if (!nextRole) {
                            return;
                          }

                          void updateRole(row.userId, nextRole as RoleKey);
                        }}
                        className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
                      >
                        <option value="" disabled>
                          Unassigned
                        </option>
                        {roleKeys.map((roleKey) => (
                          <option key={roleKey} value={roleKey}>
                            {roleLabels[roleKey]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={
                          row.status === "active"
                            ? "rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-emerald-700"
                            : row.status === "invited"
                              ? "rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-amber-700"
                              : "rounded-lg border border-slate-300 bg-slate-100 px-2 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-700"
                        }
                      >
                        {statusLabels[row.status]}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-500">{formatLastSignIn(row.lastSignInAt)}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span
                          className={
                            row.driverLinked
                              ? "rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-emerald-700"
                              : "rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-amber-700"
                          }
                        >
                          {row.driverLinked ? (row.roleKey === "driver" ? "Linked" : "Linked · not used for preview") : "Not linked"}
                        </span>
                        {row.roleKey === "driver" ? <button
                          type="button"
                          disabled={!canManageUsers || savingUserId === row.userId || row.driverLinked || !row.roleKey}
                          onClick={() => {
                            void linkDriverProfile(row);
                          }}
                          className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400"
                        >
                          {row.driverLinked ? "Linked" : "Link profile"}
                        </button> : null}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-2">
                        {canManageUsers && row.roleKey ? (
                          <button
                            type="button"
                            disabled={savingUserId === row.userId}
                            onClick={() => {
                              setError(null);
                              setEditNameValue(row.displayName ?? "");
                              setEditNameUser(row);
                            }}
                            className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
                          >
                            Edit Full Name
                          </button>
                        ) : null}
                        {canManageUsers && row.email ? (
                          <button
                            type="button"
                            disabled={savingUserId === row.userId}
                            onClick={() => {
                              setError(null);
                              setResetUser(row);
                            }}
                            className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
                          >
                            Reset Password
                          </button>
                        ) : null}
                        {canManageUsers && row.canResendInvite ? (
                          <button
                            type="button"
                            disabled={savingUserId === row.userId}
                            onClick={() => {
                              void resendInvite(row);
                            }}
                            className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
                          >
                            Resend Invite
                          </button>
                        ) : null}
                        {canManageUsers && row.roleKey && typeof row.isActive === "boolean" ? (
                          <button
                            type="button"
                            disabled={savingUserId === row.userId}
                            onClick={() => {
                              void toggleActive(row);
                            }}
                            className={
                              row.isActive
                                ? "rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700"
                                : "rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700"
                            }
                          >
                            {row.isActive ? "Disable" : "Enable"}
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {inviteOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 px-4 py-6" role="dialog" aria-modal="true" aria-label="Invite User">
          <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-xl">
            <p className="text-xs font-semibold uppercase tracking-[0.25em] text-cyan-700">Users & Access</p>
            <h2 className="mt-2 text-2xl font-semibold text-slate-900">Invite User</h2>
            <p className="mt-2 text-sm text-slate-600">The user receives a secure email to set their own password. You will not see a password.</p>
            <form
              className="mt-5 space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                void sendInvitation();
              }}
            >
              <label className="block text-sm font-medium text-slate-700">
                Full Name *
                <input
                  value={inviteForm.fullName}
                  onChange={(event) => setInviteForm((current) => ({ ...current, fullName: event.target.value }))}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-cyan-600"
                  required
                />
              </label>
              <label className="block text-sm font-medium text-slate-700">
                Email *
                <input
                  type="email"
                  value={inviteForm.email}
                  onChange={(event) => setInviteForm((current) => ({ ...current, email: event.target.value }))}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-cyan-600"
                  required
                />
              </label>
              <label className="block text-sm font-medium text-slate-700">
                Role *
                <select
                  value={inviteForm.roleKey}
                  onChange={(event) => setInviteForm((current) => ({ ...current, roleKey: event.target.value as RoleKey }))}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  {roleKeys.map((roleKey) => (
                    <option key={roleKey} value={roleKey}>
                      {roleLabels[roleKey]}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setInviteOpen(false)}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={inviteSaving}
                  className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                >
                  {inviteSaving ? "Sending..." : "Send Invitation"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {editNameUser ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 px-4 py-6" role="dialog" aria-modal="true" aria-label="Edit Full Name">
          <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-xl">
            <h2 className="text-2xl font-semibold text-slate-900">Edit Full Name</h2>
            <p className="mt-2 text-sm text-slate-600">{editNameUser.email ?? "This user"}</p>
            <label className="mt-5 block text-sm font-medium text-slate-700">
              Full Name *
              <input
                value={editNameValue}
                onChange={(event) => setEditNameValue(event.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-cyan-600"
              />
            </label>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditNameUser(null)}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingUserId === editNameUser.userId}
                onClick={() => {
                  void saveFullName();
                }}
                className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
              >
                Save
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {resetUser ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 px-4 py-6" role="dialog" aria-modal="true" aria-label="Reset Password">
          <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-xl">
            <h2 className="text-2xl font-semibold text-slate-900">Reset Password</h2>
            <p className="mt-3 text-sm text-slate-600">
              Send a password reset email to <span className="font-semibold text-slate-900">{visibleName(resetUser)}</span>
              {resetUser.email ? ` (${resetUser.email})` : ""}. They will choose a new password. You will not see or set their password.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetUser(null)}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingUserId === resetUser.userId}
                onClick={() => {
                  void sendPasswordReset();
                }}
                className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
              >
                Send reset email
              </button>
            </div>
          </div>
        </div>
      ) : null}
      </div>
    </PermissionGuard>
  );
}
