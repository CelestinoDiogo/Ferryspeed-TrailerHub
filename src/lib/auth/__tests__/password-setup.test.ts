import { describe, expect, it } from "vitest";
import {
  canCompletePasswordSetup,
  clearPasswordSetupPending,
  hasPasswordSetupPending,
  isPasswordSetupAuthEvent,
  isPasswordSetupCallbackUrl,
  markPasswordSetupPending,
  MIN_PASSWORD_LENGTH,
  PASSWORD_SETUP_PATH,
  resolvePasswordSetupRedirectTo,
  validatePasswordSetup,
} from "@/lib/auth/password-setup";

describe("password setup helpers", () => {
  it("builds invite/reset redirectTo from the request origin", () => {
    expect(resolvePasswordSetupRedirectTo("https://trailerhub.example")).toBe(
      `https://trailerhub.example${PASSWORD_SETUP_PATH}`,
    );
    expect(resolvePasswordSetupRedirectTo("http://localhost:3000/")).toBe(`http://localhost:3000${PASSWORD_SETUP_PATH}`);
    expect(resolvePasswordSetupRedirectTo("https://ferryspeed-trailerhub.pages.dev")).toBe(
      `https://ferryspeed-trailerhub.pages.dev${PASSWORD_SETUP_PATH}`,
    );
    expect(resolvePasswordSetupRedirectTo(null)).toBeUndefined();
    expect(resolvePasswordSetupRedirectTo("not-a-url")).toBeUndefined();
    expect(resolvePasswordSetupRedirectTo("javascript:alert(1)")).toBeUndefined();
  });

  it("does not hard-code localhost or a production-only host", () => {
    expect(resolvePasswordSetupRedirectTo("https://ops.ferryspeed.example")).not.toContain("localhost");
    expect(resolvePasswordSetupRedirectTo("http://127.0.0.1:3000")).toContain(PASSWORD_SETUP_PATH);
    expect(PASSWORD_SETUP_PATH).toBe("/auth/set-password");
  });

  it("detects invite and recovery callback URLs", () => {
    expect(isPasswordSetupCallbackUrl("https://app.example/auth/set-password#type=invite&access_token=abc")).toBe(true);
    expect(isPasswordSetupCallbackUrl("https://app.example/auth/set-password#type=recovery&access_token=abc")).toBe(true);
    expect(isPasswordSetupCallbackUrl("https://app.example/auth/set-password?code=pkce-code")).toBe(true);
    expect(isPasswordSetupCallbackUrl("https://app.example/login")).toBe(false);
    expect(isPasswordSetupCallbackUrl("https://app.example/dashboard")).toBe(false);
  });

  it("allows password completion only for a recovery/invite session", () => {
    expect(
      canCompletePasswordSetup({
        href: "https://app.example/auth/set-password#type=recovery&access_token=abc",
        hasSession: true,
      }),
    ).toBe(true);
    expect(canCompletePasswordSetup({ authEvent: "PASSWORD_RECOVERY", hasSession: true })).toBe(true);
    expect(canCompletePasswordSetup({ pending: true, hasSession: true })).toBe(true);
    expect(canCompletePasswordSetup({ href: "https://app.example/auth/set-password#type=invite&access_token=abc", hasSession: false })).toBe(
      false,
    );
    expect(canCompletePasswordSetup({ hasSession: true, href: "https://app.example/auth/set-password" })).toBe(false);
    expect(isPasswordSetupAuthEvent("PASSWORD_RECOVERY")).toBe(true);
    expect(isPasswordSetupAuthEvent("SIGNED_IN")).toBe(false);
  });

  it("rejects empty, short, and mismatched passwords", () => {
    expect(validatePasswordSetup("", "secret-password")).toBe("Enter a new password.");
    expect(validatePasswordSetup("short", "short")).toBe(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
    expect(validatePasswordSetup("secret-password", "")).toBe("Confirm your new password.");
    expect(validatePasswordSetup("secret-password", "other-password")).toBe("Passwords do not match.");
    expect(validatePasswordSetup("secret-password", "secret-password")).toBeNull();
  });

  it("expires a leftover pending marker", () => {
    const storage = new Map<string, string>();
    const adapter = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
    };

    markPasswordSetupPending(1_000, adapter);
    expect(hasPasswordSetupPending(1_000, adapter)).toBe(true);
    expect(hasPasswordSetupPending(1_000 + 31 * 60 * 1000, adapter)).toBe(false);
    markPasswordSetupPending(1_000, adapter);
    clearPasswordSetupPending(adapter);
    expect(hasPasswordSetupPending(1_000, adapter)).toBe(false);
  });
});
