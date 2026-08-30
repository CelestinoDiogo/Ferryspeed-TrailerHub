const AUTH_DIAGNOSTICS_FLAG_KEY = "trailerhub_auth_diagnostics";
const EVENT_PREFIX = "[auth-diagnostics:event]";
const NETWORK_PREFIX = "[auth-diagnostics:network]";
const SNAPSHOT_PREFIX = "[auth-diagnostics:snapshot]";
const VISIBILITY_PREFIX = "[auth-diagnostics:visibility]";
const BROADCAST_PREFIX = "[auth-diagnostics:broadcast]";

const SAFE_ERROR_KEYS = ["error", "error_code", "code", "msg", "message"] as const;
const JWT_LIKE = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/;

type AuthDiagnosticsSession = {
  access_token?: string;
  refresh_token?: string;
  expires_at?: number;
} | null;

export type AuthDiagnosticsLogger = {
  info: (prefix: string, payload: Record<string, unknown>) => void;
};

export type AuthDiagnosticsClient = {
  auth: {
    getSession: () => PromiseLike<{
      data: { session: AuthDiagnosticsSession };
    }>;
    onAuthStateChange: (
      callback: (event: string, session: AuthDiagnosticsSession) => void,
    ) => {
      data: {
        subscription: {
          unsubscribe: () => void;
        };
      };
    };
  };
};

export type AuthDiagnosticsHost = {
  fetch: typeof fetch;
};

type AuthDiagnosticsOptions = {
  storage?: Pick<Storage, "getItem"> | null;
  fetchHost?: AuthDiagnosticsHost;
  logger?: AuthDiagnosticsLogger;
  now?: () => number;
  getPathname?: () => string;
  getVisibilityState?: () => DocumentVisibilityState | "unknown";
  documentRef?: Pick<Document, "addEventListener" | "removeEventListener" | "visibilityState"> | null;
  broadcastChannel?: (typeof BroadcastChannel) | null;
};

type InstalledState = {
  fetchHost: AuthDiagnosticsHost;
  originalFetchRef: typeof fetch;
  originalFetch: typeof fetch;
  wrappedFetch: typeof fetch;
  unsubscribeAuth: (() => void) | null;
  visibilityTarget: Pick<Document, "addEventListener" | "removeEventListener"> | null;
  visibilityHandler: (() => void) | null;
  broadcast: BroadcastChannel | null;
};

let installed: InstalledState | null = null;

const defaultLogger: AuthDiagnosticsLogger = {
  info: (prefix, payload) => {
    console.info(prefix, payload);
  },
};

export const AUTH_DIAGNOSTICS_STORAGE_KEY = AUTH_DIAGNOSTICS_FLAG_KEY;

export function isAuthDiagnosticsEnabled(storage?: Pick<Storage, "getItem"> | null): boolean {
  if (typeof window === "undefined" && !storage) {
    return false;
  }

  try {
    const source = storage ?? window.localStorage;
    return source.getItem(AUTH_DIAGNOSTICS_FLAG_KEY) === "1";
  } catch {
    return false;
  }
}

export function stopAuthDiagnostics(): void {
  if (!installed) {
    return;
  }

  const current = installed;
  installed = null;

  current.unsubscribeAuth?.();
  if (current.visibilityTarget && current.visibilityHandler) {
    current.visibilityTarget.removeEventListener("visibilitychange", current.visibilityHandler);
  }
  current.broadcast?.close();

  if (current.fetchHost.fetch === current.wrappedFetch) {
    current.fetchHost.fetch = current.originalFetchRef;
  }
}

export function prepareAuthDiagnosticsFetch(options: AuthDiagnosticsOptions = {}): boolean {
  if (!isAuthDiagnosticsEnabled(options.storage)) {
    return false;
  }

  if (installed) {
    return true;
  }

  const fetchHost = options.fetchHost ?? (globalThis as AuthDiagnosticsHost);
  const originalFetchRef = fetchHost.fetch;
  const originalFetch = originalFetchRef.bind(fetchHost) as typeof fetch;
  const logger = options.logger ?? defaultLogger;
  const now = options.now ?? Date.now;
  const getPathname = options.getPathname ?? readPathname;
  const getVisibilityState = options.getVisibilityState ?? readVisibilityState;

  const wrappedFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const startedAt = now();
    const response = await originalFetch(input, init);
    const durationMs = now() - startedAt;
    const requestUrl = readRequestUrl(input);

    if (isAuthDiagnosticUrl(requestUrl)) {
      void logAuthNetworkResponse({
        logger,
        request: input,
        init,
        requestUrl,
        response,
        durationMs,
        pathname: getPathname(),
        visibilityState: getVisibilityState(),
        timestamp: toTimestamp(now()),
      });
    }

    return response;
  }) as typeof fetch;

  fetchHost.fetch = wrappedFetch;
  installed = {
    fetchHost,
    originalFetchRef,
    originalFetch,
    wrappedFetch,
    unsubscribeAuth: null,
    visibilityTarget: null,
    visibilityHandler: null,
    broadcast: null,
  };

  return true;
}

