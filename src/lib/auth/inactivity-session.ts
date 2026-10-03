export const LAST_ACTIVITY_STORAGE_KEY = "trailerhub.auth.last-activity.v1";
export const INACTIVITY_LOGOUT_FLAG = "trailerhub.auth.inactivity-logout";
export const INACTIVITY_WARNING_MS = 9 * 60 * 1000;
export const INACTIVITY_LOGOUT_MS = 10 * 60 * 1000;

export type InactivityPhase = "active" | "warning" | "expired";

export type InactivityDecision = {
  phase: InactivityPhase;
  timestamp: number;
  persist: boolean;
};

const ACTIVITY_EVENT_TYPES = new Set(["pointerdown", "keydown"]);

export function parseLastActivity(raw: string | null | undefined): number | null {
  if (typeof raw !== "string") {
    return null;
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  const value = Number(trimmed);
  if (!Number.isFinite(value)) {
    return null;
  }

  return value;
}

export function resolveInactivityPhase(timestamp: number, now: number): InactivityPhase {
  const elapsed = now - timestamp;
  if (elapsed >= INACTIVITY_LOGOUT_MS) {
    return "expired";
  }

  if (elapsed >= INACTIVITY_WARNING_MS) {
    return "warning";
  }

  return "active";
}

/**
 * Missing and future timestamps initialize to `now` when initialization is allowed.
 * A missing timestamp with initialization disabled means another tab cleared it
 * during logout, so the session is treated as expired instead of extended.
 */
export function readInactivityDecision(
  raw: string | null | undefined,
  now: number,
  allowInitialize: boolean,
): InactivityDecision {
  const parsed = parseLastActivity(raw);

  if (parsed == null) {
    if (!allowInitialize) {
      return { phase: "expired", timestamp: now, persist: false };
    }

    return { phase: "active", timestamp: now, persist: true };
  }

  if (parsed > now) {
    return { phase: "active", timestamp: now, persist: true };
  }

  return {
    phase: resolveInactivityPhase(parsed, now),
    timestamp: parsed,
    persist: false,
  };
}

export function isTrustedUserActivity(event: { type: string; isTrusted?: boolean }): boolean {
  return event.isTrusted === true && ACTIVITY_EVENT_TYPES.has(event.type);
}
