export const userAccessStatuses = ["invited", "active", "disabled"] as const;

export type UserAccessStatus = (typeof userAccessStatuses)[number];

export type UserAccessSnapshot = {
  email?: string | null;
  isActive?: boolean | null;
  lastSignInAt?: string | null;
  emailConfirmedAt?: string | null;
  invitedAt?: string | null;
  bannedUntil?: string | null;
};

const hasTimestamp = (value: string | null | undefined) => Boolean(value?.trim());

export function isAuthUserBanned(bannedUntil: string | null | undefined, now = Date.now()) {
  if (!hasTimestamp(bannedUntil)) {
    return false;
  }

  const parsed = Date.parse(bannedUntil as string);
  if (Number.isNaN(parsed)) {
    return false;
  }

  return parsed > now;
}

export function isAuthInvitePending(snapshot: Pick<UserAccessSnapshot, "invitedAt" | "emailConfirmedAt" | "lastSignInAt">) {
  return hasTimestamp(snapshot.invitedAt) && !hasTimestamp(snapshot.emailConfirmedAt) && !hasTimestamp(snapshot.lastSignInAt);
}

export function deriveUserAccessStatus(snapshot: UserAccessSnapshot, now = Date.now()): UserAccessStatus {
  if (snapshot.isActive === false || isAuthUserBanned(snapshot.bannedUntil, now)) {
    return "disabled";
  }

  if (isAuthInvitePending(snapshot)) {
    return "invited";
  }

  return "active";
}

export function canResendAuthInvite(snapshot: UserAccessSnapshot, now = Date.now()) {
  return deriveUserAccessStatus(snapshot, now) === "invited" && Boolean(snapshot.email?.trim());
}
