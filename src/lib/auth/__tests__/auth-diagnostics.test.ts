// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AUTH_DIAGNOSTICS_STORAGE_KEY,
  attachAuthDiagnostics,
  isAuthDiagnosticsEnabled,
  prepareAuthDiagnosticsFetch,
  stopAuthDiagnostics,
  type AuthDiagnosticsClient,
} from "@/lib/auth/auth-diagnostics";

type AuthCallback = (
  event: string,
  session: {
    access_token?: string;
    refresh_token?: string;
    expires_at?: number;
  } | null,
) => void;

const createLogger = () => {
  const entries: Array<{ prefix: string; payload: Record<string, unknown> }> = [];
  return {
    entries,
    logger: {
      info: (prefix: string, payload: Record<string, unknown>) => {
        entries.push({ prefix, payload });
      },
    },
    serialized: () => JSON.stringify(entries),
  };
};

const enableDiagnostics = () => {
  window.localStorage.setItem(AUTH_DIAGNOSTICS_STORAGE_KEY, "1");
};

const createClient = (input?: {
  session?: {
    access_token?: string;
    refresh_token?: string;
    expires_at?: number;
  } | null;
  storageKey?: string;
}) => {
  const listeners: AuthCallback[] = [];
  const unsubscribe = vi.fn();
  const client: AuthDiagnosticsClient & { emit: AuthCallback } = {
    auth: {
      getSession: vi.fn(async () => ({
        data: {
          session: input?.session ?? null,
        },
      })),
      onAuthStateChange: vi.fn((callback: AuthCallback) => {
        listeners.push(callback);
        return {
          data: {
            subscription: {
              unsubscribe,
            },
          },
        };
      }),
    },
    emit: (event, session) => {
      for (const listener of listeners) {
        listener(event, session);
      }
    },
  };
  (client.auth as { storageKey?: string }).storageKey = input?.storageKey ?? "sb-test-auth-token";

  return { client, unsubscribe };
};

