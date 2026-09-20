export const PASSWORD_SETUP_PATH = "/auth/set-password";
export const MIN_PASSWORD_LENGTH = 8;
export const PASSWORD_SETUP_PENDING_KEY = "ferryspeed.password-setup.pending";
export const PASSWORD_SETUP_PENDING_MAX_AGE_MS = 30 * 60 * 1000;

const PASSWORD_SETUP_TYPES = new Set(["recovery", "invite", "signup", "magiclink"]);

type PendingStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const getDefaultStorage = (): PendingStorage | null => {
  if (typeof globalThis.sessionStorage === "undefined") {
    return null;
  }

  return globalThis.sessionStorage;
};

export function resolvePasswordSetupRedirectTo(originHeader: string | null | undefined): string | undefined {
  const origin = originHeader?.trim();
  if (!origin || !/^https?:\/\//i.test(origin)) {
    return undefined;
  }

  try {
    const parsed = new URL(origin);
    if (parsed.username || parsed.password) {
      return undefined;
    }

    return `${parsed.origin}${PASSWORD_SETUP_PATH}`;
  } catch {
    return undefined;
  }
}

export function isPasswordSetupAuthEvent(event: string | null | undefined) {
  return event === "PASSWORD_RECOVERY";
}

export function isPasswordSetupCallbackUrl(href: string | null | undefined) {
  const raw = href?.trim();
  if (!raw) {
    return false;
  }

  try {
    const url = new URL(raw, "https://trailerhub.local");
    const hashParams = new URLSearchParams(url.hash.startsWith("#") ? url.hash.slice(1) : url.hash);
    const type = (hashParams.get("type") ?? url.searchParams.get("type") ?? "").trim().toLowerCase();
    const hasCode = Boolean(url.searchParams.get("code")?.trim());
    const hasAccessToken = Boolean(hashParams.get("access_token")?.trim());

    return hasCode || hasAccessToken || PASSWORD_SETUP_TYPES.has(type);
  } catch {
    return false;
  }
}

export function canCompletePasswordSetup(input: {
  href?: string | null;
  authEvent?: string | null;
  hasSession: boolean;
  pending?: boolean;
}) {
  if (!input.hasSession) {
    return false;
  }

  return Boolean(isPasswordSetupAuthEvent(input.authEvent) || input.pending || isPasswordSetupCallbackUrl(input.href));
}

export function validatePasswordSetup(password: string, confirmPassword: string): string | null {
  if (password.length === 0) {
    return "Enter a new password.";
  }

  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  }

  if (confirmPassword.length === 0) {
    return "Confirm your new password.";
  }

  if (password !== confirmPassword) {
    return "Passwords do not match.";
  }

  return null;
}

export function markPasswordSetupPending(now = Date.now(), storage = getDefaultStorage()) {
  storage?.setItem(PASSWORD_SETUP_PENDING_KEY, String(now));
}

export function hasPasswordSetupPending(now = Date.now(), storage = getDefaultStorage()) {
  const raw = storage?.getItem(PASSWORD_SETUP_PENDING_KEY);
  if (!raw) {
    return false;
  }

  const timestamp = Number(raw);
  if (!Number.isFinite(timestamp) || now - timestamp > PASSWORD_SETUP_PENDING_MAX_AGE_MS) {
    storage?.removeItem(PASSWORD_SETUP_PENDING_KEY);
    return false;
  }

  return true;
}

export function clearPasswordSetupPending(storage = getDefaultStorage()) {
  storage?.removeItem(PASSWORD_SETUP_PENDING_KEY);
}