export function attachAuthDiagnostics(client: AuthDiagnosticsClient, options: AuthDiagnosticsOptions = {}): boolean {
  if (!isAuthDiagnosticsEnabled(options.storage)) {
    return false;
  }

  prepareAuthDiagnosticsFetch(options);

  if (!installed) {
    return false;
  }

  if (installed.unsubscribeAuth) {
    return true;
  }

  const logger = options.logger ?? defaultLogger;
  const now = options.now ?? Date.now;
  const getPathname = options.getPathname ?? readPathname;
  const getVisibilityState = options.getVisibilityState ?? readVisibilityState;
  const documentRef = options.documentRef === undefined
    ? (typeof document === "undefined" ? null : document)
    : options.documentRef;

  const {
    data: { subscription },
  } = client.auth.onAuthStateChange((event, session) => {
    logger.info(EVENT_PREFIX, toSafeSessionPayload({
      event,
      session,
      pathname: getPathname(),
      visibilityState: getVisibilityState(),
      nowMs: now(),
    }));
  });

  installed.unsubscribeAuth = () => {
    subscription.unsubscribe();
  };

  if (documentRef) {
    const visibilityHandler = () => {
      logger.info(VISIBILITY_PREFIX, {
        timestamp: toTimestamp(now()),
        visibilityState: getVisibilityState(),
        pathname: getPathname(),
      });
    };
    documentRef.addEventListener("visibilitychange", visibilityHandler);
    installed.visibilityTarget = documentRef;
    installed.visibilityHandler = visibilityHandler;
  }

  const BroadcastImpl = options.broadcastChannel === undefined
    ? (typeof BroadcastChannel === "undefined" ? null : BroadcastChannel)
    : options.broadcastChannel;
  const storageKey = readAuthStorageKey(client);
  if (BroadcastImpl && storageKey) {
    try {
      const channel = new BroadcastImpl(storageKey);
      channel.onmessage = (messageEvent: MessageEvent) => {
        const eventName = readBroadcastEventName(messageEvent.data);
        if (!eventName) {
          return;
        }

        logger.info(BROADCAST_PREFIX, {
          timestamp: toTimestamp(now()),
          event: eventName,
          source: "broadcast",
          pathname: getPathname(),
          visibilityState: getVisibilityState(),
        });
      };
      installed.broadcast = channel;
    } catch {
      // Same-origin BroadcastChannel is optional evidence only.
    }
  }

  void logSessionSnapshot(client, {
    logger,
    now,
    getPathname,
    getVisibilityState,
  });

  return true;
}

function readPathname(): string {
  if (typeof window === "undefined") {
    return "";
  }

  return window.location.pathname || "";
}

function readVisibilityState(): DocumentVisibilityState | "unknown" {
  if (typeof document === "undefined") {
    return "unknown";
  }

  return document.visibilityState;
}

function toTimestamp(nowMs: number): string {
  return new Date(nowMs).toISOString();
}

function readRequestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") {
    return input;
  }

  if (input instanceof URL) {
    return input.toString();
  }

  if (typeof Request !== "undefined" && input instanceof Request) {
    return input.url;
  }

  return String(input);
}

function isAuthDiagnosticUrl(url: string): boolean {
  return url.includes("/auth/v1/token") || url.includes("/auth/v1/user");
}

function readGrantType(url: string): string | null {
  try {
    const parsed = new URL(url, typeof window === "undefined" ? "https://trailerhub.local" : window.location.origin);
    return parsed.searchParams.get("grant_type");
  } catch {
    const match = url.match(/[?&]grant_type=([^&]+)/);
    return match ? decodeURIComponent(match[1]) : null;
  }
}