describe("auth diagnostics", () => {
  afterEach(() => {
    stopAuthDiagnostics();
    window.localStorage.removeItem(AUTH_DIAGNOSTICS_STORAGE_KEY);
  });

  it("is disabled when the localStorage flag is absent", () => {
    expect(isAuthDiagnosticsEnabled()).toBe(false);
  });

  it("does not wrap fetch or attach listeners when diagnostics are off", async () => {
    const originalFetch = vi.fn(async (_input?: RequestInfo | URL, _init?: RequestInit) => new Response("ok", { status: 200 }));
    const fetchHost = { fetch: originalFetch };
    const { client, unsubscribe } = createClient();
    const logs = createLogger();

    expect(prepareAuthDiagnosticsFetch({ fetchHost, logger: logs.logger })).toBe(false);
    expect(attachAuthDiagnostics(client, { fetchHost, logger: logs.logger })).toBe(false);
    expect(fetchHost.fetch).toBe(originalFetch);
    expect(client.auth.onAuthStateChange).not.toHaveBeenCalled();
    expect(unsubscribe).not.toHaveBeenCalled();

    const response = await fetchHost.fetch("https://example.supabase.co/auth/v1/token?grant_type=refresh_token");
    expect(await response.text()).toBe("ok");
    expect(logs.entries).toHaveLength(0);
  });

  it("logs only safe auth event fields and never token values", async () => {
    enableDiagnostics();
    const logs = createLogger();
    const { client } = createClient({
      session: {
        access_token: "secret-access-token-value",
        refresh_token: "secret-refresh-token-value",
        expires_at: 1_700_000_000,
      },
    });

    attachAuthDiagnostics(client, {
      logger: logs.logger,
      now: () => 1_699_999_999_000,
      getPathname: () => "/dashboard",
      getVisibilityState: () => "visible",
      documentRef: null,
      broadcastChannel: null,
      fetchHost: { fetch: vi.fn(async () => new Response("ok")) },
    });

    await vi.waitFor(() => {
      expect(logs.entries.some((entry) => entry.prefix === "[auth-diagnostics:snapshot]")).toBe(true);
    });

    client.emit("SIGNED_OUT", {
      access_token: "secret-access-token-value",
      refresh_token: "secret-refresh-token-value",
      expires_at: 1_700_000_000,
    });

    const eventEntry = logs.entries.find((entry) => entry.prefix === "[auth-diagnostics:event]");
    expect(eventEntry?.payload).toMatchObject({
      event: "SIGNED_OUT",
      hasSession: true,
      hasAccessToken: true,
      hasRefreshToken: true,
      expiresAt: 1_700_000_000,
      secondsUntilExpiry: 1,
      pathname: "/dashboard",
      visibilityState: "visible",
    });
    expect(eventEntry?.payload).not.toHaveProperty("access_token");
    expect(eventEntry?.payload).not.toHaveProperty("refresh_token");
    expect(eventEntry?.payload).not.toHaveProperty("session");
    expect(logs.serialized()).not.toContain("secret-access-token-value");
    expect(logs.serialized()).not.toContain("secret-refresh-token-value");
  });

  it("preserves /auth/v1/token and /auth/v1/user responses while logging safe network fields", async () => {
    enableDiagnostics();
    const logs = createLogger();
    const originalFetch = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/auth/v1/token")) {
        return new Response(
          JSON.stringify({
            access_token: "secret-access-token-value",
            refresh_token: "secret-refresh-token-value",
            error: "invalid_grant",
            error_code: "refresh_token_already_used",
          }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        );
      }

      return new Response(
        JSON.stringify({
          error: "Auth session missing!",
          code: "session_not_found",
          msg: "Session from session_id claim in JWT does not exist",
        }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      );
    });
    const fetchHost = { fetch: originalFetch };

    prepareAuthDiagnosticsFetch({
      fetchHost,
      logger: logs.logger,
      now: () => 1_700_000_000_000,
      getPathname: () => "/dashboard/reports/operational-summary",
      getVisibilityState: () => "visible",
    });

    expect(fetchHost.fetch).not.toBe(originalFetch);

    const tokenResponse = await fetchHost.fetch("https://example.supabase.co/auth/v1/token?grant_type=refresh_token", {
      method: "POST",
    });
    const userResponse = await fetchHost.fetch("https://example.supabase.co/auth/v1/user");
    const otherResponse = await fetchHost.fetch("https://example.supabase.co/rest/v1/trailers");

    expect(tokenResponse.status).toBe(400);
    expect(userResponse.status).toBe(403);
    expect(otherResponse.status).toBe(403);
    await expect(tokenResponse.json()).resolves.toMatchObject({
      access_token: "secret-access-token-value",
      error: "invalid_grant",
    });
    await expect(userResponse.json()).resolves.toMatchObject({
      code: "session_not_found",
    });

    await vi.waitFor(() => {
      expect(logs.entries.filter((entry) => entry.prefix === "[auth-diagnostics:network]")).toHaveLength(2);
    });

    const networkPayloads = logs.entries
      .filter((entry) => entry.prefix === "[auth-diagnostics:network]")
      .map((entry) => entry.payload);

    expect(networkPayloads[0]).toMatchObject({
      method: "POST",
      endpointPath: "/auth/v1/token",
      grantType: "refresh_token",
      status: 400,
      pathname: "/dashboard/reports/operational-summary",
      visibilityState: "visible",
      error: {
        error: "invalid_grant",
        error_code: "refresh_token_already_used",
      },
    });
    expect(networkPayloads[1]).toMatchObject({
      method: "GET",
      endpointPath: "/auth/v1/user",
      status: 403,
      error: {
        error: "Auth session missing!",
        code: "session_not_found",
        msg: "Session from session_id claim in JWT does not exist",
      },
    });
    expect(logs.serialized()).not.toContain("secret-access-token-value");
    expect(logs.serialized()).not.toContain("secret-refresh-token-value");
  });

  it("leaves non-auth fetches unlogged and restores the original fetch on cleanup", async () => {
    enableDiagnostics();
    const logs = createLogger();
    const originalFetch = vi.fn(async (_input?: RequestInfo | URL, _init?: RequestInit) => new Response("plain", { status: 200 }));
    const fetchHost = { fetch: originalFetch };

    prepareAuthDiagnosticsFetch({
      fetchHost,
      logger: logs.logger,
      getPathname: () => "/dashboard",
      getVisibilityState: () => "visible",
    });

    const wrapped = fetchHost.fetch;
    const response = await wrapped("https://example.supabase.co/rest/v1/vessel_operation_trailers?select=id");
    expect(await response.text()).toBe("plain");
    expect(logs.entries.filter((entry) => entry.prefix === "[auth-diagnostics:network]")).toHaveLength(0);

    stopAuthDiagnostics();
    expect(fetchHost.fetch).toBe(originalFetch);
  });

  it("logs visibility changes and unsubscribes the auth listener on cleanup", () => {
    enableDiagnostics();
    const logs = createLogger();
    const { client, unsubscribe } = createClient();
    const listeners = new Map<string, EventListener>();
    const documentRef = {
      visibilityState: "visible" as DocumentVisibilityState,
      addEventListener: vi.fn((type: string, handler: EventListener) => {
        listeners.set(type, handler);
      }),
      removeEventListener: vi.fn((type: string) => {
        listeners.delete(type);
      }),
    };

    attachAuthDiagnostics(client, {
      logger: logs.logger,
      documentRef,
      broadcastChannel: null,
      fetchHost: { fetch: vi.fn(async () => new Response("ok")) },
      getPathname: () => "/dashboard",
      getVisibilityState: () => documentRef.visibilityState,
      now: () => 1_700_000_123_000,
    });

    documentRef.visibilityState = "hidden";
    listeners.get("visibilitychange")?.(new Event("visibilitychange"));

    expect(logs.entries.some((entry) => (
      entry.prefix === "[auth-diagnostics:visibility]"
      && entry.payload.visibilityState === "hidden"
      && entry.payload.pathname === "/dashboard"
    ))).toBe(true);

    stopAuthDiagnostics();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(documentRef.removeEventListener).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
  });
});