function readEndpointPath(url: string): string {
  try {
    const parsed = new URL(url, typeof window === "undefined" ? "https://trailerhub.local" : window.location.origin);
    return parsed.pathname;
  } catch {
    const match = url.match(/https?:\/\/[^/]+(\/[^?]*)/);
    return match?.[1] ?? url;
  }
}

function readRequestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  if (init?.method) {
    return init.method.toUpperCase();
  }

  if (typeof Request !== "undefined" && input instanceof Request) {
    return input.method.toUpperCase();
  }

  return "GET";
}

function toSafeSessionPayload(input: {
  event?: string;
  session: AuthDiagnosticsSession;
  pathname: string;
  visibilityState: DocumentVisibilityState | "unknown";
  nowMs: number;
}): Record<string, unknown> {
  const expiresAt = typeof input.session?.expires_at === "number" ? input.session.expires_at : null;
  const nowSec = Math.floor(input.nowMs / 1000);

  return {
    timestamp: toTimestamp(input.nowMs),
    ...(input.event ? { event: input.event } : {}),
    hasSession: Boolean(input.session),
    hasAccessToken: Boolean(input.session?.access_token),
    hasRefreshToken: Boolean(input.session?.refresh_token),
    expiresAt,
    secondsUntilExpiry: expiresAt === null ? null : expiresAt - nowSec,
    pathname: input.pathname,
    visibilityState: input.visibilityState,
  };
}

function pickSafeErrorFields(payload: unknown): Record<string, string> | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return null;
  }

  const record = payload as Record<string, unknown>;
  const safe: Record<string, string> = {};

  for (const key of SAFE_ERROR_KEYS) {
    const value = record[key];
    if (typeof value !== "string" || !value.trim()) {
      continue;
    }

    if (JWT_LIKE.test(value) || value.includes("eyJ")) {
      continue;
    }

    safe[key] = value.slice(0, 180);
  }

  return Object.keys(safe).length > 0 ? safe : null;
}

async function logAuthNetworkResponse(input: {
  logger: AuthDiagnosticsLogger;
  request: RequestInfo | URL;
  init?: RequestInit;
  requestUrl: string;
  response: Response;
  durationMs: number;
  pathname: string;
  visibilityState: DocumentVisibilityState | "unknown";
  timestamp: string;
}): Promise<void> {
  let errorFields: Record<string, string> | null = null;

  try {
    const cloned = input.response.clone();
    const payload = await cloned.json();
    errorFields = pickSafeErrorFields(payload);
  } catch {
    errorFields = null;
  }

  input.logger.info(NETWORK_PREFIX, {
    timestamp: input.timestamp,
    method: readRequestMethod(input.request, input.init),
    endpointPath: readEndpointPath(input.requestUrl),
    grantType: readGrantType(input.requestUrl),
    status: input.response.status,
    durationMs: input.durationMs,
    pathname: input.pathname,
    visibilityState: input.visibilityState,
    error: errorFields,
  });
}

async function logSessionSnapshot(
  client: AuthDiagnosticsClient,
  input: {
    logger: AuthDiagnosticsLogger;
    now: () => number;
    getPathname: () => string;
    getVisibilityState: () => DocumentVisibilityState | "unknown";
  },
): Promise<void> {
  try {
    const { data } = await client.auth.getSession();
    input.logger.info(SNAPSHOT_PREFIX, {
      ...toSafeSessionPayload({
        session: data.session,
        pathname: input.getPathname(),
        visibilityState: input.getVisibilityState(),
        nowMs: input.now(),
      }),
      hasStoredSession: Boolean(data.session),
    });
  } catch {
    input.logger.info(SNAPSHOT_PREFIX, {
      timestamp: toTimestamp(input.now()),
      hasStoredSession: false,
      hasSession: false,
      hasAccessToken: false,
      hasRefreshToken: false,
      expiresAt: null,
      secondsUntilExpiry: null,
      pathname: input.getPathname(),
      visibilityState: input.getVisibilityState(),
    });
  }
}

function readAuthStorageKey(client: AuthDiagnosticsClient): string | null {
  const key = (client.auth as { storageKey?: unknown }).storageKey;
  return typeof key === "string" && key.trim() ? key : null;
}

function readBroadcastEventName(data: unknown): string | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return null;
  }

  const event = (data as { event?: unknown }).event;
  return typeof event === "string" && event.trim() ? event : null;
}
